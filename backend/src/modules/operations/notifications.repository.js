import { priorityOf } from '../email/emailEvents.js';

/**
 * The queue of every email (order_notifications; it began with order emails). A row is written in
 * the same transaction as the event it reports, and (order_id, event_key) or dedupe_key is unique,
 * so repeating an event never queues it twice. Rows hold no address, text or token: those are made
 * when the email is sent.
 */

export const MAX_ATTEMPTS = 5;
/** How long a sender may hold a row; after a crash the row becomes due again. */
export const LEASE_SECONDS = 120;

/**
 * Queues one email to the buyer. Orders placed in the store get them: signed-in shoppers at their
 * account's address, guests at the address they typed. Manual and imported orders get none.
 */
export async function enqueue(conn, businessId, orderId, eventKey) {
  await conn.execute(
    `INSERT INTO order_notifications (business_id, order_id, event_key, priority)
     SELECT o.business_id, o.id, ?, ? FROM orders o
      WHERE o.business_id = ? AND o.id = ? AND o.emails_off = FALSE
        AND (o.customer_account_id IS NOT NULL
             OR (o.source = 'storefront' AND o.shipping_email IS NOT NULL))
     ON DUPLICATE KEY UPDATE order_notifications.id = order_notifications.id`,
    [eventKey, priorityOf(eventKey), businessId, orderId],
  );
}

/** Queues one email to the store's own people about an order. */
export const enqueueOwner = (conn, businessId, orderId, eventKey) =>
  enqueueEmail(conn, { businessId, orderId, eventKey });

/**
 * Queues any other email. Returns its id, or null when the same one was queued before.
 * @param {{ businessId?: string | null, orderId?: string | null, subjectId?: string | null,
 *   eventKey: string, payload?: object | null, dedupeKey?: string | null,
 *   delaySeconds?: number }} email
 */
export async function enqueueEmail(
  conn,
  {
    businessId = null,
    orderId = null,
    subjectId = null,
    eventKey,
    payload = null,
    dedupeKey = null,
    delaySeconds = 0,
  },
) {
  try {
    const [result] = await conn.execute(
      `INSERT INTO order_notifications
         (business_id, order_id, subject_id, event_key, payload, dedupe_key, priority, due_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3) + INTERVAL ? SECOND)`,
      [
        businessId,
        orderId,
        subjectId,
        eventKey,
        payload && JSON.stringify(payload),
        dedupeKey,
        priorityOf(eventKey),
        String(delaySeconds),
      ],
    );
    return String(result.insertId);
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') return null;
    throw error;
  }
}

/**
 * Takes the next due row for this sender (or one given row), or null. Parallel senders never get
 * the same row.
 */
export async function claimDue(conn, id = null) {
  const [rows] = await conn.execute(
    `SELECT id, business_id, order_id, subject_id, event_key, payload, attempts, created_at,
            TIMESTAMPDIFF(MINUTE, COALESCE(requeued_at, created_at), CURRENT_TIMESTAMP(3)) AS age
       FROM order_notifications
      WHERE state IN ('queued', 'sending') AND due_at <= CURRENT_TIMESTAMP(3)
        ${id ? 'AND id = ?' : ''}
      ORDER BY priority, due_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`,
    id ? [id] : [],
  );
  const row = rows[0];
  if (!row) return null;
  await conn.execute(
    `UPDATE order_notifications SET state = 'sending', attempts = attempts + 1,
            due_at = CURRENT_TIMESTAMP(3) + INTERVAL ${LEASE_SECONDS} SECOND WHERE id = ?`,
    [row.id],
  );
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
  return { ...row, payload, attempts: Number(row.attempts) + 1, ageHours: Number(row.age) / 60 };
}

export async function finish(db, id, state, outcome = null, providerMessageId = null) {
  await db.execute(
    `UPDATE order_notifications SET state = ?, outcome = ?, provider_message_id = ?,
            payload = NULL, finished_at = CURRENT_TIMESTAMP(3)
      WHERE id = ? AND state = 'sending'`,
    [state, outcome, providerMessageId, id],
  );
}

export async function retryLater(db, id, delaySeconds, outcome) {
  await db.execute(
    `UPDATE order_notifications SET state = 'queued', outcome = ?,
            due_at = CURRENT_TIMESTAMP(3) + INTERVAL ? SECOND
      WHERE id = ? AND state = 'sending'`,
    [outcome, String(delaySeconds), id],
  );
}

/** Lets an owner try a failed email again. Account and security emails are not theirs to resend. */
export async function requeue(db, businessId, id) {
  const [result] = await db.execute(
    `UPDATE order_notifications SET state = 'queued', attempts = 0, outcome = NULL,
            finished_at = NULL, due_at = CURRENT_TIMESTAMP(3), requeued_at = CURRENT_TIMESTAMP(3)
      WHERE id = ? AND business_id = ? AND state = 'failed' AND event_key NOT LIKE 'account:%'`,
    [id, businessId],
  );
  return result.affectedRows === 1;
}

/** How many emails already went to an address typed at checkout in the last day. */
export async function sentToGuest(db, businessId, email) {
  const [[row]] = await db.execute(
    `SELECT COUNT(*) AS total FROM orders o
       JOIN order_notifications n ON n.business_id = o.business_id AND n.order_id = o.id
      WHERE o.business_id = ? AND o.shipping_email = ? AND n.state = 'sent'
        AND n.event_key NOT LIKE 'owner:%'
        AND n.created_at > CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY`,
    [businessId, email],
  );
  return Number(row.total);
}
