import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { hashToken } from '../../shared/security/tokens.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { enqueueEmail, requeue } from '../operations/notifications.repository.js';
import { dispatch } from '../operations/notifications.service.js';
import { loadStore } from './emailData.js';
import { CHOICES } from './emailEvents.js';
import { PREVIEWS, samplePreview } from './samples.js';

/** A store's email language, switches, alert address, and what happened to its recent emails. */

const USAGE_DAYS = 30;
const iso = (value) => (value ? new Date(value).toISOString() : null);

const EVENT_LABEL = {
  placed: 'Order received',
  'status:confirmed': 'Order confirmed',
  'status:processing': 'Order packed',
  'status:shipped': 'Order shipped',
  'status:delivered': 'Order delivered',
  'status:cancelled': 'Order cancelled',
  'status:returned': 'Return received',
  'contact:owner': 'Alert: new message',
  'contact:ack': 'Message received',
  'contact:reply': 'Reply to a message',
  'owner:order': 'Alert: new order',
  'owner:stock': 'Alert: stock',
  'owner:failures': 'Alert: failed emails',
  'team:invite': 'Team invitation',
  'notify:verify': 'Confirm alert address',
  test: 'Test email',
};
const KIND_LABEL = {
  payment: 'Payment rejected',
  refund: 'Refund recorded',
  request: 'Answer to a request',
  owner: 'Alert: payment to check',
};
const label = (key) => EVENT_LABEL[key] ?? KIND_LABEL[key.split(':')[0]] ?? 'Email';

export async function getSettings({ db, config, mailer }, m, userId) {
  const [store, [[row]], [[me]], [[usage]], [failed]] = await Promise.all([
    loadStore(db, config, m.businessId),
    db.execute('SELECT * FROM store_email_settings WHERE business_id = ?', [m.businessId]),
    db.execute('SELECT email, email_verified_at FROM users WHERE id = ?', [userId]),
    db.execute(
      `SELECT COUNT(IF(state = 'sent', 1, NULL)) AS sent,
              COUNT(IF(state = 'failed', 1, NULL)) AS failed,
              COUNT(IF(state IN ('queued', 'sending'), 1, NULL)) AS waiting,
              MAX(IF(state = 'sent', finished_at, NULL)) AS last_sent
         FROM order_notifications
        WHERE business_id = ? AND created_at > CURRENT_TIMESTAMP(3) - INTERVAL ${USAGE_DAYS} DAY`,
      [m.businessId],
    ),
    db.execute(
      `SELECT n.id, n.event_key, n.outcome, n.finished_at, o.order_number
         FROM order_notifications n
         LEFT JOIN orders o ON o.business_id = n.business_id AND o.id = n.order_id
        WHERE n.business_id = ? AND n.state = 'failed' AND n.event_key NOT LIKE 'account:%'
        ORDER BY n.id DESC LIMIT 20`,
      [m.businessId],
    ),
  ]);
  const reauthRequired =
    mailer.transport === 'gmail' &&
    (Boolean(mailer.status?.()?.reauthRequired) ||
      failed.some((f) => f.outcome === 'GMAIL_REAUTH_REQUIRED'));
  const providerName = { gmail: 'Gmail', resend: 'Resend' }[mailer.transport] ?? null;
  const deliveryStatus = reauthRequired
    ? 'reauth'
    : ({ gmail: 'live', resend: 'live', outbox: 'local', memory: 'local' }[mailer.transport] ??
      'off');

  return {
    // Which service is used and whether it is on; never its key, client secret or refresh token.
    delivery: {
      status: deliveryStatus,
      provider: providerName,
      ...(providerName ? { sender: config.mail.from } : {}),
    },
    language: store.brand.lang,
    footerNote: store.brand.footerNote,
    supportEmail: store.brand.email,
    choices: store.choices,
    notify: { email: row?.notify_email ?? null, confirmed: Boolean(row?.notify_verified_at) },
    me: { email: me.email, confirmed: Boolean(me.email_verified_at) },
    usage: {
      days: USAGE_DAYS,
      sent: Number(usage.sent),
      failed: Number(usage.failed),
      waiting: Number(usage.waiting),
      lastSentAt: iso(usage.last_sent),
    },
    failed: failed.map((f) => ({
      id: String(f.id),
      label: label(f.event_key),
      orderNumber: f.order_number,
      reason: f.outcome,
      at: iso(f.finished_at),
    })),
    previews: Object.entries(PREVIEWS).map(([code, name]) => ({ code, name })),
  };
}

