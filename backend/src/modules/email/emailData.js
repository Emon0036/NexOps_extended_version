import { hashToken, randomToken } from '../../shared/security/tokens.js';
import { publicMediaUrl } from '../media/media.service.js';
import { withDefaults } from './emailEvents.js';

/** Reads what an email needs when it is sent, so it reflects current names, choices and addresses. */

const parse = (value) => (typeof value === 'string' ? JSON.parse(value) : value);

/** The store's look and email choices. Works for a business without a storefront too. */
export async function loadStore(db, config, businessId) {
  const [[row]] = await db.execute(
    `SELECT b.id, b.status, COALESCE(s.display_name, b.name) AS name, s.slug, s.accent_color,
            s.contact_email, s.contact_phone, m.storage_key, e.language, e.footer_note, e.choices,
            e.notify_email, e.notify_verified_at, e.sender_name, e.reply_to, e.texts
       FROM businesses b
       LEFT JOIN storefronts s ON s.business_id = b.id
       LEFT JOIN media_assets m ON m.business_id = s.business_id AND m.id = s.logo_media_id
       LEFT JOIN store_email_settings e ON e.business_id = b.id
      WHERE b.id = ?`,
    [businessId],
  );
  if (!row) return null;
  return {
    id: String(row.id),
    active: row.status === 'active',
    slug: row.slug,
    choices: withDefaults(parse(row.choices)),
    notifyEmail: row.notify_verified_at ? row.notify_email : null,
    senderName: row.sender_name ?? row.name,
    contactEmail: row.contact_email,
    brand: {
      name: row.name,
      accent: row.accent_color ?? '#1f4d3f',
      logo: row.storage_key ? `${config.appOrigin}${publicMediaUrl(row.storage_key)}` : null,
      email: row.reply_to ?? row.contact_email,
      phone: row.contact_phone,
      footerNote: row.footer_note,
      lang: row.language ?? 'en',
      texts: parse(row.texts) ?? {},
    },
  };
}

/**
 * Where the store's own alerts go: the confirmed notification address, or else the first owner
 * whose sign-in address is confirmed. An address nobody confirmed gets nothing.
 */
export async function ownerAddress(db, store) {
  if (store.notifyEmail) return store.notifyEmail;
  const [rows] = await db.execute(
    `SELECT u.email FROM business_members m JOIN users u ON u.id = m.user_id
      WHERE m.business_id = ? AND m.role = 'owner' AND m.status = 'active' AND u.status = 'active'
        AND u.email_verified_at IS NOT NULL
      ORDER BY u.id LIMIT 1`,
    [store.id],
  );
  return rows[0]?.email ?? null;
}

/** An order with its buyer's account and newest wallet payment. */
export async function loadOrder(db, businessId, orderId) {
  const [rows] = await db.execute(
    `SELECT o.*, a.email AS account_email, a.email_verified_at, a.status AS account_status,
            a.notify_order_updates, a.notify_request_updates
       FROM orders o
       LEFT JOIN customer_accounts a ON a.business_id = o.business_id AND a.id = o.customer_account_id
      WHERE o.business_id = ? AND o.id = ?`,
    [businessId, orderId],
  );
  return rows[0] ?? null;
}

/** The facts templates use. No phone number or street: an inbox is not a safe place for them. */
export async function orderFacts(db, config, row) {
  const key = [row.business_id, row.id];
  const [[items], [payments], [events], [deliveryOpts]] = await Promise.all([
    db.execute(
      `SELECT i.product_name, i.variant_options, i.quantity, i.unit_price, i.line_total,
              (SELECT m.storage_key FROM product_images p
                 JOIN media_assets m ON m.business_id = p.business_id AND m.id = p.media_id
                WHERE p.product_id = i.product_id ORDER BY p.position LIMIT 1) AS storage_key
         FROM order_items i WHERE i.business_id = ? AND i.order_id = ? ORDER BY i.id`,
      key,
    ),
    db.execute(
      `SELECT id, provider_name, transaction_id, status, amount, can_resubmit, rejection_reason FROM order_payments
        WHERE business_id = ? AND order_id = ? ORDER BY id DESC LIMIT 1`,
      key,
    ),
    db.execute(
      `SELECT to_value, note, created_at FROM order_events
        WHERE business_id = ? AND order_id = ? AND kind = 'status' ORDER BY id DESC`,
      key,
    ),
    row.delivery_label
      ? db.execute(
          `SELECT eta FROM storefront_delivery_options
            WHERE business_id = ? AND label = ? ORDER BY position LIMIT 1`,
          [row.business_id, row.delivery_label],
        )
      : Promise.resolve([[]]),
  ]);
  const [payment] = payments;
  const [deliveryOpt] = deliveryOpts;
  return {
    number: row.order_number,
    customerName: row.shipping_name ?? '',
    placedAt: row.created_at,
    confirmedAt: events.find((e) => e.to_value === 'confirmed')?.created_at ?? new Date(),
    cancelNote: events.find((e) => e.to_value === 'cancelled')?.note ?? null,
    paymentStatus: row.payment_status,
    demo: Boolean(row.is_demo),
    currency: row.currency,
    subtotal: row.subtotal,
    discount: row.discount,
    deliveryFee: row.delivery_fee,
    total: row.total,
    refund: null,
    courier: row.courier_name,
    tracking: row.tracking_code,
    deliveryLabel: row.delivery_label,
    eta: deliveryOpt?.eta ?? null,
    shipTo: [row.shipping_name, row.shipping_area, row.shipping_city].filter(Boolean).join(', '),
    storeNote: null,
    payment: payment
      ? {
          id: String(payment.id),
          name: payment.provider_name,
          transactionId: payment.transaction_id ?? null,
          status: payment.status,
          amount: payment.amount,
          canResubmit: Boolean(payment.can_resubmit) && row.status === 'pending',
          reason: payment.rejection_reason,
        }
      : null,
    items: items.map((item) => ({
      name: item.product_name,
      detail: Object.entries(parse(item.variant_options) ?? {})
        .map(([name, value]) => `${name}: ${value}`)
        .join(', '),
      quantity: Number(item.quantity),
      unitPrice: item.unit_price,
      lineTotal: item.line_total,
      image: item.storage_key ? `${config.appOrigin}${publicMediaUrl(item.storage_key)}` : null,
    })),
  };
}

/** A private order link for someone without an account. Only its hash is stored. */
export async function newOrderLink(db, config, store, orderId) {
  const token = randomToken();
  await db.execute(
    `INSERT INTO order_links (business_id, order_id, token_hash, expires_at)
     VALUES (?, ?, ?, CURRENT_TIMESTAMP(3) + INTERVAL ? DAY)`,
    [store.id, orderId, hashToken(token), String(config.commerce.trackingTtlDays)],
  );
  return `${config.appOrigin}/store/${store.slug}/orders/track#${token}`;
}
