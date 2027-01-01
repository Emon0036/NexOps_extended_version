import { renderInvoicePdf } from '../../shared/pdf.js';
import { hashToken, randomToken } from '../../shared/security/tokens.js';
import { sentToGuest } from '../operations/notifications.repository.js';
import { bounds, eligibleOrder, paidOrder, receivedAmount } from '../operations/reportRange.js';
import * as accounts from '../storeAccounts/accounts.repository.js';
import { TOKEN_TTL_MS } from '../storeAccounts/tokenTtl.js';
import { loadOrder, loadStore, newOrderLink, orderFacts, ownerAddress } from './emailData.js';
import { choiceFor, staleHours } from './emailEvents.js';
import * as staff from './staffTokens.js';
import * as t from './templates.js';

/**
 * Turns one queue row into a message, or says why nothing should be sent. Links with a token are
 * made here, at the last moment, so no usable token ever waits in the database.
 *
 * @typedef {{ skip: string } | { message: import('../../shared/mail/mailer.js').MailMessage }} Built
 */

const GUEST_EMAILS_PER_DAY = 20;
const skip = (reason) => ({ skip: reason });
const fromStore = (store, to, content) => ({
  message: {
    to,
    fromName: store.senderName,
    ...(store.brand.email ? { replyTo: store.brand.email } : {}),
    ...content,
  },
});
const dashboard = (config, store, path) => `${config.appOrigin}/app/${store.id}/${path}`;

/** Who an order email goes to, and the link that opens the order for that person. */
async function orderRecipient(db, config, store, order, eventKey) {
  // The buyer deleted their account after this was queued.
  if (order.emails_off) return skip('ACCOUNT_CLOSED');
  if (order.customer_account_id && order.account_status !== 'active') return skip('ACCOUNT_CLOSED');
  const security = eventKey.startsWith('payment:');
  const wanted = eventKey.startsWith('request:')
    ? order.notify_request_updates
    : order.notify_order_updates;
  if (order.customer_account_id && !wanted && !security) return skip('TURNED_OFF');
  if (order.customer_account_id && order.email_verified_at)
    return {
      to: order.account_email,
      manage: `${config.appOrigin}/store/${store.slug}/account/profile`,
      link: async () =>
        `${config.appOrigin}/store/${store.slug}/account/orders/${order.order_number}`,
    };
  // A guest, or an account whose own address is not confirmed: the address typed for this order.
  const typed = order.source === 'storefront' ? order.shipping_email : null;
  if (!typed) return skip(order.customer_account_id ? 'EMAIL_NOT_CONFIRMED' : 'NO_ADDRESS');
  // The typed address may belong to someone else, so one address cannot be flooded.
  if ((await sentToGuest(db, store.id, typed)) >= GUEST_EMAILS_PER_DAY)
    return skip('ADDRESS_LIMIT');
  return { to: typed, manage: null, link: () => newOrderLink(db, config, store, order.id) };
}

async function decisionNote(db, requestId, orderId) {
  const [rows] = await db.execute(
    'SELECT decision_note FROM order_requests WHERE id = ? AND order_id = ?',
    [requestId, orderId],
  );
  return rows[0]?.decision_note ?? null;
}

