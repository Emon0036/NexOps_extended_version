import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { enqueue, enqueueOwner } from '../operations/notifications.repository.js';
import * as orders from '../operations/operations.repository.js';
import { applyStatus, getOrder } from '../operations/operations.service.js';
import * as repo from './payments.repository.js';
import { paymentProblems } from './providers.js';
import { publicMethod } from './paymentSettings.service.js';
import { MAX_ATTEMPTS } from './paymentViews.js';

/**
 * Manual wallet payments. A transaction ID typed by a customer is a claim, not proof: only an
 * owner who has checked their own wallet can turn it into money received.
 *
 *   under_review → verified (the order is paid and confirmed in the same step) | rejected
 *   rejected     → a new attempt, when the owner allows it
 *   verified     → refunded (recorded with the order's refund)
 *
 * Nothing here touches stock: it is taken when the order is placed and given back when it is
 * cancelled. Locks: the order first, then the payment.
 */

const notFound = () => new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
const conflict = (code, message, details) => new AppError(409, code, message, details);

export const methodUnavailable = () =>
  conflict(
    'PAYMENT_METHOD_UNAVAILABLE',
    'This payment method is not available any more. Choose another one.',
  );
const duplicateTransaction = () =>
  conflict(
    'DUPLICATE_TRANSACTION',
    'This transaction ID was already used for an order. Check the ID, or contact the store.',
    {
      issues: [
        {
          location: 'body',
          path: 'payment.transactionId',
          message: 'This transaction ID was already used.',
        },
      ],
    },
  );

/** Checks a shopper's payment details against the method as the store has it now. */
export async function usableMethod(conn, businessId, currency, payment) {
  const method =
    currency === 'BDT' ? await repo.lockMethod(conn, businessId, payment.method) : null;
  if (!method?.enabled) throw methodUnavailable();
  const problems = paymentProblems({ code: method.code, demo: Boolean(method.demo) }, payment);
  const issues = Object.entries(problems).map(([field, message]) => ({
    location: 'body',
    path: `payment.${field}`,
    message,
  }));
  if (issues.length)
    throw new AppError(400, 'VALIDATION_FAILED', 'Some fields are invalid.', { issues });
  return method;
}

/** Records one attempt and tells the owner. Runs inside the caller's transaction. */
export async function submitPayment(
  conn,
  { businessId, orderId, method, payment, amount, currency },
) {
  let id;
  try {
    id = await repo.insertPayment(conn, {
      businessId,
      orderId,
      provider: method.code,
      providerName: method.name,
      demo: Boolean(method.demo),
      receiverNumber: publicMethod(method).accountNumber,
      senderNumber: payment.senderNumber,
      transactionId: payment.transactionId,
      amount,
      currency,
    });
  } catch (error) {
    if (
      error?.code === 'ER_DUP_ENTRY' &&
      String(error.message).includes('uq_order_payments_transaction')
    )
      throw duplicateTransaction();
    throw error;
  }
  await orders.insertOrderEvent(conn, {
    businessId,
    orderId,
    kind: 'payment',
    to: 'under_review',
    note: `${method.name}${method.demo ? ' (demo)' : ''}`,
  });
  await enqueueOwner(conn, businessId, orderId, `owner:payment:${id}`);
  return id;
}

/**
 * The customer sends payment details again after a rejection. Sending the same details twice
 * records one attempt. No order, item or stock row is created.
 * @param {(conn: any) => Promise<object | null>} lockOwnOrder Finds and locks the caller's order.
 */
