/**
 * Advanced Owner Business Copilot — Flagship Conversational Engine (Phases 07, 08, 09, 11, 13, 14).
 *
 * Architecture:
 *   Natural-language question (EN / BN / Banglish)
 *     → Follow-up context resolution (from bounded conversation history)
 *     → Natural date range & comparison parsing (Asia/Dhaka)
 *     → Multi-tool query plan (1–3 authorized read-only tools)
 *     → Independent server-side RBAC check per tool
 *     → Deterministic backend calculations (exact decimals, period deltas, hypothetical what-if)
 *     → Structured 5-part recommendation synthesis when advice is requested
 *     → Optional Groq explanation layer (never alters numbers; offline deterministic fallback)
 *     → Rich validated presentation (markdown, KPIs, tables, chart, authorized nav actions, sources)
 */

import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { hasCapability } from '../../shared/security/permissions.js';
import { createAiProvider } from './ai.provider.js';
import * as aiRepo from './ai.repository.js';
import { reserveAiQuota } from './ai.service.js';
import { detectLanguage } from './conversationEngine.js';
import { COPILOT_TOOL_REGISTRY, runCopilotTool } from './copilotTools.service.js';
import { parseDateRange } from './dateRange.js';

const MAX_TOOLS_PER_TURN = 3;