async function buildOrder({ db, config }, row, store) {
  const order = await loadOrder(db, store.id, row.order_id);
  if (!order || !store.slug) return skip('NO_ORDER');
  const key = row.event_key;
  const [kind, value] = key.split(':');
  const template = t.orderTemplate(key, { pickup: order.delivery_kind === 'pickup' });
  if (!template) return skip('UNKNOWN_EVENT');
  const recipient = await orderRecipient(db, config, store, order, key);
  if (recipient.skip) return recipient;
  const facts = await orderFacts(db, config, order);
  if (kind === 'payment') {
    // The customer already sent new details, or the payment was settled another way.
    if (facts.payment?.id !== value || facts.payment.status !== 'rejected')
      return skip('SUPERSEDED');
    facts.storeNote = facts.payment.reason;
  }
  if (kind === 'refund') facts.refund = value;
  if (kind === 'request') facts.storeNote = await decisionNote(db, value, order.id);
  if (key === 'status:cancelled') facts.storeNote = facts.cancelNote;
  facts.link = await recipient.link();
  const built = fromStore(
    store,
    recipient.to,
    t.orderEmail(template, { ...store.brand, manage: recipient.manage }, facts),
  );
  if (template === 'confirmed') {
    const paid = order.payment_status === 'paid' ? String(order.total) : '0.00';
    const balance = order.payment_status === 'paid' ? '0.00' : String(order.total);
    const pdfBuffer = renderInvoicePdf(
      {
        invoiceNumber: order.invoice_number || `INV-${order.order_number}`,
        orderNumber: order.order_number,
        issuedAt: new Date(order.created_at).toISOString().slice(0, 10),
        businessName: store.brand.name,
        businessContact: [store.brand.phone, store.brand.email].filter(Boolean).join(' | ') || null,
        customerName: facts.customerName || 'Customer',
        customerPhone: null,
        shippingAddress: facts.shipTo || null,
        status: order.status,
        paymentMethod: facts.payment?.name || order.payment_method || 'COD',
        paymentStatus: order.payment_status,
        currency: order.currency,
        subtotal: order.subtotal,
        discount: order.discount,
        deliveryFee: order.delivery_fee,
        taxAmount: order.tax_amount ?? '0.00',
        total: order.total,
        amountPaid: paid,
        outstandingBalance: balance,
        items: facts.items.map((it) => ({
          productName: it.name,
          variantLabel: it.detail || null,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          lineTotal: it.lineTotal,
        })),
      },
      'a4',
    );
    built.message.attachments = [
      {
        filename: `Invoice-${order.order_number}.pdf`,
        contentType: 'application/pdf',
        content: pdfBuffer,
      },
    ];
  }
  return built;
}

/** One day of the store in numbers, by the same rules as the dashboard's reports. */
async function dayFacts(db, config, store, date) {
  const range = [store.id, ...bounds({ from: date, to: date })];
  const [[[orders]], [[messages]], [best], [[now]]] = await Promise.all([
    db.execute(
      `SELECT COUNT(*) AS orders, MAX(o.currency) AS currency,
              COALESCE(SUM(IF(${eligibleOrder}, o.total, 0)), 0) AS sales,
              COALESCE(SUM(IF(${paidOrder}, ${receivedAmount}, 0)), 0) AS paid,
              COUNT(IF(o.status IN ('cancelled', 'returned'), 1, NULL)) AS lost
         FROM orders o
        WHERE o.business_id = ? AND o.created_at >= ? AND o.created_at < ? AND o.is_demo = FALSE`,
      range,
    ),
    db.execute(
      `SELECT COUNT(*) AS total FROM contact_messages
        WHERE business_id = ? AND created_at >= ? AND created_at < ?`,
      range,
    ),
    db.execute(
      `SELECT i.product_name AS name, SUM(i.quantity) AS quantity
         FROM orders o JOIN order_items i ON i.business_id = o.business_id AND i.order_id = o.id
        WHERE o.business_id = ? AND o.created_at >= ? AND o.created_at < ? AND ${eligibleOrder}
        GROUP BY i.product_name ORDER BY quantity DESC, name LIMIT 3`,
      range,
    ),
    db.execute(
      `SELECT (SELECT COUNT(*) FROM orders
                WHERE business_id = ? AND status = 'pending') AS to_confirm,
              (SELECT COUNT(*) FROM order_payments
                WHERE business_id = ? AND status = 'under_review') AS to_check,
              (SELECT COUNT(*) FROM products WHERE business_id = ? AND status = 'active'
                  AND stock_qty <= low_stock_at) AS low_stock`,
      [store.id, store.id, store.id],
    ),
  ]);
  return {
    date: range[1],
    currency: orders.currency ?? 'BDT',
    orders: Number(orders.orders),
    sales: orders.sales,
    paid: orders.paid,
    lost: Number(orders.lost),
    messages: Number(messages.total),
    best: best.map((p) => ({ name: p.name, quantity: Number(p.quantity) })),
    toConfirm: Number(now.to_confirm),
    toCheck: Number(now.to_check),
    lowStock: Number(now.low_stock),
    link: `${config.appOrigin}/app/${store.id}`,
  };
}

