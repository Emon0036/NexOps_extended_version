import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { cents, decimal } from '../operations/orderPlacement.js';

export const DEFAULT_SEGMENT_RULES = Object.freeze({
  vipMinSpend: 10000,
  highValueMinAov: 2500,
  frequentMinOrders: 3,
  inactiveDays: 60,
});

/**
 * Pure, transparent customer segmentation from first-party order metrics.
 */
export function computeCustomerSegments(metrics, rules = DEFAULT_SEGMENT_RULES, now = new Date()) {
  const segments = [];
  const totalOrders = Number(metrics.eligibleOrders ?? 0);
  const spend = Number(metrics.eligibleSpend ?? 0);
  const aov = totalOrders > 0 ? spend / totalOrders : 0;
  const lastAt = metrics.lastOrderAt ? new Date(metrics.lastOrderAt) : null;
  const daysSinceLast = lastAt ? Math.floor((now.getTime() - lastAt.getTime()) / 86_400_000) : null;

  if (totalOrders <= 1) segments.push('new');
  if (totalOrders >= 2) segments.push('returning');
  if (spend >= Number(rules.vipMinSpend)) segments.push('vip');
  if (aov >= Number(rules.highValueMinAov)) segments.push('high_value');
  if (totalOrders >= Number(rules.frequentMinOrders)) segments.push('frequent');
  if (daysSinceLast !== null && daysSinceLast >= Number(rules.inactiveDays)) {
    segments.push('inactive');
  }
  if (Number(metrics.cancelledOrders ?? 0) > 0 || Number(metrics.returnedOrders ?? 0) > 0) {
    segments.push('needs_follow_up');
  }
  return segments;
}

/**
 * Explainable human-in-the-loop order review signals using authorized first-party data only.
 * Never accuses of fraud and never auto-rejects.
 */
export function evaluateOrderRisk(signals) {
  const reasons = [];
  if (!signals.hasPhone) {
    reasons.push({ code: 'MISSING_PHONE', label: 'No phone number recorded for delivery.' });
  }
  if (!signals.hasAddress) {
    reasons.push({ code: 'MISSING_ADDRESS', label: 'Delivery address is incomplete.' });
  }
  if (Number(signals.priorUnsuccessful ?? 0) >= 2) {
    reasons.push({
      code: 'PRIOR_UNSUCCESSFUL_DELIVERIES',
      label: `${signals.priorUnsuccessful} previous cancelled or returned orders in this business.`,
    });
  }
  if (Number(signals.recentAttempts24h ?? 0) >= 3) {
    reasons.push({
      code: 'REPEATED_RECENT_ORDERS',
      label: `${signals.recentAttempts24h} orders placed within the last 24 hours.`,
    });
  }
  const riskLevel = reasons.length >= 2 ? 'high' : reasons.length === 1 ? 'medium' : 'low';
  return { riskLevel, reasons, requiresHumanReview: reasons.length > 0 };
}