const fmt = (val, currency) =>
  val === null || val === undefined
    ? 'Unavailable'
    : `${Number(val).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

function pctDelta(current, prior) {
  if (current === null || prior === null) return null;
  const c = Number(current);
  const p = Number(prior);
  if (!Number.isFinite(c) || !Number.isFinite(p)) return null;
  if (p === 0) return c === 0 ? 0 : null;
  return Number((((c - p) / Math.abs(p)) * 100).toFixed(1));
}

/**
 * Determines which read-only tools to run for an owner's natural-language question.
 * Returns { tools: string[], wantsRecommendation: boolean, whatIfPct: number | null, unsupported: boolean }
 */
export function planOwnerQuery(question, priorTools = []) {
  const q = String(question ?? '').trim();
  const lower = q.toLowerCase();
  const tools = new Set();

  // Detect hypothetical price-change what-if
  const whatIfMatch = lower.match(
    /(?:increase|raise|decrease|lower|cut)\s+(?:the\s+)?price.*?(?:by\s+)?(\d{1,2}(?:\.\d+)?)\s*%/,
  );
  const whatIfPct = whatIfMatch
    ? /(?:decrease|lower|cut)/.test(lower)
      ? -Number(whatIfMatch[1])
      : Number(whatIfMatch[1])
    : null;

  const wantsRecommendation =
    /\b(how\s+can\s+i|recommend|suggest|advice|what\s+should\s+i|improve|increase\s+sales|reduce\s+cancellation|focus\s+on|discontinue|promote)\b/i.test(
      lower,
    ) || /(কীভাবে\s*বাড়াব|পরামর্শ|সাজেস্ট|কী\s*করা\s*উচিত)/u.test(q);

  // Business comparison
  if (
    /\b(compare\s+(?:all\s+)?(?:my\s+)?(?:\w+\s+)?businesses|across\s+businesses|all\s+my\s+businesses|between\s+\w+\s+and\s+\w+)\b/i.test(
      lower,
    )
  ) {
    tools.add('getBusinessComparison');
  }

  // Finance / Profit / Expenses
  if (
    /\b(profit|margin|cogs|cost\s+of\s+goods|net\s+operating|earning|lav|labh)\b/i.test(lower) ||
    /(প্রফিট|লাভ|মুনাফা)/u.test(q)
  ) {
    tools.add('getProfitSummary');
  }
  if (
    /\b(expense|expenses|spending|cost\s+breakdown|ad\s+spend|courier\s+cost|khoroch)\b/i.test(
      lower,
    ) ||
    /(খরচ|ব্যয়)/u.test(q)
  ) {
    tools.add('getExpenseBreakdown');
  }

  // Sales / Revenue / AOV / Channels
  if (
    /\b(sales|sell|sold|revenue|aov|average\s+order|channel|facebook\s+page|bikri|order\s+value)\b/i.test(
      lower,
    ) ||
    /(বিক্রি|সেল|আয়)/u.test(q)
  ) {
    tools.add('getSalesSummary');
  }

  // Payments / Outstanding / Rejected
  if (
    /\b(rejected\s+payments?|payment\s+verification|awaiting\s+(?:payment\s+)?verification|under\s+review|wallet\s+payments?)\b/i.test(
      lower,
    )
  ) {
    tools.add('getRejectedPayments');
  }
  if (/\b(outstanding|unpaid|cod|collected|refund|payment|baki|বাকি)\b/iu.test(lower)) {
    tools.add('getPaymentSummary');
  }

  // Orders / Pending / Returns / Cancellations
  if (
    /\b(pending\s+order|orders?\s+(?:are\s+|currently\s+)?pending|pending\s+for\s+more|waiting\s+to\s+be\s+confirmed|pending\s+unit|pending\s+item)\b/i.test(
      lower,
    ) ||
    /পেন্ডিং/u.test(q)
  ) {
    tools.add('getPendingOrders');
  }
  if (
    /\b(return|returned|refunded|why\s+were\s+orders\s+cancelled|cancellation)\b/i.test(lower) ||
    /(রিটার্ন|বাতিল|ক্যানসেল)/u.test(q)
  ) {
    tools.add('getReturnedProducts');
    tools.add('getOrderStatistics');
  } else if (
    /\b(order\s+stat|how\s+many\s+orders|cancelled|delivered|shipped|packed|processing)\b/i.test(
      lower,
    ) ||
    /অর্ডার/u.test(q)
  ) {
    tools.add('getOrderStatistics');
  }

  // Inventory / Stock / Variants / Defective / Forecast
  if (/\b(defective|damaged|broken|spoiled|নষ্ট)\b/iu.test(lower)) {
    tools.add('getDefectiveInventory');
  }
  if (/\b(restock|forecast|demand|run\s+out|stockout|reorder)\b/i.test(lower)) {
    tools.add('getInventoryForecast');
    tools.add('getLowStockProducts');
  }
  if (/\b(low\s+stock|out\s+of\s+stock|running\s+out)\b/i.test(lower)) {
    tools.add('getLowStockProducts');
  }
  if (
    /\b(variant|size|color|colour|xl|xxl|black|white|ml)\b/i.test(lower) &&
    /\b(stock|available|many|left|sell)\b/i.test(lower)
  ) {
    tools.add('getVariantStock');
  }
  if (
    /\b(inventory|valuation|invested\s+in\s+inventory|dead\s+stock|slow[- ]moving|haven'?t\s+sold)\b/i.test(
      lower,
    ) ||
    /স্টক/u.test(q)
  ) {
    tools.add('getInventorySummary');
  }

  // Products
  if (
    /\b(top\s+product|best[- ]selling|highest\s+revenue|most\s+sold|popular\s+product)\b/i.test(
      lower,
    )
  ) {
    tools.add('getTopProducts');
  }

  // Customers
  if (/\b(retention|repeat\s+customer|returning\s+customer|repeat\s+purchase)\b/i.test(lower)) {
    tools.add('getCustomerRetention');
  }
  if (
    /\b(customer|segment|vip|inactive\s+customer|haven'?t\s+purchased)\b/i.test(lower) ||
    /কাস্টমার/u.test(q)
  ) {
    tools.add('getCustomerSegments');
  }

  // Messenger / Inbox / Handoffs
  if (/\b(handoff|human\s+assistance|need\s+human|escalat)\b/i.test(lower)) {
    tools.add('getPendingHandoffs');
  }
  if (
    /\b(conversation|messenger|inbox|waiting\s+for\s+a?\s*reply|unread|ai\s+handle|unanswered)\b/i.test(
      lower,
    )
  ) {
    tools.add('getConversationStatistics');
  }

  // Team
  if (/\b(team|staff|workload|assigned|employee)\b/i.test(lower)) {
    tools.add('getTeamWorkload');
  }

  // Marketing / Promotions / Storefront
  if (/\b(coupon|promo|promotion|discount)\b/i.test(lower)) {
    tools.add('getPromotionPerformance');
  }
  if (/\b(storefront|website|abandoned\s+cart|newsletter|review|rating)\b/i.test(lower)) {
    tools.add('getStorefrontAnalytics');
  }

  // Complete daily summary
  if (
    /\b(complete\s+business\s+summary|daily\s+summary|business\s+summary|overview|glance|summary)\b/i.test(
      lower,
    ) ||
    /সারসংক্ষেপ/u.test(q)
  ) {
    tools.add('getSalesSummary');
    tools.add('getPendingOrders');
    tools.add('getLowStockProducts');
  }

  // Recommendation queries gather relevant evidence automatically
  if (wantsRecommendation && tools.size === 0) {
    tools.add('getSalesSummary');
    tools.add('getProfitSummary');
    tools.add('getOrderStatistics');
  }

  // Follow-up resolution: e.g. "what about last month?" or "compare with last week"
  if (tools.size === 0 && priorTools.length > 0) {
    const isFollowUp =
      /\b(last\s+month|last\s+week|yesterday|this\s+week|this\s+month|this\s+year|compare|what\s+about|and\s+for|how\s+about|previous)\b/i.test(
        lower,
      );
    if (isFollowUp) {
      for (const t of priorTools.slice(0, 2)) tools.add(t);
    }
  }

  // Unsupported / completely unrelated owner question (e.g. weather, external stock market)
  const clearlyUnsupported =
    tools.size === 0 &&
    /\b(weather|bitcoin|crypto|stock\s+market|president|football|cricket|movie|recipe|write\s+code)\b/i.test(
      lower,
    );

  // Default fallback for broad business questions
  if (tools.size === 0 && !clearlyUnsupported) {
    tools.add('getSalesSummary');
  }

  return {
    tools: [...tools].slice(0, MAX_TOOLS_PER_TURN),
    wantsRecommendation,
    whatIfPct,
    unsupported: clearlyUnsupported,
  };
}

function buildPresentation(businessName, range, results, priorResults, plan, membership) {
  const kpis = [];
  const tables = [];
  const actions = [];
  const sources = [];
  const limitations = [];
  const lines = [];
  let chart = null;

  const currency = results[0]?.currency ?? 'BDT';
  const asOf = results[0]?.asOf ?? new Date().toISOString();
  const periodLabel = range.from === range.to ? range.from : `${range.from} to ${range.to}`;

  const addAction = (label, path, cap) => {
    if (!cap || hasCapability(membership.role, cap)) {
      if (!actions.some((a) => a.path === path)) actions.push({ label, path });
    }
  };

  for (const res of results) {
    sources.push(`${res.tool} (${res.kind})`);
    const d = res.data;

    if (res.tool === 'getSalesSummary') {
      kpis.push(
        { label: 'Eligible orders', value: String(d.orders), kind: 'recorded' },
        { label: 'Order value', value: fmt(d.orderValue, currency), kind: 'recorded' },
        { label: 'Collected cash', value: fmt(d.collected, currency), kind: 'recorded' },
        { label: 'Avg order value', value: fmt(d.averageOrderValue, currency), kind: 'calculated' },
      );
      lines.push(
        `**Sales (${periodLabel}):** ${d.orders} eligible orders totaling **${fmt(d.orderValue, currency)}** (${fmt(d.collected, currency)} marked paid; AOV ${fmt(d.averageOrderValue, currency)}).`,
      );
      if (d.channels?.length) {
        tables.push({
          title: 'Sales by channel',
          columns: ['Source', 'Orders', 'Order value', 'Collected'],
          rows: d.channels
            .slice(0, 10)
            .map((c) => [
              c.label || c.source,
              String(c.orders),
              fmt(c.amount, currency),
              fmt(c.collected, currency),
            ]),
        });
      }
      addAction('View orders', 'orders', 'orders.read');
    }

    if (res.tool === 'getProfitSummary') {
      kpis.push(
        { label: 'Paid revenue', value: fmt(d.revenue, currency), kind: 'recorded' },
        { label: 'COGS', value: fmt(d.cogs, currency), kind: 'recorded' },
        { label: 'Expenses', value: fmt(d.expenses, currency), kind: 'recorded' },
        { label: 'Net operating profit', value: fmt(d.profit, currency), kind: 'calculated' },
      );
      if (d.profit === null) {
        limitations.push(
          'Accurate profit is unavailable for some items because historical cost prices are missing or restricted.',
        );
        lines.push(
          `**Financials (${periodLabel}):** Paid revenue was **${fmt(d.revenue, currency)}** and expenses were **${fmt(d.expenses, currency)}**, but net profit could not be fully computed due to missing historical cost snapshots.`,
        );
      } else {
        lines.push(
          `**Profit (${periodLabel}):** Paid revenue **${fmt(d.revenue, currency)}** minus COGS **${fmt(d.cogs, currency)}** and expenses **${fmt(d.expenses, currency)}** = **${fmt(d.profit, currency)}** net operating profit${d.grossMarginPct !== null ? ` (${d.grossMarginPct}% gross margin)` : ''}.`,
        );
      }
      addAction('View finance report', 'finance', 'finance.read');
    }

    if (res.tool === 'getExpenseBreakdown') {
      kpis.push({
        label: 'Total expenses',
        value: fmt(d.totalExpenses, currency),
        kind: 'recorded',
      });
      lines.push(
        `**Expenses (${periodLabel}):** ${fmt(d.totalExpenses, currency)} across ${d.categories.length} categories.`,
      );
      if (d.categories.length) {
        tables.push({
          title: 'Expense breakdown',
          columns: ['Category', 'Entries', 'Total'],
          rows: d.categories.map((c) => [c.category, String(c.count), fmt(c.total, currency)]),
        });
      }
      addAction('View expenses', 'finance', 'finance.read');
    }

    if (res.tool === 'getPendingOrders') {
      kpis.push(
        { label: 'Pending orders', value: String(d.pendingOrders), kind: 'recorded' },
        { label: 'Pending units', value: String(d.pendingUnits), kind: 'recorded' },
        { label: 'Pending > 24h', value: String(d.delayedOver24h), kind: 'recorded' },
      );
      lines.push(
        `**Pending Orders (live):** **${d.pendingOrders} orders** (${d.pendingUnits} product units) are awaiting confirmation, including **${d.delayedOver24h}** waiting over 24 hours.`,
      );
      if (d.items.length) {
        tables.push({
          title: 'Oldest pending orders',
          columns: ['Order #', 'Amount', 'Payment', 'Placed'],
          rows: d.items
            .slice(0, 10)
            .map((o) => [
              o.orderNumber,
              fmt(o.totalAmount, currency),
              o.paymentStatus,
              o.createdAt.slice(0, 10),
            ]),
        });
      }
      addAction('Review pending orders', 'orders?status=pending', 'orders.read');
    }

    if (res.tool === 'getRejectedPayments') {
      kpis.push(
        { label: 'Rejected payments', value: String(d.rejectedCount), kind: 'recorded' },
        {
          label: 'Awaiting verification',
          value: String(d.awaitingVerificationCount),
          kind: 'recorded',
        },
      );
      lines.push(
        `**Payments (${periodLabel}):** **${d.rejectedCount} rejected** (${fmt(d.rejectedAmount, currency)}) and **${d.awaitingVerificationCount} awaiting verification** (${fmt(d.awaitingVerificationAmount, currency)}).`,
      );
      if (d.items.length) {
        tables.push({
          title: 'Rejected & awaiting verification payments',
          columns: ['Order #', 'Wallet', 'Amount', 'Status', 'Reason'],
          rows: d.items
            .slice(0, 10)
            .map((p) => [
              p.orderNumber,
              p.provider,
              fmt(p.amount, currency),
              p.status,
              p.reason ?? '—',
            ]),
        });
      }
      addAction('Review pending payments', 'orders', 'payments.read');
    }

    if (res.tool === 'getReturnedProducts') {
      kpis.push(
        { label: 'Returned units', value: String(d.returnedUnits ?? 0), kind: 'recorded' },
        { label: 'Orders with returns', value: String(d.returnOrders ?? 0), kind: 'recorded' },
      );
      lines.push(
        `**Returns (${periodLabel}):** **${d.returnedUnits ?? 0} units** returned across **${d.returnOrders ?? 0} orders**.`,
      );
      if (d.rows?.length) {
        tables.push({
          title: 'Recorded return reasons',
          columns: ['Reason', 'Units', 'Orders'],
          rows: d.rows.map((r) => [
            r.reason ?? 'Not recorded',
            String(r.units),
            String(r.orders ?? '—'),
          ]),
        });
      }
      addAction('View returned orders', 'orders?scope=returned', 'orders.read');
    }

    if (res.tool === 'getOrderStatistics') {
      const statusEntries = Object.entries(d.byStatus ?? {});
      lines.push(
        `**Order Statistics (${periodLabel}):** ${statusEntries.map(([s, v]) => `${s}: ${v.count}`).join(', ') || 'No non-demo orders in this period'}.`,
      );
      addAction('View orders', 'orders', 'orders.read');
    }

    if (res.tool === 'getDefectiveInventory') {
      kpis.push(
        { label: 'Defective units', value: String(d.totalDefectiveUnits), kind: 'recorded' },
        { label: 'Affected products', value: String(d.affectedProducts), kind: 'recorded' },
      );
      lines.push(
        `**Defective/Damaged Inventory (${periodLabel}):** **${d.totalDefectiveUnits} units** across ${d.affectedProducts} products.`,
      );
      addAction('View inventory', 'inventory', 'inventory.read');
    }

    if (res.tool === 'getInventorySummary' || res.tool === 'getLowStockProducts') {
      kpis.push(
        { label: 'Units on hand', value: String(d.units ?? 0), kind: 'recorded' },
        { label: 'Out of stock', value: String(d.soldOut ?? 0), kind: 'recorded' },
        { label: 'Low stock', value: String(d.low ?? 0), kind: 'recorded' },
      );
      if (d.inventoryValuationAtCost !== undefined) {
        kpis.push({
          label: 'Cost valuation',
          value: fmt(d.inventoryValuationAtCost, currency),
          kind: 'calculated',
        });
      }
      lines.push(
        `**Inventory (live):** ${d.units ?? 0} units on hand, **${d.soldOut ?? 0} out of stock**, **${d.low ?? 0} low stock**${d.inventoryValuationAtCost !== undefined ? `, cost valuation **${fmt(d.inventoryValuationAtCost, currency)}**` : ''}.`,
      );
      if (d.items?.length) {
        tables.push({
          title: 'Low / out-of-stock products',
          columns: ['Product', 'SKU', 'Stock', 'Threshold'],
          rows: d.items
            .slice(0, 10)
            .map((p) => [p.name, p.sku ?? '—', String(p.stockQty), String(p.lowStockAt)]),
        });
      }
      if (d.slowMoving30d?.length) {
        tables.push({
          title: 'Slow-moving products (0 sales in 30 days)',
          columns: ['Product', 'SKU', 'Stock', 'Price'],
          rows: d.slowMoving30d
            .slice(0, 10)
            .map((p) => [p.name, p.sku ?? '—', String(p.stockQty), fmt(p.price, currency)]),
        });
      }
      addAction('View inventory alerts', 'inventory?status=alerts', 'inventory.read');
    }

    if (res.tool === 'getVariantStock') {
      lines.push(
        `**Variant Stock (${periodLabel}):** Found ${d.rows?.length ?? 0} matching variants.`,
      );
      if (d.rows?.length) {
        tables.push({
          title: 'Variant stock & sell-through',
          columns: ['Variant', 'Sold', 'On hand', 'Sell-through'],
          rows: d.rows
            .slice(0, 12)
            .map((r) => [
              `${r.label}${r.detail ? ` (${r.detail})` : ''}`,
              String(r.sold),
              r.onHand === null ? 'Supplier' : String(r.onHand),
              r.sellThrough === null ? '—' : `${r.sellThrough}%`,
            ]),
        });
      }
      addAction('View inventory', 'inventory', 'inventory.read');
    }

    if (res.tool === 'getTopProducts') {
      lines.push(
        `**Top Products (${periodLabel}):** ${
          d.products?.length
            ? d.products
                .slice(0, 5)
                .map((p) => `${p.name} (${p.units})`)
                .join(', ')
            : 'No eligible product sales in this period.'
        }`,
      );
      if (d.products?.length) {
        tables.push({
          title: 'Top products by units',
          columns: ['Product', 'Units sold'],
          rows: d.products.slice(0, 10).map((p) => [p.name, String(p.units)]),
        });
      }
      addAction('Open products', 'products', 'products.read');
    }

    if (res.tool === 'getCustomerRetention') {
      kpis.push(
        { label: 'Distinct buyers', value: String(d.buyers ?? 0), kind: 'recorded' },
        { label: 'Repeat buyers', value: String(d.repeatBuyers ?? 0), kind: 'calculated' },
      );
      lines.push(
        `**Customer Retention (${periodLabel}):** ${d.buyers ?? 0} distinct buyers, ${d.repeatBuyers ?? 0} repeat buyers (previous period: ${d.previousBuyers ?? 0} buyers, ${d.previousRepeat ?? 0} repeat).`,
      );
      addAction('View customers', 'customers', 'customers.read');
    }

    if (res.tool === 'getCustomerSegments') {
      kpis.push(
        { label: 'Total customers', value: String(d.totalCustomers), kind: 'recorded' },
        { label: 'VIP customers', value: String(d.segments.vip), kind: 'calculated' },
        { label: 'Inactive (>60d)', value: String(d.segments.inactive), kind: 'calculated' },
      );
      lines.push(
        `**Customer Segments:** ${d.totalCustomers} total — ${d.segments.new} new, ${d.segments.returning} returning, ${d.segments.vip} VIP, ${d.segments.inactive} inactive (>60 days).`,
      );
      addAction('View customers', 'customers', 'customers.read');
    }

    if (res.tool === 'getPaymentSummary') {
      kpis.push(
        { label: 'COD to collect', value: fmt(d.codReceivable, currency), kind: 'recorded' },
        { label: 'Other unpaid', value: fmt(d.otherUnpaid, currency), kind: 'recorded' },
        { label: 'Refunded', value: fmt(d.refundedValue, currency), kind: 'recorded' },
      );
      lines.push(
        `**Payments (${periodLabel}):** COD to collect **${fmt(d.codReceivable, currency)}** (${d.codCount ?? 0} orders), other unpaid **${fmt(d.otherUnpaid, currency)}**, refunded **${fmt(d.refundedValue, currency)}**.`,
      );
      addAction('View orders', 'orders', 'orders.read');
    }

    if (res.tool === 'getConversationStatistics') {
      kpis.push(
        { label: 'Open threads', value: String(d.messenger.open), kind: 'recorded' },
        { label: 'Unread messages', value: String(d.messenger.unreadPeriod), kind: 'recorded' },
        { label: 'AI replies', value: String(d.aiRepliesPeriod), kind: 'recorded' },
        { label: 'Webchat waiting', value: String(d.webchat.waitingForHuman), kind: 'recorded' },
      );
      lines.push(
        `**Inbox & AI (${periodLabel}):** ${d.messenger.open} open Messenger threads (${d.messenger.unreadPeriod} unread), ${d.webchat.waitingForHuman} webchats waiting for staff, ${d.aiRepliesPeriod} AI auto-pilot replies sent (${d.aiHandedOverPeriod} handed over).`,
      );
      addAction('Open inbox', 'inbox', 'inbox.read');
    }

    if (res.tool === 'getPendingHandoffs') {
      kpis.push(
        { label: 'Open handoffs', value: String(d.openCount), kind: 'recorded' },
        { label: 'Urgent', value: String(d.urgentCount), kind: 'recorded' },
      );
      lines.push(
        `**Human Handoffs (live):** **${d.openCount}** open assistance requests (${d.urgentCount} urgent).`,
      );
      if (d.items.length) {
        tables.push({
          title: 'Customers needing human assistance',
          columns: ['Customer', 'Channel', 'Priority', 'Reason', 'Status'],
          rows: d.items
            .slice(0, 10)
            .map((h) => [h.customerName, h.channel, h.priority, h.reason, h.status]),
        });
      }
      addAction('Open inbox', 'inbox', 'inbox.read');
    }

    if (res.tool === 'getTeamWorkload') {
      lines.push(`**Team Workload:** ${d.activeMembers} active team members.`);
      tables.push({
        title: 'Active team members',
        columns: ['Name', 'Role', 'Active handoffs'],
        rows: d.members.map((m) => [m.name, m.role, String(m.activeHandoffs)]),
      });
    }

    if (res.tool === 'getPromotionPerformance') {
      lines.push(
        `**Promotions (${periodLabel}):** ${d.activePromotionsCount} active promotions; ${d.discountOrders ?? 0} orders used discounts totaling ${fmt(d.discountTotal, currency)}.`,
      );
    }

    if (res.tool === 'getStorefrontAnalytics') {
      kpis.push(
        { label: 'Newsletter subs', value: String(d.newsletterSubscribed), kind: 'recorded' },
        { label: 'Published reviews', value: String(d.publishedReviews), kind: 'recorded' },
        { label: 'Abandoned carts', value: String(d.abandonedCartsPeriod), kind: 'recorded' },
      );
      lines.push(
        `**Storefront (${periodLabel}):** ${d.newsletterSubscribed} newsletter subscribers, ${d.publishedReviews} published reviews${d.averageRating ? ` (avg ${d.averageRating}/5)` : ''}, ${d.abandonedCartsPeriod} abandoned carts.`,
      );
    }

    if (res.tool === 'getInventoryForecast') {
      const items = d.items ?? d.forecasts ?? [];
      lines.push(
        `**Inventory Forecast (prediction):** Evaluated ${items.length} products based on historical fulfilled sales.`,
      );
      if (items.length) {
        tables.push({
          title: 'Reorder forecast (prediction)',
          columns: ['Product', 'Stock', 'Avg daily demand', 'Days left', 'Suggested reorder'],
          rows: items
            .slice(0, 10)
            .map((i) => [
              i.name ?? i.productName ?? 'Product',
              String(i.stockQty ?? i.currentStock ?? '—'),
              String(i.avgDailyDemand ?? '—'),
              i.daysRemaining === null || i.daysRemaining === undefined
                ? '—'
                : String(i.daysRemaining),
              String(i.suggestedReorderQty ?? 0),
            ]),
        });
      }
      addAction('View inventory', 'inventory', 'inventory.read');
    }

    if (res.tool === 'getBusinessComparison') {
      lines.push(
        `**Authorized Business Comparison (${periodLabel}):** Comparing ${d.businesses.length} authorized businesses.`,
      );
      if (d.mixedCurrencies) {
        limitations.push(
          'Businesses use different currencies; totals are kept separate without conversion.',
        );
      }
      tables.push({
        title: 'Business comparison',
        columns: ['Business', 'Currency', 'Orders', 'Order value', 'Collected'],
        rows: d.businesses.map((b) => [
          b.name,
          b.currency,
          String(b.orders),
          fmt(b.orderValue, b.currency),
          fmt(b.collected, b.currency),
        ]),
      });
    }
  }

  // Period-over-period comparison chart & deltas
  if (priorResults.length > 0 && range.compareWith) {
    const compRows = [];
    const chartPoints = [];
    for (let i = 0; i < results.length; i += 1) {
      const cur = results[i];
      const prev = priorResults[i];
      if (!prev) continue;
      if (cur.tool === 'getSalesSummary') {
        const delta = pctDelta(cur.data.orderValue, prev.data.orderValue);
        compRows.push([
          'Order value',
          fmt(cur.data.orderValue, currency),
          fmt(prev.data.orderValue, currency),
          delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta}%`,
        ]);
        chartPoints.push(
          {
            label: `${range.compareWith.from}..${range.compareWith.to}`,
            value: Number(prev.data.orderValue ?? 0),
          },
          { label: `${range.from}..${range.to}`, value: Number(cur.data.orderValue ?? 0) },
        );
      }
      if (cur.tool === 'getProfitSummary') {
        const delta = pctDelta(cur.data.profit, prev.data.profit);
        compRows.push([
          'Net operating profit',
          fmt(cur.data.profit, currency),
          fmt(prev.data.profit, currency),
          delta === null ? '—' : `${delta > 0 ? '+' : ''}${delta}%`,
        ]);
      }
    }
    if (compRows.length) {
      tables.unshift({
        title: `Period comparison (${range.from}–${range.to} vs ${range.compareWith.from}–${range.compareWith.to})`,
        columns: ['Metric', 'Current period', 'Previous period', 'Change'],
        rows: compRows,
      });
      if (chartPoints.length) {
        chart = { type: 'bar', title: 'Period comparison', unit: currency, points: chartPoints };
      }
    }
  }

  // Hypothetical What-If calculation (explicitly labeled as hypothetical)
  if (plan.whatIfPct !== null) {
    const profitRes = results.find((r) => r.tool === 'getProfitSummary');
    const salesRes = results.find((r) => r.tool === 'getSalesSummary');
    const baseRev = Number(profitRes?.data?.revenue ?? salesRes?.data?.orderValue ?? 0);
    const deltaRev = baseRev * (plan.whatIfPct / 100);
    const estProfit =
      profitRes?.data?.profit !== null && profitRes?.data?.profit !== undefined
        ? Number(profitRes.data.profit) + deltaRev
        : null;
    lines.push(
      `\n**Hypothetical Scenario (${plan.whatIfPct > 0 ? '+' : ''}${plan.whatIfPct}% price change — NOT recorded data):** Assuming constant unit volume (which may change in reality), estimated revenue change is **${fmt(deltaRev, currency)}**${estProfit !== null ? `, giving a hypothetical net profit of **${fmt(estProfit, currency)}**` : ''}.`,
    );
  }

  // Structured 5-part Business Recommendation (Phase 11)
  if (plan.wantsRecommendation) {
    const sales = results.find((r) => r.tool === 'getSalesSummary')?.data;
    const profit = results.find((r) => r.tool === 'getProfitSummary')?.data;
    const orders = results.find((r) => r.tool === 'getOrderStatistics')?.data;
    const lowStock = results.find((r) => r.tool === 'getLowStockProducts')?.data;

    const obs = [];
    if (sales) obs.push(`${sales.orders} eligible orders (${fmt(sales.orderValue, currency)})`);
    if (profit && profit.profit !== null) obs.push(`net profit ${fmt(profit.profit, currency)}`);
    if (orders?.returns?.returnedUnits) obs.push(`${orders.returns.returnedUnits} returned units`);
    if (lowStock?.soldOut) obs.push(`${lowStock.soldOut} out-of-stock products`);

    lines.push(
      '\n### Structured Recommendation',
      `1. **Observation:** For ${periodLabel}, recorded figures show ${obs.join(', ') || 'limited activity'}.`,
      `2. **Supporting evidence:** Verified directly from ${sources.join(', ')}.`,
      `3. **Possible explanation:** ${orders?.returns?.returnedUnits > 0 ? 'Returns reduce net realized revenue and increase handling cost.' : lowStock?.soldOut > 0 ? 'Out-of-stock active items cap conversion on high-intent traffic.' : 'Margin and volume depend on product mix, fulfillment speed, and repeat orders.'}`,
      `4. **Recommended action:** ${lowStock?.soldOut > 0 ? 'Prioritize restocking out-of-stock items with active demand.' : orders?.returns?.returnedUnits > 0 ? 'Review recorded return reasons and clarify product sizing/descriptions.' : 'Focus on top-converting products, timely confirmation of pending orders, and cost tracking.'}`,
      '5. **Expected outcome & uncertainty:** Impact depends on customer demand elasticity and execution; treat projections as directional guidance rather than guaranteed outcomes.',
    );
  }

  const followUps = [
    'Compare this month with last month',
    'Which products should I restock?',
    'How many orders are pending right now?',
  ];

  return {
    reply:
      lines.join('\n\n') || `No matching records were found for ${businessName} (${periodLabel}).`,
    kpis: kpis.slice(0, 6),
    tables,
    chart,
    actions,
    sources,
    limitations,
    followUps,
    metadata: {
      businessName,
      period: { from: range.from, to: range.to, label: range.label },
      compareWith: range.compareWith,
      currency,
      timezone: range.timezone,
      asOf,
      dataKind: plan.whatIfPct !== null ? 'hypothetical' : (results[0]?.kind ?? 'recorded'),
    },
  };
}