async function buildOwner({ db, config }, row, store) {
  const to = await ownerAddress(db, store);
  if (!to) return skip('OWNER_NOT_CONFIRMED');
  const send = (content) => ({ message: { to, fromName: store.senderName, ...content } });
  const [, value, id] = row.event_key.split(':');
  if (value === 'daily')
    return send(t.ownerDaily(store.brand, await dayFacts(db, config, store, id)));
  if (value === 'stock') {
    const [products] = await db.execute(
      `SELECT name, sku, stock_qty FROM products
        WHERE business_id = ? AND status = 'active' AND stock_qty <= low_stock_at
        ORDER BY stock_qty, name LIMIT 50`,
      [store.id],
    );
    if (!products.length) return skip('NOTHING_TO_SAY');
    const list = products.map((p) => ({ name: p.name, sku: p.sku, stock: Number(p.stock_qty) }));
    return send(
      t.ownerStock(store.brand, {
        out: list.filter((p) => p.stock <= 0),
        low: list.filter((p) => p.stock > 0),
        link: dashboard(config, store, 'inventory'),
      }),
    );
  }
  if (value === 'failures') {
    const [[{ total }]] = await db.execute(
      `SELECT COUNT(*) AS total FROM order_notifications
        WHERE business_id = ? AND state = 'failed' AND event_key NOT LIKE 'owner:%'
          AND finished_at > CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY`,
      [store.id],
    );
    if (!Number(total)) return skip('NOTHING_TO_SAY');
    return send(
      t.ownerFailures(store.brand, {
        count: Number(total),
        link: dashboard(config, store, 'storefront?tab=email'),
      }),
    );
  }
  const order = await loadOrder(db, store.id, row.order_id);
  if (!order) return skip('NO_ORDER');
  const facts = await orderFacts(db, config, order);
  facts.dashboard = dashboard(
    config,
    store,
    `orders?search=${encodeURIComponent(order.order_number)}`,
  );
  if (value === 'order') return send(t.ownerOrder(store.brand, facts));
  if (value !== 'payment') return skip('UNKNOWN_EVENT');
  // Already decided, or replaced by newer details.
  if (facts.payment?.id !== id || facts.payment.status !== 'under_review')
    return skip('SUPERSEDED');
  return send(t.ownerPayment(store.brand, facts));
}

async function accountToken(db, store, account, purpose, newEmail, retire) {
  const token = randomToken();
  if (retire && (await accounts.hasLiveToken(db, store.id, account.id, purpose)))
    await accounts.retireTokens(db, store.id, account.id, [purpose]);
  await accounts.insertToken(db, {
    businessId: store.id,
    accountId: account.id,
    purpose,
    tokenHash: hashToken(token),
    newEmail,
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS[purpose]),
  });
  return encodeURIComponent(token);
}