const audit = (conn, m, actor, action, metadata) =>
  insertAuditLog(conn, {
    action,
    resourceType: 'email_settings',
    resourceId: m.businessId,
    businessId: m.businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
    metadata,
  });

export async function saveSettings(deps, m, actor, { language, footerNote, choices }) {
  const changed = Object.fromEntries(
    Object.entries(choices).filter(([key, on]) => CHOICES[key] !== on),
  );
  await withTransaction(deps.db, async (conn) => {
    await conn.execute(
      `INSERT INTO store_email_settings (business_id, language, footer_note, choices, updated_by_user_id)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE language = VALUES(language), footer_note = VALUES(footer_note),
         choices = VALUES(choices), updated_by_user_id = VALUES(updated_by_user_id)`,
      [m.businessId, language, footerNote, JSON.stringify(changed), actor.userId],
    );
    await audit(conn, m, actor, 'email_settings.updated', {
      language,
      off: Object.keys(choices)
        .filter((key) => !choices[key])
        .join(','),
    });
  });
  return getSettings(deps, m, actor.userId);
}

/** A new alert address gets one email, asking to confirm it. Until then it gets nothing else. */
export async function setNotifyAddress(deps, m, actor, email) {
  const id = await withTransaction(deps.db, async (conn) => {
    await conn.execute(
      `INSERT INTO store_email_settings (business_id, notify_email, updated_by_user_id)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE notify_email = VALUES(notify_email), notify_verified_at = NULL,
         notify_token_hash = NULL, notify_token_expires_at = NULL,
         updated_by_user_id = VALUES(updated_by_user_id)`,
      [m.businessId, email, actor.userId],
    );
    await audit(conn, m, actor, 'email_settings.address_changed', { removed: email === null });
    return email && enqueueEmail(conn, { businessId: m.businessId, eventKey: 'notify:verify' });
  });
  if (id) await dispatch(deps, id);
  return getSettings(deps, m, actor.userId);
}

/** From the link in that email. The link works once. */
export async function confirmNotifyAddress({ db }, token) {
  const [result] = await db.execute(
    `UPDATE store_email_settings
        SET notify_verified_at = CURRENT_TIMESTAMP(3), notify_token_hash = NULL,
            notify_token_expires_at = NULL
      WHERE notify_token_hash = ? AND notify_token_expires_at > CURRENT_TIMESTAMP(3)`,
    [hashToken(token)],
  );
  if (!result.affectedRows)
    throw new AppError(
      400,
      'INVALID_TOKEN',
      'This link is invalid or has expired. Ask the store owner to send a new one.',
    );
  return { confirmed: true };
}

export async function preview({ db, config }, m, { template, language }) {
  const store = await loadStore(db, config, m.businessId);
  const brand = { ...store.brand, lang: language ?? store.brand.lang };
  const { subject, html } = samplePreview(template, brand);
  return { subject, html };
}

/** Sends a test to the person who asked, and nobody else. */
export async function sendTest(deps, m, actor) {
  if (!deps.mailer.enabled)
    throw new AppError(503, 'MAIL_UNAVAILABLE', 'Email is turned off on this server.');
  const id = await enqueueEmail(deps.db, {
    businessId: m.businessId,
    subjectId: actor.userId,
    eventKey: 'test',
  });
  await dispatch(deps, id);
  const [[row]] = await deps.db.execute(
    'SELECT state, outcome FROM order_notifications WHERE id = ?',
    [id],
  );
  return { sent: row.state === 'sent', reason: row.outcome };
}

export async function retryEmail(deps, m, actor, id) {
  if (!(await requeue(deps.db, m.businessId, id)))
    throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
  await dispatch(deps, id);
  return getSettings(deps, m, actor.userId);
}