/**
 * Main conversational Owner Business Copilot handler (`POST /businesses/:businessId/ai/copilot/chat`).
 */
export async function chatWithCopilot(
  db,
  config,
  membership,
  actor,
  { conversationId, question, from, to, provider },
) {
  const { businessId } = membership;
  const [[biz]] = await db.execute('SELECT name, currency FROM businesses WHERE id = ?', [
    businessId,
  ]);
  if (!biz) throw new AppError(404, 'NOT_FOUND', 'Business not found.');

  // Load bounded prior conversation context (re-verifying ownership)
  let priorTools = [];
  if (conversationId) {
    const [[conv]] = await db.execute(
      'SELECT id FROM copilot_conversations WHERE business_id = ? AND id = ? AND user_id = ?',
      [businessId, conversationId, actor.userId],
    );
    if (!conv) throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
    const [prevMsgs] = await db.execute(
      `SELECT tool_name FROM copilot_messages
       WHERE business_id = ? AND conversation_id = ? AND role = 'assistant' AND tool_name IS NOT NULL
       ORDER BY id DESC LIMIT 3`,
      [businessId, conversationId],
    );
    priorTools = prevMsgs.flatMap((m) => String(m.tool_name).split(',')).filter(Boolean);
  }

  const language = detectLanguage(question);
  const plan = planOwnerQuery(question, priorTools);
  const range = parseDateRange(question, { from, to, defaultWindow: 'today' });

  let presentation;
  let toolsExecuted = [];

  if (plan.unsupported) {
    presentation = {
      reply:
        language === 'bn'
          ? 'আমি আপনার ব্যবসার বিক্রয়, লাভ-ক্ষতি, অর্ডার, স্টক, কাস্টমার এবং ইনবক্স ডেটা নিয়ে সাহায্য করতে পারি। অনুগ্রহ করে ব্যবসার কোনো প্রশ্ন করুন।'
          : 'I am your NexOps Business Copilot and can answer questions about your sales, profit, expenses, orders, inventory, customers, inbox, and storefront data. What would you like to check?',
      kpis: [],
      tables: [],
      chart: null,
      actions: [],
      sources: [],
      limitations: ['Question is outside authorized business analytics scope.'],
      followUps: [
        "What were today's total sales?",
        'What was my net operating profit this month?',
        'Which products are running out of stock?',
      ],
      metadata: {
        businessName: biz.name,
        period: { from: range.from, to: range.to, label: range.label },
        compareWith: null,
        currency: biz.currency,
        timezone: range.timezone,
        asOf: new Date().toISOString(),
        dataKind: 'recorded',
      },
    };
  } else {
    // Enforce server-side RBAC on every planned tool — reject if user lacks permission for ALL planned tools
    const permitted = [];
    const denied = [];
    for (const toolName of plan.tools) {
      const def = COPILOT_TOOL_REGISTRY[toolName];
      if (!def) continue;
      if (hasCapability(membership.role, def.capability)) {
        permitted.push(toolName);
      } else {
        denied.push({ tool: toolName, capability: def.capability });
      }
    }
    if (permitted.length === 0 && denied.length > 0) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `Your role (${membership.role}) does not have permission (${denied[0].capability}) to access this business data.`,
      );
    }

    // Execute all permitted tools in parallel (bounded to MAX_TOOLS_PER_TURN)
    const results = await Promise.all(
      permitted.map((t) =>
        runCopilotTool(db, membership, actor, t, {
          from: range.from,
          to: range.to,
          query: t === 'getVariantStock' ? question : undefined,
        }),
      ),
    );
    toolsExecuted = permitted;

    // If period comparison requested, fetch prior period for comparable tools
    let priorResults = [];
    if (range.compareWith) {
      priorResults = await Promise.all(
        permitted.map((t) =>
          runCopilotTool(db, membership, actor, t, {
            from: range.compareWith.from,
            to: range.compareWith.to,
          }).catch(() => null),
        ),
      );
    }

    presentation = buildPresentation(biz.name, range, results, priorResults, plan, membership);
    if (denied.length > 0) {
      presentation.limitations.push(
        `Some requested metrics (${denied.map((d) => d.tool).join(', ')}) were omitted due to your role permissions.`,
      );
    }

    // Optional Groq natural explanation enhancement (only if configured + disclosure accepted + quota available)
    if (config?.ai?.configured) {
      const settings = await aiRepo.findSettings(db, businessId);
      if (settings?.disclosure_accepted_at && (await reserveAiQuota(db, config, businessId))) {
        try {
          const client = provider ?? createAiProvider(config.ai);
          const completion = await client.complete({
            system:
              'You are NexOps AI Business Copilot. Summarize the provided verified business metrics clearly in 2-4 concise sentences in the same language as the user question (English, Bangla, or Banglish). Never alter, round differently, or invent any numbers. Clearly separate facts from advice.',
            user: JSON.stringify({
              question,
              language,
              verifiedSummary: presentation.reply,
              kpis: presentation.kpis,
              limitations: presentation.limitations,
            }),
          });
          if (completion?.content && completion.content.trim().length > 10) {
            presentation.aiNarrative = completion.content.trim().slice(0, 1200);
          }
        } catch {
          // Graceful fallback: deterministic presentation.reply is already complete and accurate.
        }
      }
    }
  }

  // Persist turn in copilot_conversations & copilot_messages
  return withTransaction(db, async (conn) => {
    let convId = conversationId;
    if (!convId) {
      const title = question.trim().slice(0, 120);
      const [ins] = await conn.execute(
        'INSERT INTO copilot_conversations (business_id, user_id, title) VALUES (?, ?, ?)',
        [businessId, actor.userId, title],
      );
      convId = String(ins.insertId);
    } else {
      await conn.execute(
        'UPDATE copilot_conversations SET updated_at = CURRENT_TIMESTAMP(3) WHERE business_id = ? AND id = ?',
        [businessId, convId],
      );
    }

    await conn.execute(
      "INSERT INTO copilot_messages (business_id, conversation_id, role, content) VALUES (?, ?, 'user', ?)",
      [businessId, convId, question.trim()],
    );
    const [msgIns] = await conn.execute(
      `INSERT INTO copilot_messages (business_id, conversation_id, role, content, tool_name, payload)
       VALUES (?, ?, 'assistant', ?, ?, ?)`,
      [
        businessId,
        convId,
        presentation.aiNarrative
          ? `${presentation.aiNarrative}\n\n${presentation.reply}`
          : presentation.reply,
        toolsExecuted.join(',') || null,
        JSON.stringify(presentation),
      ],
    );

    return {
      conversationId: convId,
      messageId: String(msgIns.insertId),
      tools: toolsExecuted,
      ...presentation,
    };
  });
}