async function buildAccount({ db, config }, row, store) {
  const template = row.event_key.split(':')[1];
  const { to, newEmail } = row.payload ?? {};
  const say = (address, details) =>
    fromStore(store, address, t.accountEmail(template, store.brand, details));
  // The address is no longer on the account, so it was noted when the change happened.
  if (to) return say(to, { newEmail });
  const account = await accounts.findAccount(db, store.id, row.subject_id);
  if (account?.status !== 'active') return skip('ACCOUNT_CLOSED');
  if (template === 'password_changed') return say(account.email, {});
  const page = `${config.appOrigin}/store/${store.slug}/account`;
  // The first try retires older links. A retry must not: the earlier try may have been delivered.
  const first = row.attempts === 1;
  if (template === 'verify') {
    if (account.email_verified_at) return skip('ALREADY_CONFIRMED');
    const token = await accountToken(db, store, account, 'verify_email', null, first);
    return say(account.email, { link: `${page}/verify#token=${token}` });
  }
  if (template === 'reset') {
    const token = await accountToken(db, store, account, 'reset_password', null, first);
    return say(account.email, { link: `${page}/reset#token=${token}` });
  }
  if (template === 'change_email') {
    const token = await accountToken(db, store, account, 'change_email', newEmail, first);
    return say(newEmail, { link: `${page}/verify#token=${token}` });
  }
  return skip('UNKNOWN_EVENT');
}

async function buildStaff({ db, config }, row) {
  const template = row.event_key.split(':')[1];
  const [[user]] = await db.execute(
    'SELECT id, name, email, status, email_verified_at FROM users WHERE id = ?',
    [row.subject_id],
  );
  if (user?.status !== 'active') return skip('ACCOUNT_CLOSED');
  const first = row.attempts === 1;
  let link = `${config.appOrigin}/businesses`;
  if (template === 'verify') {
    if (user.email_verified_at) return skip('ALREADY_CONFIRMED');
    link = `${config.appOrigin}/verify-email#token=${await staff.issue(db, user.id, 'verify_email', first)}`;
  } else if (template === 'reset')
    link = `${config.appOrigin}/reset-password#token=${await staff.issue(db, user.id, 'reset_password', first)}`;
  else if (template === 'password_changed') link = `${config.appOrigin}/forgot-password`;
  else if (!['welcome', 'email_changed'].includes(template)) return skip('UNKNOWN_EVENT');
  const support = config.mail.supportEmail ?? null;
  // The notice of a changed email goes to the old address, noted when the change happened.
  const { to = user.email, newEmail } = row.payload ?? {};
  return {
    message: { to, ...t.staffEmail(template, { name: user.name, link, support, newEmail }) },
  };
}

async function buildInvite({ db, config }, row) {
  const [[invite]] = await db.execute(
    `SELECT i.email, i.role, b.name AS business, u.name AS inviter
       FROM business_invitations i
       JOIN businesses b ON b.id = i.business_id AND b.status = 'active'
       JOIN users u ON u.id = i.invited_by_user_id
      WHERE i.id = ? AND i.business_id = ? AND i.status = 'pending'
        AND i.expires_at > CURRENT_TIMESTAMP(3)`,
    [row.subject_id, row.business_id],
  );
  if (!invite) return skip('INVITATION_CLOSED');
  return {
    message: {
      to: invite.email,
      ...t.inviteEmail({
        ...invite,
        link: `${config.appOrigin}/businesses`,
        support: config.mail.supportEmail ?? null,
      }),
    },
  };
}

async function buildContact({ db, config }, row, store) {
  const what = row.event_key.split(':')[1];
  const reply = what === 'reply';
  const [[message]] = await db.execute(
    reply
      ? `SELECT m.*, r.body AS reply FROM contact_replies r
           JOIN contact_messages m ON m.business_id = r.business_id AND m.id = r.message_id
          WHERE r.business_id = ? AND r.id = ?`
      : 'SELECT * FROM contact_messages WHERE business_id = ? AND id = ?',
    [store.id, row.subject_id],
  );
  if (!message) return skip('MESSAGE_DELETED');
  if (reply) return fromStore(store, message.email, t.enquiryReply(store.brand, message));
  if (what === 'ack') return fromStore(store, message.email, t.enquiryAck(store.brand));
  const to = await ownerAddress(db, store);
  if (!to) return skip('OWNER_NOT_CONFIRMED');
  return {
    message: {
      to,
      fromName: store.senderName,
      // Answering the alert writes to the customer, never to an address of their choosing.
      replyTo: message.email,
      ...t.ownerEnquiry(store.brand, {
        ...message,
        orderNumber: message.order_number,
        link: dashboard(config, store, 'inbox'),
      }),
    },
  };
}