export async function getCustomerProfile(db, membership, customerId) {
  const { businessId } = membership;
  const [[cust]] = await db.execute('SELECT * FROM customers WHERE business_id = ? AND id = ?', [
    businessId,
    customerId,
  ]);
  if (!cust) throw new AppError(404, 'NOT_FOUND', 'Customer not found.');

  const [[rulesRow]] = await db.execute(
    'SELECT * FROM customer_segment_rules WHERE business_id = ?',
    [businessId],
  );
  const rules = rulesRow
    ? {
        vipMinSpend: Number(rulesRow.vip_min_spend),
        highValueMinAov: Number(rulesRow.high_value_min_aov),
        frequentMinOrders: Number(rulesRow.frequent_min_orders),
        inactiveDays: Number(rulesRow.inactive_days),
      }
    : DEFAULT_SEGMENT_RULES;

  const [[stats]] = await db.execute(
    `SELECT
       COUNT(*) AS total_orders,
       SUM(CASE WHEN status NOT IN ('cancelled','returned') AND payment_status NOT IN ('void','refunded') THEN 1 ELSE 0 END) AS eligible_orders,
       COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','returned') AND payment_status NOT IN ('void','refunded') THEN total ELSE 0 END), 0) AS eligible_spend,
       SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) AS delivered_orders,
       SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_orders,
       SUM(CASE WHEN status = 'returned' THEN 1 ELSE 0 END) AS returned_orders,
       MAX(created_at) AS last_order_at
     FROM orders
     WHERE business_id = ? AND customer_id = ? AND is_demo = FALSE`,
    [businessId, customerId],
  );

  const [tags] = await db.execute(
    `SELECT t.id, t.name, t.color
     FROM customer_tag_links l
     JOIN customer_tags t ON t.business_id = l.business_id AND t.id = l.tag_id
     WHERE l.business_id = ? AND l.customer_id = ?
     ORDER BY t.name ASC`,
    [businessId, customerId],
  );

  const [recentOrders] = await db.execute(
    `SELECT id, order_number, status, payment_status, total, currency, created_at
     FROM orders
     WHERE business_id = ? AND customer_id = ?
     ORDER BY created_at DESC LIMIT 10`,
    [businessId, customerId],
  );

  const eligibleOrders = Number(stats?.eligible_orders ?? 0);
  const eligibleSpendCents = cents(stats?.eligible_spend ?? '0');
  const aovCents = eligibleOrders > 0 ? eligibleSpendCents / BigInt(eligibleOrders) : 0n;

  const metrics = {
    totalOrders: Number(stats?.total_orders ?? 0),
    eligibleOrders,
    eligibleSpend: decimal(eligibleSpendCents),
    averageOrderValue: decimal(aovCents),
    deliveredOrders: Number(stats?.delivered_orders ?? 0),
    cancelledOrders: Number(stats?.cancelled_orders ?? 0),
    returnedOrders: Number(stats?.returned_orders ?? 0),
    lastOrderAt: stats?.last_order_at ? stats.last_order_at.toISOString() : null,
  };

  return {
    customer: {
      id: String(cust.id),
      name: cust.name,
      phone: cust.phone,
      email: cust.email,
      city: cust.city,
      area: cust.area,
      notes: cust.notes,
      status: cust.status,
      contactPref: cust.contact_pref ?? 'any',
      createdAt: cust.created_at.toISOString(),
    },
    metrics,
    segments: computeCustomerSegments(metrics, rules),
    rules,
    tags: tags.map((t) => ({ id: String(t.id), name: t.name, color: t.color })),
    recentOrders: recentOrders.map((o) => ({
      id: String(o.id),
      orderNumber: o.order_number,
      status: o.status,
      paymentStatus: o.payment_status,
      total: o.total,
      currency: o.currency,
      createdAt: o.created_at.toISOString(),
    })),
  };
}

export async function listTags(db, membership) {
  const [rows] = await db.execute(
    'SELECT id, name, color FROM customer_tags WHERE business_id = ? ORDER BY name ASC',
    [membership.businessId],
  );
  return { items: rows.map((r) => ({ id: String(r.id), name: r.name, color: r.color })) };
}

export async function createTag(db, membership, actor, { name, color }) {
  const { businessId } = membership;
  try {
    const [res] = await db.execute(
      'INSERT INTO customer_tags (business_id, name, color) VALUES (?, ?, ?)',
      [businessId, name, color ?? 'neutral'],
    );
    await insertAuditLog(db, {
      action: 'crm.tag_created',
      resourceType: 'customer_tag',
      resourceId: String(res.insertId),
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { name },
    });
    return { tag: { id: String(res.insertId), name, color: color ?? 'neutral' } };
  } catch (err) {
    if (err?.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'TAG_EXISTS', 'A tag with this name already exists.');
    }
    throw err;
  }
}

export async function setCustomerTags(db, membership, actor, customerId, tagIds) {
  const { businessId } = membership;
  await withTransaction(db, async (conn) => {
    const [[cust]] = await conn.execute(
      'SELECT id FROM customers WHERE business_id = ? AND id = ?',
      [businessId, customerId],
    );
    if (!cust) throw new AppError(404, 'NOT_FOUND', 'Customer not found.');
    await conn.execute('DELETE FROM customer_tag_links WHERE business_id = ? AND customer_id = ?', [
      businessId,
      customerId,
    ]);
    for (const tagId of [...new Set(tagIds)]) {
      await conn.execute(
        'INSERT INTO customer_tag_links (business_id, customer_id, tag_id) VALUES (?, ?, ?)',
        [businessId, customerId, tagId],
      );
    }
    await insertAuditLog(conn, {
      action: 'crm.customer_tags_updated',
      resourceType: 'customer',
      resourceId: String(customerId),
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { tagCount: tagIds.length },
    });
  });
  return { updated: true };
}