export async function resubmitPayment(db, { payment, requestId, lockOwnOrder }) {
  return withTransaction(db, async (conn) => {
    const order = await lockOwnOrder(conn);
    if (!order) throw notFound();
    const businessId = String(order.business_id);
    const orderId = String(order.id);
    const latest = await repo.lockLatest(conn, businessId, orderId);
    if (!latest) throw conflict('PAYMENT_NOT_NEEDED', 'This order is not paid by mobile wallet.');
    if (
      latest.status === 'under_review' &&
      latest.provider === payment.method &&
      latest.transaction_id === payment.transactionId
    )
      return { businessId, orderId, created: false };
    if (latest.status !== 'rejected')
      throw conflict(
        'PAYMENT_NOT_NEEDED',
        latest.status === 'under_review'
          ? 'The store is already checking your payment.'
          : 'This order is already paid.',
      );
    if (order.status !== 'pending' || !latest.can_resubmit)
      throw conflict(
        'PAYMENT_RESUBMIT_CLOSED',
        'New payment details cannot be sent for this order. Contact the store.',
      );
    if ((await repo.countPayments(conn, businessId, orderId)) >= MAX_ATTEMPTS)
      throw conflict('PAYMENT_ATTEMPTS_USED', 'Contact the store about this payment.');
    const method = await usableMethod(conn, businessId, order.currency, payment);
    // Otherwise a demo method switched live later could turn a demo order into counted revenue.
    if (Boolean(method.demo) !== Boolean(order.is_demo)) throw methodUnavailable();
    await submitPayment(conn, {
      businessId,
      orderId,
      method,
      payment,
      amount: order.total,
      currency: order.currency,
    });
    await orders.setPaymentMethod(conn, businessId, orderId, method.code);
    await insertAuditLog(conn, {
      action: 'order.payment_resubmitted',
      resourceType: 'order',
      resourceId: orderId,
      businessId,
      actorUserId: null,
      requestId,
      metadata: { provider: method.code, demo: Boolean(method.demo) },
    });
    return { businessId, orderId, created: true };
  });
}

/**
 * The owner's decision on one attempt. Two people answering at once queue on the order lock; the
 * second sees the first answer. Repeating the same answer changes nothing.
 */
export async function reviewPayment(
  db,
  m,
  actor,
  orderId,
  paymentId,
  { decision, reason, allowResubmit },
) {
  await withTransaction(db, async (conn) => {
    const order = await orders.lockOrder(conn, m.businessId, orderId);
    if (!order) throw notFound();
    const payment = await repo.lockLatest(conn, m.businessId, orderId);
    if (!payment) throw notFound();
    if (String(payment.id) !== paymentId) {
      const known = (await repo.listPayments(conn, m.businessId, orderId)).some(
        (p) => String(p.id) === paymentId,
      );
      if (!known) throw notFound();
      throw conflict('PAYMENT_REPLACED', 'The customer sent newer payment details. Check those.');
    }
    if (payment.status === decision) return;
    if (payment.status !== 'under_review')
      throw conflict('PAYMENT_ALREADY_REVIEWED', `This payment is already ${payment.status}.`);

    await repo.setReviewed(conn, paymentId, {
      status: decision,
      userId: actor.userId,
      reason: decision === 'rejected' ? reason : null,
      canResubmit: decision === 'rejected' && allowResubmit,
    });
    const event = { businessId: m.businessId, orderId, kind: 'payment', actorUserId: actor.userId };
    const verified = decision === 'verified';
    await orders.insertOrderEvent(conn, {
      ...event,
      from: 'under_review',
      to: verified ? 'paid' : 'rejected',
      note: verified
        ? `${payment.provider_name}${payment.is_demo ? ' (demo)' : ''} payment checked by hand`
        : reason,
    });
    await insertAuditLog(conn, {
      action: verified ? 'order.payment_verified' : 'order.payment_rejected',
      resourceType: 'order',
      resourceId: orderId,
      businessId: m.businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      // No sender number, transaction ID or free text: the audit log stays free of personal data.
      metadata: {
        paymentId,
        provider: payment.provider,
        amount: payment.amount,
        demo: Boolean(payment.is_demo),
        ...(verified ? {} : { allowResubmit }),
      },
    });
    if (!verified) {
      await enqueue(conn, m.businessId, orderId, `payment:${paymentId}:rejected`);
      return;
    }
    await orders.recordPayment(conn, m.businessId, orderId, 'paid');
    if (order.status === 'pending') await applyStatus(conn, m, actor, orderId, 'confirmed');
  });
  return getOrder(db, m, orderId);
}