async function buildNotifyAddress({ db, config }, row, store) {
  const token = randomToken();
  const [result] = await db.execute(
    `UPDATE store_email_settings
        SET notify_token_hash = ?, notify_token_expires_at = CURRENT_TIMESTAMP(3) + INTERVAL 48 HOUR
      WHERE business_id = ? AND notify_email IS NOT NULL AND notify_verified_at IS NULL`,
    [hashToken(token), store.id],
  );
  if (!result.affectedRows) return skip('ALREADY_CONFIRMED');
  const [[{ email }]] = await db.execute(
    'SELECT notify_email AS email FROM store_email_settings WHERE business_id = ?',
    [store.id],
  );
  const link = `${config.appOrigin}/confirm-address#token=${token}`;
  return { message: { to: email, ...t.confirmNotifyAddress(store.brand, { link }) } };
}

async function buildTest({ db }, row, store) {
  const [[user]] = await db.execute("SELECT email FROM users WHERE id = ? AND status = 'active'", [
    row.subject_id,
  ]);
  if (!user) return skip('ACCOUNT_CLOSED');
  return fromStore(store, user.email, t.testEmail(store.brand));
}

/** Both links are made now: a confirmation waiting in the queue holds no usable token. */
async function buildNewsletter({ db, config }, row, store) {
  if (!store.slug) return skip('BUSINESS_CLOSED');
  const confirm = randomToken();
  const unsubscribe = randomToken();
  const [result] = await db.execute(
    `UPDATE newsletter_subscribers
        SET confirm_token_hash = ?, confirm_expires_at = CURRENT_TIMESTAMP(3) + INTERVAL 48 HOUR,
            unsubscribe_token_hash = ?
      WHERE id = ? AND business_id = ? AND status = 'pending'`,
    [
      hashToken(confirm).toString('hex'),
      hashToken(unsubscribe).toString('hex'),
      row.subject_id,
      store.id,
    ],
  );
  if (!result.affectedRows) return skip('ALREADY_CONFIRMED');
  const [[{ email }]] = await db.execute('SELECT email FROM newsletter_subscribers WHERE id = ?', [
    row.subject_id,
  ]);
  const page = `${config.appOrigin}/store/${store.slug}/newsletter`;
  return fromStore(
    store,
    email,
    t.newsletterConfirm(store.brand, {
      link: `${page}#confirm=${confirm}`,
      unsubscribe: `${page}#unsubscribe=${unsubscribe}`,
    }),
  );
}

const BUILDERS = {
  placed: buildOrder,
  status: buildOrder,
  refund: buildOrder,
  request: buildOrder,
  payment: buildOrder,
  owner: buildOwner,
  account: buildAccount,
  staff: buildStaff,
  team: buildInvite,
  contact: buildContact,
  notify: buildNotifyAddress,
  newsletter: buildNewsletter,
  test: buildTest,
};

/** @returns {Promise<Built>} */
export async function buildEmail(deps, row) {
  const key = row.event_key;
  const [kind] = key.split(':');
  const build = Object.hasOwn(BUILDERS, kind) ? BUILDERS[kind] : null;
  if (!build) return skip('UNKNOWN_EVENT');
  if (row.ageHours >= staleHours(key)) return skip('STALE');
  if (!row.business_id) return build(deps, row, null);
  const store = await loadStore(deps.db, deps.config, row.business_id);
  if (!store?.active) return skip('BUSINESS_CLOSED');
  const choice = choiceFor(key);
  // Payment alerts follow either switch: a paid order is a new order too.
  const on =
    store.choices[choice] || (choice === 'ownerPayments' && store.choices.ownerOrders) || !choice;
  if (!on) return skip('STORE_OFF');
  return build(deps, row, store);
}
