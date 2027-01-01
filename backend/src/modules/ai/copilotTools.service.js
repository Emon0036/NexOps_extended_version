import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { hasCapability, rolesWith } from '../../shared/security/permissions.js';
import { getBusinessForecast } from '../forecasting/forecasting.service.js';
import * as reportRepo from './copilot.repository.js';
import { getCached, makeCacheKey, setCached } from './conversationEngine.js';

export const SUGGESTED_QUESTIONS = Object.freeze([
  "What were today's total sales?",
  'What was my net operating profit this month?',
  'Compare this month with last month.',
  'How many orders are pending right now?',
  'Which products are running out of stock?',
  'How many customers are waiting for a reply?',
  'How can I improve profit and reduce cancellations?',
  'Compare my authorized businesses.',
]);

function checkCap(role, cap) {
  if (!hasCapability(role, cap)) {
    throw new AppError(403, 'FORBIDDEN', `Your role lacks "${cap}" permission for this tool.`);
  }
}

function defaultRange(asOf) {
  const dhaka = new Date(asOf.getTime() + 6 * 3600_000);
  const today = dhaka.toISOString().slice(0, 10);
  const start30 = new Date(dhaka.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from: start30, to: today, today };
}

function dhakaWindowUtc(range) {
  const start = new Date(Date.parse(`${range.from}T00:00:00.000Z`) - 6 * 3600_000);
  const end = new Date(Date.parse(`${range.to}T00:00:00.000Z`) + 18 * 3600_000);
  return { start, end };
}

/**
 * Metadata-driven, permission-checked, parameterized read-only tool registry (22 tools).
 * Every tool enforces server-side RBAC, bounded result sizes, and strict business isolation.
 */