export async function saveSegmentRules(db, membership, actor, input) {
  const { businessId } = membership;
  await db.execute(
    `INSERT INTO customer_segment_rules
     (business_id, vip_min_spend, high_value_min_aov, frequent_min_orders, inactive_days, updated_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       vip_min_spend = VALUES(vip_min_spend),
       high_value_min_aov = VALUES(high_value_min_aov),
       frequent_min_orders = VALUES(frequent_min_orders),
       inactive_days = VALUES(inactive_days),
       updated_by_user_id = VALUES(updated_by_user_id)`,
    [
      businessId,
      input.vipMinSpend,
      input.highValueMinAov,
      input.frequentMinOrders,
      input.inactiveDays,
      actor.userId,
    ],
  );
  return { rules: input };
}

export async function assessOrderRisk(db, membership, orderId) {
  const { businessId } = membership;
  const [[order]] = await db.execute(
    `SELECT o.id, o.customer_id, o.shipping_phone, o.shipping_address, o.created_at, c.phone AS customer_phone
     FROM orders o
     JOIN customers c ON c.business_id = o.business_id AND c.id = o.customer_id
     WHERE o.business_id = ? AND o.id = ?`,
    [businessId, orderId],
  );
  if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

  const [[hist]] = await db.execute(
    `SELECT
       SUM(CASE WHEN status IN ('cancelled', 'returned') AND id <> ? THEN 1 ELSE 0 END) AS prior_unsuccessful,
       SUM(CASE WHEN created_at >= ? - INTERVAL 24 HOUR THEN 1 ELSE 0 END) AS recent_24h
     FROM orders
     WHERE business_id = ? AND customer_id = ?`,
    [order.id, order.created_at, businessId, order.customer_id],
  );

  const assessment = evaluateOrderRisk({
    hasPhone: Boolean(order.shipping_phone || order.customer_phone),
    hasAddress: Boolean(order.shipping_address),
    priorUnsuccessful: Number(hist?.prior_unsuccessful ?? 0),
    recentAttempts24h: Number(hist?.recent_24h ?? 0),
  });

  await db.execute(
    `INSERT INTO order_risk_reviews (business_id, order_id, risk_level, reasons, decision)
     VALUES (?, ?, ?, ?, 'pending')
     ON DUPLICATE KEY UPDATE risk_level = VALUES(risk_level), reasons = VALUES(reasons)`,
    [businessId, order.id, assessment.riskLevel, JSON.stringify(assessment.reasons)],
  );

  const [[saved]] = await db.execute(
    'SELECT * FROM order_risk_reviews WHERE business_id = ? AND order_id = ?',
    [businessId, order.id],
  );
  return {
    review: {
      id: String(saved.id),
      orderId: String(saved.order_id),
      riskLevel: saved.risk_level,
      reasons: typeof saved.reasons === 'string' ? JSON.parse(saved.reasons) : saved.reasons,
      decision: saved.decision,
      reviewNote: saved.review_note,
      reviewedAt: saved.reviewed_at ? saved.reviewed_at.toISOString() : null,
    },
  };
}

export async function decideOrderRisk(db, membership, actor, orderId, { decision, reviewNote }) {
  const { businessId } = membership;
  await assessOrderRisk(db, membership, orderId);
  await db.execute(
    `UPDATE order_risk_reviews
     SET decision = ?, review_note = ?, reviewed_by_user_id = ?, reviewed_at = UTC_TIMESTAMP(3)
     WHERE business_id = ? AND order_id = ?`,
    [decision, reviewNote ?? null, actor.userId, businessId, orderId],
  );
  await insertAuditLog(db, {
    action: 'crm.order_risk_reviewed',
    resourceType: 'order',
    resourceId: String(orderId),
    businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
    metadata: { decision },
  });
  return assessOrderRisk(db, membership, orderId);
}
