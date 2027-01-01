import { createHash } from 'node:crypto';
import { withTransaction } from '../../db/pool.js';
import { buildEmail } from '../email/emailBuilder.js';
import * as repo from './notifications.repository.js';
import { bounds } from './reportRange.js';

/**
 * Sends queued emails. Delivery is at least once: a sender that crashes after sending but before
 * recording it sends the same message again, with the same message id, so a mail provider or the
 * local outbox can drop the copy. Nothing in an order, payment or sign-up waits for this.
 */

const RETRY_SECONDS = [60, 300, 1800, 7200];
const INTERVAL_MS = 5000;
const DIGEST_MS = 60 * 60_000;
const BATCH = 20;
/** Reporting days are Bangladesh days (reportRange.js); yesterday's summary goes out from 08:00. */
const DHAKA_MS = 6 * 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;
const SUMMARY_HOUR = 8;
/** The alert about failed emails waits: sent at once, it would meet the same fault. */
const FAILURE_ALERT_SECONDS = 900;

/** Handles one claimed row. Returns true when the provider asked everyone to slow down. */
async function deliver(deps, row) {
  const { db, mailer, logger } = deps;
  if (row.attempts > repo.MAX_ATTEMPTS) {
    await repo.finish(db, row.id, 'failed', 'TOO_MANY_ATTEMPTS');
    return false;
  }
  const built = mailer.enabled ? await buildEmail(deps, row) : { skip: 'MAIL_OFF' };
  if (built.skip) {
    await repo.finish(db, row.id, 'skipped', built.skip);
    return false;
  }
  try {
    const sent = await mailer.send({
      ...built.message,
      id: `order-${row.id}`,
      date: row.created_at,
      tag: row.event_key.split(':')[0],
    });
    await repo.finish(db, row.id, 'sent', null, sent?.messageId ?? null);
    return false;
  } catch (error) {
    const code = String(error?.code ?? 'MAIL_FAILED').slice(0, 40);
    const delay = error?.retryable === false ? null : RETRY_SECONDS[row.attempts - 1];
    // The address and text stay out of the log.
    logger?.warn({ notificationId: String(row.id), code }, 'email not sent');
    if (delay) {
      await repo.retryLater(db, row.id, Math.max(delay, error?.retryAfter ?? 0), code);
      return code === 'MAIL_RATE_LIMITED' || code === 'MAIL_NO_CREDITS';
    }
    await repo.finish(db, row.id, 'failed', code);
    const [kind] = row.event_key.split(':');
    if (row.business_id && !['owner', 'account', 'test', 'notify'].includes(kind))
      await repo.enqueueEmail(db, {
        businessId: row.business_id,
        eventKey: 'owner:failures',
        dedupeKey: `failures:${row.business_id}:${new Date().toISOString().slice(0, 10)}`,
        delaySeconds: FAILURE_ALERT_SECONDS,
      });
    return false;
  }
}

/** Sends at most `limit` due emails. Returns how many rows it handled. */
export async function sendDueNotifications({ db, config, mailer, logger, limit = BATCH }) {
  const deps = { db, config, mailer, logger };
  let handled = 0;
  while (handled < limit) {
    const row = await withTransaction(db, (conn) => repo.claimDue(conn));
    if (!row) break;
    handled += 1;
    if (await deliver(deps, row)) break;
  }
  return handled;
}

/**
 * Tries one queued email right after its event, so a reset link does not wait for the worker.
 * It never throws: if this try fails, the worker repeats it.
 */
export async function dispatch(deps, id) {
  if (!id) return;
  try {
    const row = await withTransaction(deps.db, (conn) => repo.claimDue(conn, id));
    if (row) await deliver(deps, row);
  } catch (error) {
    deps.logger?.warn({ notificationId: id, code: error?.code ?? 'MAIL_FAILED' }, 'email deferred');
  }
}

/**
 * Queues at most one stock email a day for each business, and only when the list of products that
 * need stock is different from the last one it was told about.
 */
export async function queueStockDigests(db, today = new Date().toISOString().slice(0, 10)) {
  const [rows] = await db.query(
    `SELECT p.business_id, p.id, p.stock_qty <= 0 AS out_of_stock, e.stock_digest_hash
       FROM products p
       JOIN businesses b ON b.id = p.business_id AND b.status = 'active'
       LEFT JOIN store_email_settings e ON e.business_id = p.business_id
      WHERE p.status = 'active' AND p.stock_qty <= p.low_stock_at
      ORDER BY p.business_id, p.id`,
  );
  const lists = new Map();
  for (const row of rows) {
    const id = String(row.business_id);
    const entry = lists.get(id) ?? { last: row.stock_digest_hash, parts: [] };
    entry.parts.push(`${row.id}${Number(row.out_of_stock) ? 'x' : ''}`);
    lists.set(id, entry);
  }
  let queued = 0;
  for (const [businessId, { last, parts }] of lists) {
    const hash = createHash('sha256').update(parts.join()).digest();
    if (last && hash.equals(last)) continue;
    const id = await repo.enqueueEmail(db, {
      businessId,
      eventKey: 'owner:stock',
      dedupeKey: `stock:${businessId}:${today}`,
    });
    if (!id) continue;
    await db.execute(
      `INSERT INTO store_email_settings (business_id, stock_digest_hash) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE stock_digest_hash = VALUES(stock_digest_hash)`,
      [businessId, hash],
    );
    queued += 1;
  }
  return queued;
}

/**
 * Queues yesterday's summary for every business that had an order or a message, once. It may run at
 * any time of the day, so a server that slept through the morning still sends it.
 */
export async function queueDailySummaries(db, now = new Date()) {
  const local = new Date(now.getTime() + DHAKA_MS);
  if (local.getUTCHours() < SUMMARY_HOUR) return 0;
  const day = new Date(local.getTime() - DAY_MS).toISOString().slice(0, 10);
  const range = bounds({ from: day, to: day });
  const [rows] = await db.execute(
    `SELECT b.id FROM businesses b
      WHERE b.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM order_notifications n
                         WHERE n.dedupe_key = CONCAT('daily:', b.id, ':', ?))
        AND (EXISTS (SELECT 1 FROM orders o WHERE o.business_id = b.id
                        AND o.created_at >= ? AND o.created_at < ? AND o.is_demo = FALSE)
             OR EXISTS (SELECT 1 FROM contact_messages c WHERE c.business_id = b.id
                        AND c.created_at >= ? AND c.created_at < ?))`,
    [day, ...range, ...range],
  );
  let queued = 0;
  for (const { id } of rows)
    if (
      await repo.enqueueEmail(db, {
        businessId: String(id),
        eventKey: `owner:daily:${day}`,
        dedupeKey: `daily:${id}:${day}`,
      })
    )
      queued += 1;
  return queued;
}

export function startOrderNotifications({ db, config, mailer, logger, intervalMs = INTERVAL_MS }) {
  let busy = false;
  let digestAt = Date.now() + 60_000;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      if (mailer.enabled && Date.now() >= digestAt) {
        digestAt = Date.now() + DIGEST_MS;
        await queueStockDigests(db);
        await queueDailySummaries(db);
      }
      await sendDueNotifications({ db, config, mailer, logger });
    } catch (error) {
      logger.warn({ code: error?.code ?? 'NOTIFICATIONS_FAILED' }, 'emails deferred');
    } finally {
      busy = false;
    }
  }, intervalMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