export const COPILOT_TOOL_REGISTRY = Object.freeze({
  getSalesSummary: {
    name: 'getSalesSummary',
    description: 'Eligible order count, gross order value, collected cash, and AOV for a period.',
    capability: 'orders.read',
    allowedRoles: rolesWith('orders.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 50,
    async execute(db, { businessId, range, currency }) {
      const data = await reportRepo.orders(db, businessId, range, currency, false);
      const aov =
        data.orders > 0 && data.orderValue !== null
          ? (Number(data.orderValue) / data.orders).toFixed(2)
          : '0.00';
      const channels = await reportRepo.channels(db, businessId, range, currency);
      return {
        ...data,
        averageOrderValue: aov,
        channels: channels.rows ?? [],
        categories: channels.categories ?? [],
      };
    },
  },
  getProfitSummary: {
    name: 'getProfitSummary',
    description: 'Paid revenue, COGS, operating expenses, gross & net operating profit.',
    capability: 'finance.read',
    allowedRoles: rolesWith('finance.read'),
    kind: 'calculated',
    sensitivity: 'confidential',
    maxRows: 50,
    async execute(db, { businessId, range, currency, actor }) {
      const data = await reportRepo.finance(db, businessId, range, currency, actor.userId);
      const rev = data.revenue !== null ? Number(data.revenue) : null;
      const cogs = data.cogs !== null ? Number(data.cogs) : null;
      const grossProfit = rev !== null && cogs !== null ? (rev - cogs).toFixed(2) : null;
      const grossMarginPct =
        grossProfit !== null && rev > 0
          ? Number(((Number(grossProfit) / rev) * 100).toFixed(1))
          : null;
      return { ...data, grossProfit, grossMarginPct };
    },
  },
  getExpenseBreakdown: {
    name: 'getExpenseBreakdown',
    description: 'Recorded operating expenses grouped by category for a period.',
    capability: 'finance.read',
    allowedRoles: rolesWith('finance.read'),
    kind: 'recorded',
    sensitivity: 'confidential',
    maxRows: 50,
    async execute(db, { businessId, range }) {
      const [rows] = await db.execute(
        `SELECT category, COUNT(*) AS entry_count, SUM(amount) AS total_amount
         FROM expenses
         WHERE business_id = ? AND expense_date >= ? AND expense_date <= ?
         GROUP BY category
         ORDER BY total_amount DESC LIMIT 50`,
        [businessId, range.from, range.to],
      );
      const total = rows.reduce((sum, r) => sum + Number(r.total_amount ?? 0), 0);
      return {
        totalExpenses: total.toFixed(2),
        categories: rows.map((r) => ({
          category: r.category,
          count: Number(r.entry_count),
          total: String(r.total_amount),
        })),
      };
    },
  },
  getOrderStatistics: {
    name: 'getOrderStatistics',
    description: 'Order status breakdown, returns, cancellations, and fulfillment counts.',
    capability: 'orders.read',
    allowedRoles: rolesWith('orders.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 50,
    async execute(db, { businessId, range, currency }) {
      const { start, end } = dhakaWindowUtc(range);
      const [orders, returns, [byStatus]] = await Promise.all([
        reportRepo.orders(db, businessId, range, currency, true),
        reportRepo.returns(db, businessId, range),
        db.execute(
          `SELECT status, COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS amount
           FROM orders
           WHERE business_id = ? AND is_demo = FALSE AND created_at >= ? AND created_at < ?
           GROUP BY status ORDER BY cnt DESC`,
          [businessId, start, end],
        ),
      ]);
      const statuses = Object.fromEntries(
        byStatus.map((r) => [r.status, { count: Number(r.cnt), amount: String(r.amount) }]),
      );
      return { orders, returns, byStatus: statuses };
    },
  },
  getPendingOrders: {
    name: 'getPendingOrders',
    description:
      'Pending order count, pending product unit count, and orders pending over 24 hours.',
    capability: 'orders.read',
    allowedRoles: rolesWith('orders.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId }) {
      const [[summary]] = await db.execute(
        `SELECT
           COUNT(DISTINCT o.id) AS pending_orders,
           COALESCE(SUM(oi.quantity), 0) AS pending_units,
           COALESCE(SUM(DISTINCT o.total), 0) AS pending_value,
           COUNT(DISTINCT CASE WHEN o.created_at < DATE_SUB(NOW(), INTERVAL 24 HOUR) THEN o.id END) AS delayed_over_24h
         FROM orders o
         LEFT JOIN order_items oi ON oi.order_id = o.id
         WHERE o.business_id = ? AND o.is_demo = FALSE AND o.status = 'pending'`,
        [businessId],
      );
      const [recent] = await db.execute(
        `SELECT id, order_number, total, payment_status, created_at
         FROM orders
         WHERE business_id = ? AND is_demo = FALSE AND status = 'pending'
         ORDER BY created_at ASC LIMIT 20`,
        [businessId],
      );
      return {
        pendingOrders: Number(summary?.pending_orders ?? 0),
        pendingUnits: Number(summary?.pending_units ?? 0),
        delayedOver24h: Number(summary?.delayed_over_24h ?? 0),
        items: recent.map((r) => ({
          id: String(r.id),
          orderNumber: r.order_number,
          totalAmount: String(r.total),
          paymentStatus: r.payment_status,
          createdAt: r.created_at.toISOString(),
        })),
      };
    },
  },
  getRejectedPayments: {
    name: 'getRejectedPayments',
    description:
      'Rejected manual wallet payments and payments currently awaiting owner verification.',
    capability: 'payments.read',
    allowedRoles: rolesWith('payments.read'),
    kind: 'recorded',
    sensitivity: 'restricted',
    maxRows: 30,
    async execute(db, { businessId, range }) {
      const { start, end } = dhakaWindowUtc(range);
      const [[counts]] = await db.execute(
        `SELECT
           SUM(status = 'rejected') AS rejected_count,
           SUM(status = 'under_review') AS under_review_count,
           COALESCE(SUM(CASE WHEN status = 'rejected' THEN amount ELSE 0 END), 0) AS rejected_amount,
           COALESCE(SUM(CASE WHEN status = 'under_review' THEN amount ELSE 0 END), 0) AS under_review_amount
         FROM order_payments
         WHERE business_id = ? AND is_demo = FALSE AND submitted_at >= ? AND submitted_at < ?`,
        [businessId, start, end],
      );
      const [rows] = await db.execute(
        `SELECT op.id, o.order_number, op.provider_name, op.amount, op.status, op.rejection_reason, op.submitted_at
         FROM order_payments op
         JOIN orders o ON o.business_id = op.business_id AND o.id = op.order_id
         WHERE op.business_id = ? AND op.is_demo = FALSE AND op.status IN ('rejected', 'under_review')
         ORDER BY op.submitted_at DESC LIMIT 20`,
        [businessId],
      );
      return {
        rejectedCount: Number(counts?.rejected_count ?? 0),
        rejectedAmount: String(counts?.rejected_amount ?? '0.00'),
        awaitingVerificationCount: Number(counts?.under_review_count ?? 0),
        awaitingVerificationAmount: String(counts?.under_review_amount ?? '0.00'),
        items: rows.map((r) => ({
          id: String(r.id),
          orderNumber: r.order_number,
          provider: r.provider_name,
          amount: String(r.amount),
          status: r.status,
          reason: r.rejection_reason ?? null,
          submittedAt: r.submitted_at.toISOString(),
        })),
      };
    },
  },
  getReturnedProducts: {
    name: 'getReturnedProducts',
    description: 'Returned units, orders with returns, and recorded return reasons.',
    capability: 'orders.read',
    allowedRoles: rolesWith('orders.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId, range }) {
      return reportRepo.returns(db, businessId, range);
    },
  },
  getDefectiveInventory: {
    name: 'getDefectiveInventory',
    description: 'Damaged and defective stock movements recorded in inventory history.',
    capability: 'inventory.read',
    allowedRoles: rolesWith('inventory.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId, range }) {
      const { start, end } = dhakaWindowUtc(range);
      const [rows] = await db.execute(
        `SELECT p.id, p.name, p.sku,
                COUNT(im.id) AS incidents,
                COALESCE(SUM(ABS(im.delta_qty)), 0) AS defective_units
         FROM inventory_movements im
         JOIN products p ON p.business_id = im.business_id AND p.id = im.product_id
         WHERE im.business_id = ?
           AND (im.reason LIKE '%damage%' OR im.reason LIKE '%defect%' OR im.reason LIKE '%broken%' OR im.reason LIKE '%spoiled%')
           AND im.created_at >= ? AND im.created_at < ?
         GROUP BY p.id, p.name, p.sku
         ORDER BY defective_units DESC LIMIT 30`,
        [businessId, start, end],
      );
      const totalUnits = rows.reduce((s, r) => s + Number(r.defective_units), 0);
      return {
        totalDefectiveUnits: totalUnits,
        affectedProducts: rows.length,
        items: rows.map((r) => ({
          id: String(r.id),
          name: r.name,
          sku: r.sku,
          incidents: Number(r.incidents),
          defectiveUnits: Number(r.defective_units),
        })),
      };
    },
  },
  getInventorySummary: {
    name: 'getInventorySummary',
    description:
      'Live inventory totals, valuation at cost, out-of-stock, low-stock, and slow-moving products.',
    capability: 'inventory.read',
    allowedRoles: rolesWith('inventory.read'),
    kind: 'calculated',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId }) {
      const [stock, [[valuation]], [deadStock]] = await Promise.all([
        reportRepo.stock(db, businessId),
        db.execute(
          `SELECT
             COUNT(*) AS active_products,
             COALESCE(SUM(stock_qty), 0) AS total_units,
             COALESCE(SUM(CASE WHEN cost IS NOT NULL THEN stock_qty * cost ELSE 0 END), 0) AS cost_valuation,
             SUM(CASE WHEN cost IS NULL AND stock_qty > 0 THEN 1 ELSE 0 END) AS missing_cost_products
           FROM products
           WHERE business_id = ? AND status = 'active'`,
          [businessId],
        ),
        db.execute(
          `SELECT p.id, p.name, p.sku, p.stock_qty, p.price
           FROM products p
           WHERE p.business_id = ? AND p.status = 'active' AND p.stock_qty > 0
             AND NOT EXISTS (
               SELECT 1 FROM order_items oi
               JOIN orders o ON o.id = oi.order_id
               WHERE o.business_id = p.business_id AND oi.product_id = p.id
                 AND o.is_demo = FALSE
                 AND o.status NOT IN ('cancelled', 'returned')
                 AND o.created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY)
             )
           ORDER BY p.stock_qty DESC LIMIT 15`,
          [businessId],
        ),
      ]);
      return {
        ...stock,
        inventoryValuationAtCost: String(valuation?.cost_valuation ?? '0.00'),
        missingCostProducts: Number(valuation?.missing_cost_products ?? 0),
        slowMoving30d: deadStock.map((r) => ({
          id: String(r.id),
          name: r.name,
          sku: r.sku,
          stockQty: Number(r.stock_qty),
          price: String(r.price),
        })),
      };
    },
  },
  getVariantStock: {
    name: 'getVariantStock',
    description: 'Variant-level stock on hand and sell-through, optionally filtered by keyword.',
    capability: 'inventory.read',
    allowedRoles: rolesWith('inventory.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId, range, input }) {
      const variants = await reportRepo.variants(db, businessId, range);
      const q = String(input?.query ?? '')
        .trim()
        .toLowerCase();
      const rows = q
        ? (variants.rows ?? []).filter((r) =>
            `${r.label ?? ''} ${r.detail ?? ''}`.toLowerCase().includes(q),
          )
        : (variants.rows ?? []);
      return { ...variants, rows: rows.slice(0, 30) };
    },
  },
  getLowStockProducts: {
    name: 'getLowStockProducts',
    description: 'Active products currently out of stock or at/below their low-stock threshold.',
    capability: 'inventory.read',
    allowedRoles: rolesWith('inventory.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId }) {
      const [stock, [items]] = await Promise.all([
        reportRepo.stock(db, businessId),
        db.execute(
          `SELECT id, name, sku, stock_qty, low_stock_at, price
           FROM products
           WHERE business_id = ? AND status = 'active' AND stock_qty <= low_stock_at
           ORDER BY stock_qty ASC, name ASC LIMIT 30`,
          [businessId],
        ),
      ]);
      return {
        ...stock,
        items: items.map((r) => ({
          id: String(r.id),
          name: r.name,
          sku: r.sku,
          stockQty: Number(r.stock_qty),
          lowStockAt: Number(r.low_stock_at),
          price: String(r.price),
        })),
      };
    },
  },
  getTopProducts: {
    name: 'getTopProducts',
    description: 'Top-selling products by units sold in the requested period.',
    capability: 'orders.read',
    allowedRoles: rolesWith('orders.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 20,
    async execute(db, { businessId, range }) {
      const products = await reportRepo.products(db, businessId, range);
      return { products };
    },
  },
  getCustomerRetention: {
    name: 'getCustomerRetention',
    description: 'Distinct buyers, repeat buyers, and prior-period retention comparison.',
    capability: 'customers.read',
    allowedRoles: rolesWith('customers.read'),
    kind: 'calculated',
    sensitivity: 'standard',
    maxRows: 20,
    async execute(db, { businessId, range }) {
      return reportRepo.customers(db, businessId, range);
    },
  },
  getCustomerSegments: {
    name: 'getCustomerSegments',
    description: 'Aggregated customer segments (new, returning, VIP/high-value, inactive).',
    capability: 'customers.read',
    allowedRoles: rolesWith('customers.read'),
    kind: 'calculated',
    sensitivity: 'standard',
    maxRows: 20,
    async execute(db, { businessId }) {
      const [[totals]] = await db.execute(
        `SELECT COUNT(*) AS total_customers FROM customers WHERE business_id = ?`,
        [businessId],
      );
      const [orderStats] = await db.execute(
        `SELECT
           c.id,
           COUNT(o.id) AS order_count,
           COALESCE(SUM(o.total), 0) AS total_spent,
           MAX(o.created_at) AS last_order_at
         FROM customers c
         LEFT JOIN orders o
           ON o.business_id = c.business_id AND o.customer_id = c.id
           AND o.is_demo = FALSE AND o.status NOT IN ('cancelled', 'returned')
         WHERE c.business_id = ?
         GROUP BY c.id`,
        [businessId],
      );
      const nowMs = Date.now();
      const segments = { new: 0, returning: 0, vip: 0, inactive: 0, noOrders: 0 };
      for (const r of orderStats) {
        const cnt = Number(r.order_count);
        const spent = Number(r.total_spent);
        const daysSince = r.last_order_at ? (nowMs - r.last_order_at.getTime()) / 86_400_000 : null;
        if (cnt === 0) segments.noOrders += 1;
        else if (cnt === 1) segments.new += 1;
        else segments.returning += 1;
        if (cnt >= 3 || spent >= 10_000) segments.vip += 1;
        if (daysSince !== null && daysSince > 60) segments.inactive += 1;
      }
      return { totalCustomers: Number(totals?.total_customers ?? 0), segments };
    },
  },
  getPaymentSummary: {
    name: 'getPaymentSummary',
    description: 'Collected payments, outstanding COD receivables, unpaid orders, and refunds.',
    capability: 'orders.read',
    allowedRoles: rolesWith('orders.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 20,
    async execute(db, { businessId, range, currency }) {
      return reportRepo.payments(db, businessId, range, currency);
    },
  },
  getConversationStatistics: {
    name: 'getConversationStatistics',
    description:
      'Messenger & webchat conversation counts, open/pending threads, AI vs human replies.',
    capability: 'inbox.read',
    allowedRoles: rolesWith('inbox.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 20,
    async execute(db, { businessId, range }) {
      const { start, end } = dhakaWindowUtc(range);
      const [[[convCounts]], [[msgCounts]], [[webCounts]]] = await Promise.all([
        db.execute(
          `SELECT
             COUNT(*) AS total_conversations,
             SUM(status = 'open') AS open_conversations,
             SUM(status = 'pending') AS pending_conversations,
             SUM(status = 'resolved') AS resolved_conversations
           FROM conversations WHERE business_id = ?`,
          [businessId],
        ),
        db.execute(
          `SELECT
             SUM(direction = 'inbound') AS inbound_messages,
             SUM(direction = 'outbound') AS outbound_messages,
             SUM(direction = 'inbound' AND read_at IS NULL) AS unread_messages
           FROM messages
           WHERE business_id = ? AND sent_at >= ? AND sent_at < ?`,
          [businessId, start, end],
        ),
        db
          .execute(
            `SELECT
               COUNT(*) AS webchat_total,
               SUM(status = 'waiting') AS webchat_waiting,
               SUM(status = 'ai') AS webchat_ai
             FROM web_chat_sessions WHERE business_id = ?`,
            [businessId],
          )
          .catch(() => [[{ webchat_total: 0, webchat_waiting: 0, webchat_ai: 0 }]]),
      ]);
      const [[aiRuns]] = await db
        .execute(
          `SELECT
             SUM(outcome = 'sent') AS ai_sent,
             SUM(outcome = 'handed_over') AS ai_handed_over
           FROM ai_autopilot_runs
           WHERE business_id = ? AND created_at >= ? AND created_at < ?`,
          [businessId, start, end],
        )
        .catch(() => [[{ ai_sent: 0, ai_handed_over: 0 }]]);
      return {
        messenger: {
          total: Number(convCounts?.total_conversations ?? 0),
          open: Number(convCounts?.open_conversations ?? 0),
          pending: Number(convCounts?.pending_conversations ?? 0),
          resolved: Number(convCounts?.resolved_conversations ?? 0),
          inboundPeriod: Number(msgCounts?.inbound_messages ?? 0),
          outboundPeriod: Number(msgCounts?.outbound_messages ?? 0),
          unreadPeriod: Number(msgCounts?.unread_messages ?? 0),
        },
        webchat: {
          total: Number(webCounts?.webchat_total ?? 0),
          waitingForHuman: Number(webCounts?.webchat_waiting ?? 0),
          activeAi: Number(webCounts?.webchat_ai ?? 0),
        },
        aiRepliesPeriod: Number(aiRuns?.ai_sent ?? 0),
        aiHandedOverPeriod: Number(aiRuns?.ai_handed_over ?? 0),
      };
    },
  },
  getPendingHandoffs: {
    name: 'getPendingHandoffs',
    description: 'Open human assistance requests waiting for staff action.',
    capability: 'inbox.read',
    allowedRoles: rolesWith('inbox.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId }) {
      const [rows] = await db
        .execute(
          `SELECT id, channel, customer_name, status, priority, reason, summary, created_at
           FROM ai_handoff_requests
           WHERE business_id = ? AND status IN ('pending', 'assigned', 'in_progress')
           ORDER BY FIELD(priority, 'urgent', 'high', 'normal'), created_at ASC LIMIT 25`,
          [businessId],
        )
        .catch(() => [[]]);
      return {
        openCount: rows.length,
        urgentCount: rows.filter((r) => r.priority === 'urgent').length,
        items: rows.map((r) => ({
          id: String(r.id),
          channel: r.channel,
          customerName: r.customer_name ?? 'Customer',
          status: r.status,
          priority: r.priority,
          reason: r.reason,
          summary: r.summary ?? null,
          createdAt: r.created_at.toISOString(),
        })),
      };
    },
  },
  getTeamWorkload: {
    name: 'getTeamWorkload',
    description: 'Transparent recorded team metrics: active members and open assigned handoffs.',
    capability: 'team.read',
    allowedRoles: rolesWith('team.read'),
    kind: 'recorded',
    sensitivity: 'restricted',
    maxRows: 30,
    async execute(db, { businessId }) {
      const [members] = await db.execute(
        `SELECT u.id, u.name, bm.role,
                (SELECT COUNT(*) FROM ai_handoff_requests h
                 WHERE h.business_id = bm.business_id AND h.assigned_user_id = u.id
                   AND h.status IN ('assigned', 'in_progress')) AS active_handoffs
         FROM business_members bm
         JOIN users u ON u.id = bm.user_id
         WHERE bm.business_id = ? AND bm.status = 'active'
         ORDER BY bm.role ASC, u.name ASC LIMIT 30`,
        [businessId],
      );
      return {
        activeMembers: members.length,
        members: members.map((m) => ({
          userId: String(m.id),
          name: m.name,
          role: m.role,
          activeHandoffs: Number(m.active_handoffs ?? 0),
        })),
      };
    },
  },
  getPromotionPerformance: {
    name: 'getPromotionPerformance',
    description: 'Active promotions and recorded discount usage in the requested period.',
    capability: 'orders.read',
    allowedRoles: rolesWith('orders.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 30,
    async execute(db, { businessId, range, currency }) {
      const [discounts, [activePromos]] = await Promise.all([
        reportRepo.discounts(db, businessId, range, currency),
        db
          .execute(
            `SELECT id, name, code, kind, amount, percent, status
             FROM promotions WHERE business_id = ? AND status = 'active'
             ORDER BY priority ASC LIMIT 20`,
            [businessId],
          )
          .catch(() => [[]]),
      ]);
      return {
        ...discounts,
        activePromotionsCount: activePromos.length,
        activePromotions: activePromos.map((p) => ({
          id: String(p.id),
          name: p.name,
          code: p.code ?? null,
          kind: p.kind,
          value:
            p.kind === 'percent' ? `${p.percent}%` : p.amount ? String(p.amount) : 'Free delivery',
        })),
      };
    },
  },
  getStorefrontAnalytics: {
    name: 'getStorefrontAnalytics',
    description:
      'Storefront orders, newsletter subscribers, published reviews, average rating, and abandoned carts.',
    capability: 'analytics.read',
    allowedRoles: rolesWith('analytics.read'),
    kind: 'recorded',
    sensitivity: 'standard',
    maxRows: 20,
    async execute(db, { businessId, range }) {
      const { start, end } = dhakaWindowUtc(range);
      const [[[subs]], [[reviews]], [[carts]]] = await Promise.all([
        db
          .execute(
            `SELECT
               SUM(status = 'subscribed') AS subscribed,
               SUM(status = 'pending') AS pending
             FROM newsletter_subscribers WHERE business_id = ?`,
            [businessId],
          )
          .catch(() => [[{ subscribed: 0, pending: 0 }]]),
        db
          .execute(
            `SELECT COUNT(*) AS review_count, ROUND(AVG(rating), 2) AS avg_rating
             FROM product_reviews WHERE business_id = ? AND status = 'published'`,
            [businessId],
          )
          .catch(() => [[{ review_count: 0, avg_rating: null }]]),
        db
          .execute(
            `SELECT COUNT(*) AS abandoned_count
             FROM abandoned_cart_reminders
             WHERE business_id = ? AND status = 'pending' AND created_at >= ? AND created_at < ?`,
            [businessId, start, end],
          )
          .catch(() => [[{ abandoned_count: 0 }]]),
      ]);
      return {
        newsletterSubscribed: Number(subs?.subscribed ?? 0),
        newsletterPending: Number(subs?.pending ?? 0),
        publishedReviews: Number(reviews?.review_count ?? 0),
        averageRating:
          reviews?.avg_rating !== null && reviews?.avg_rating !== undefined
            ? Number(reviews.avg_rating)
            : null,
        abandonedCartsPeriod: Number(carts?.abandoned_count ?? 0),
      };
    },
  },
  getInventoryForecast: {
    name: 'getInventoryForecast',
    description: 'Data-driven demand forecast, days of stock left, and reorder suggestions.',
    capability: 'inventory.read',
    allowedRoles: rolesWith('inventory.read'),
    kind: 'prediction',
    sensitivity: 'standard',
    maxRows: 20,
    async execute(db, { membership }) {
      return getBusinessForecast(db, membership, { days: 45, limit: 15 });
    },
  },
  getBusinessComparison: {
    name: 'getBusinessComparison',
    description:
      'Compares revenue, orders, and collected cash across businesses the user is authorized to manage.',
    capability: 'analytics.read',
    allowedRoles: rolesWith('analytics.read'),
    kind: 'calculated',
    sensitivity: 'confidential',
    maxRows: 20,
    async execute(db, { actor, range }) {
      const [myBiz] = await db.execute(
        `SELECT b.id, b.name, b.currency
         FROM business_members bm
         JOIN businesses b ON b.id = bm.business_id
         WHERE bm.user_id = ? AND bm.status = 'active' AND bm.role IN ('owner', 'manager') AND b.status = 'active'
         ORDER BY b.name ASC LIMIT 20`,
        [actor.userId],
      );
      const comparison = [];
      const currencies = new Set();
      for (const b of myBiz) {
        currencies.add(b.currency);
        const summary = await reportRepo.orders(db, String(b.id), range, b.currency, false);
        comparison.push({
          businessId: String(b.id),
          name: b.name,
          currency: b.currency,
          ...summary,
        });
      }
      return {
        businesses: comparison,
        mixedCurrencies: currencies.size > 1,
      };
    },
  },
});

export const COPILOT_TOOL_NAMES = Object.freeze(Object.keys(COPILOT_TOOL_REGISTRY));

/**
 * Executes one named tool from the registry after independently verifying role capability and business scope.
 */
export async function runCopilotTool(db, membership, actor, toolName, input = {}) {
  const tool = COPILOT_TOOL_REGISTRY[toolName];
  if (!tool) {
    throw new AppError(400, 'UNKNOWN_TOOL', `Unsupported analytics tool: ${toolName}`);
  }
  checkCap(membership.role, tool.capability);

  const { businessId, role } = membership;
  const { currency, asOf } = await reportRepo.snapshot(db, businessId);
  const def = defaultRange(asOf);
  const range = { from: input.from || def.from, to: input.to || def.to };

  const cacheKey = makeCacheKey(businessId, role, `tool:${toolName}`, {
    range,
    query: input.query ?? null,
    userId:
      toolName === 'getBusinessComparison' || toolName === 'getProfitSummary' ? actor.userId : null,
  });
  const cached = !input.bypassCache ? getCached(cacheKey) : null;
  if (cached) return { ...cached, cached: true };

  const data = await tool.execute(db, {
    businessId,
    membership,
    actor,
    range,
    currency,
    asOf,
    input,
  });
  const result = {
    tool: toolName,
    kind: tool.kind,
    range,
    currency,
    asOf: asOf.toISOString(),
    data,
  };
  setCached(cacheKey, result);
  return result;
}

export async function listCopilotConversations(db, membership, actor) {
  const [rows] = await db.execute(
    `SELECT id, title, created_at, updated_at
     FROM copilot_conversations
     WHERE business_id = ? AND user_id = ?
     ORDER BY updated_at DESC LIMIT 30`,
    [membership.businessId, actor.userId],
  );
  return {
    suggestedQuestions: SUGGESTED_QUESTIONS,
    conversations: rows.map((r) => ({
      id: String(r.id),
      title: r.title,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    })),
  };
}

export async function getCopilotMessages(db, membership, actor, conversationId) {
  const [[conv]] = await db.execute(
    `SELECT id, title, created_at, updated_at
     FROM copilot_conversations
     WHERE business_id = ? AND id = ? AND user_id = ?`,
    [membership.businessId, conversationId, actor.userId],
  );
  if (!conv) throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
  const [rows] = await db.execute(
    `SELECT id, role, content, tool_name, payload, created_at
     FROM copilot_messages
     WHERE business_id = ? AND conversation_id = ?
     ORDER BY id ASC LIMIT 100`,
    [membership.businessId, conversationId],
  );
  return {
    conversation: {
      id: String(conv.id),
      title: conv.title,
      createdAt: conv.created_at.toISOString(),
      updatedAt: conv.updated_at.toISOString(),
    },
    messages: rows.map((r) => ({
      id: String(r.id),
      role: r.role,
      content: r.content,
      toolName: r.tool_name ?? null,
      payload: typeof r.payload === 'string' ? JSON.parse(r.payload) : (r.payload ?? null),
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export async function renameCopilotConversation(db, membership, actor, conversationId, title) {
  const [res] = await db.execute(
    `UPDATE copilot_conversations
     SET title = ?
     WHERE business_id = ? AND id = ? AND user_id = ?`,
    [title.slice(0, 120), membership.businessId, conversationId, actor.userId],
  );
  if (!res.affectedRows) throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
  return { id: String(conversationId), title: title.slice(0, 120) };
}

export async function deleteCopilotConversation(db, membership, actor, conversationId) {
  const [res] = await db.execute(
    `DELETE FROM copilot_conversations
     WHERE business_id = ? AND id = ? AND user_id = ?`,
    [membership.businessId, conversationId, actor.userId],
  );
  if (!res.affectedRows) throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
}

export async function askCopilotConversation(
  db,
  membership,
  actor,
  { conversationId, tool, question, from, to },
) {
  const { businessId } = membership;
  const result = await runCopilotTool(db, membership, actor, tool, { from, to });

  return withTransaction(db, async (conn) => {
    let convId = conversationId;
    if (!convId) {
      const title = (question || tool).slice(0, 120);
      const [ins] = await conn.execute(
        'INSERT INTO copilot_conversations (business_id, user_id, title) VALUES (?, ?, ?)',
        [businessId, actor.userId, title],
      );
      convId = String(ins.insertId);
    } else {
      const [[exists]] = await conn.execute(
        'SELECT id FROM copilot_conversations WHERE business_id = ? AND id = ? AND user_id = ?',
        [businessId, convId, actor.userId],
      );
      if (!exists) throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
    }

    if (question) {
      await conn.execute(
        "INSERT INTO copilot_messages (business_id, conversation_id, role, content) VALUES (?, ?, 'user', ?)",
        [businessId, convId, question],
      );
    }
    const summaryText = `Completed ${result.tool} (${result.kind}) for ${result.range.from} to ${result.range.to}.`;
    await conn.execute(
      `INSERT INTO copilot_messages (business_id, conversation_id, role, content, tool_name, payload)
       VALUES (?, ?, 'assistant', ?, ?, ?)`,
      [businessId, convId, summaryText, result.tool, JSON.stringify(result)],
    );

    return { conversationId: convId, ...result, followUps: SUGGESTED_QUESTIONS.slice(0, 3) };
  });
}
