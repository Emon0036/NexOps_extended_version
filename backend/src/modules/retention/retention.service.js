import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';

export async function getLoyaltySettings(db, membership) {
  const [[row]] = await db.execute('SELECT * FROM loyalty_settings WHERE business_id = ?', [
    membership.businessId,
  ]);
  return {
    settings: row
      ? {
          enabled: Boolean(row.enabled),
          pointsPerCurrency: Number(row.points_per_currency),
          currencyPerPoint: Number(row.currency_per_point),
          minRedeemPoints: Number(row.min_redeem_points),
          expiryDays: Number(row.expiry_days),
        }
      : {
          enabled: false,
          pointsPerCurrency: 0.1,
          currencyPerPoint: 1,
          minRedeemPoints: 50,
          expiryDays: 365,
        },
  };
}

export async function saveLoyaltySettings(db, membership, actor, input) {
  const { businessId } = membership;
  await db.execute(
    `INSERT INTO loyalty_settings
     (business_id, enabled, points_per_currency, currency_per_point, min_redeem_points, expiry_days)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       enabled = VALUES(enabled),
       points_per_currency = VALUES(points_per_currency),
       currency_per_point = VALUES(currency_per_point),
       min_redeem_points = VALUES(min_redeem_points),
       expiry_days = VALUES(expiry_days)`,
    [
      businessId,
      input.enabled,
      input.pointsPerCurrency,
      input.currencyPerPoint,
      input.minRedeemPoints,
      input.expiryDays,
    ],
  );
  await insertAuditLog(db, {
    action: 'loyalty.settings_updated',
    resourceType: 'loyalty_settings',
    resourceId: businessId,
    businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
    metadata: { enabled: input.enabled },
  });
  return getLoyaltySettings(db, membership);
}

export async function adjustLoyaltyPoints(
  db,
  membership,
  actor,
  { customerId, kind, points, note },
) {
  const { businessId } = membership;
  return withTransaction(db, async (conn) => {
    const [[cust]] = await conn.execute(
      'SELECT id FROM customers WHERE business_id = ? AND id = ?',
      [businessId, customerId],
    );
    if (!cust) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found.');

    await conn.execute(
      `INSERT INTO loyalty_accounts (business_id, customer_id, points_balance)
       VALUES (?, ?, 0) ON DUPLICATE KEY UPDATE customer_id = customer_id`,
      [businessId, customerId],
    );
    const [[acc]] = await conn.execute(
      'SELECT * FROM loyalty_accounts WHERE business_id = ? AND customer_id = ? FOR UPDATE',
      [businessId, customerId],
    );

    const delta =
      kind === 'redeem' || kind === 'refund_adjust' ? -Math.abs(points) : Math.abs(points);
    if (acc.points_balance + delta < 0) {
      throw new AppError(
        409,
        'INSUFFICIENT_POINTS',
        'Customer does not have enough loyalty points.',
      );
    }

    await conn.execute(
      `UPDATE loyalty_accounts
       SET points_balance = points_balance + ?,
           lifetime_earned = lifetime_earned + ?,
           lifetime_redeemed = lifetime_redeemed + ?
       WHERE business_id = ? AND id = ?`,
      [delta, delta > 0 ? delta : 0, kind === 'redeem' ? Math.abs(points) : 0, businessId, acc.id],
    );
    await conn.execute(
      `INSERT INTO loyalty_transactions (business_id, loyalty_account_id, kind, points, note)
       VALUES (?, ?, ?, ?, ?)`,
      [businessId, acc.id, kind, delta, note ?? null],
    );
    return { balance: acc.points_balance + delta };
  });
}

export async function listNewsletterCampaigns(db, membership) {
  const [rows] = await db.execute(
    'SELECT * FROM newsletter_campaigns WHERE business_id = ? ORDER BY id DESC LIMIT 50',
    [membership.businessId],
  );
  const [[{ confirmed }]] = await db.execute(
    "SELECT COUNT(*) AS confirmed FROM newsletter_subscribers WHERE business_id = ? AND status = 'confirmed'",
    [membership.businessId],
  );
  return {
    confirmedSubscribers: Number(confirmed),
    campaigns: rows.map((r) => ({
      id: String(r.id),
      subject: r.subject,
      body: r.body,
      status: r.status,
      recipientCount: Number(r.recipient_count),
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export async function createNewsletterCampaign(db, membership, actor, { subject, body }) {
  const { businessId } = membership;
  const [res] = await db.execute(
    `INSERT INTO newsletter_campaigns (business_id, subject, body, status, created_by_user_id)
     VALUES (?, ?, ?, 'draft', ?)`,
    [businessId, subject, body, actor.userId],
  );
  return { campaign: { id: String(res.insertId), subject, body, status: 'draft' } };
}
