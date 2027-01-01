import { hasCapability } from '../../shared/security/permissions.js';

/** How often payment details may be sent for one order, counting the first time. */
export const MAX_ATTEMPTS = 5;

const mask = (value) =>
  value ? `${'•'.repeat(Math.max(value.length - 3, 0))}${value.slice(-3)}` : null;

/** Attempts for the order page. Without payments.read, numbers and IDs are masked. */
export function staffPayments(rows, role) {
  const full = hasCapability(role, 'payments.read');
  return rows.map((p) => ({
    id: String(p.id),
    provider: p.provider,
    providerName: p.provider_name,
    demo: Boolean(p.is_demo),
    receiverNumber: full ? p.receiver_number : mask(p.receiver_number),
    senderNumber: full ? p.sender_number : mask(p.sender_number),
    transactionId: full ? p.transaction_id : mask(p.transaction_id),
    amount: p.amount,
    currency: p.currency,
    status: p.status,
    reason: p.rejection_reason,
    canResubmit: Boolean(p.can_resubmit),
    reviewedBy: p.reviewer_name ?? null,
    reviewedAt: p.reviewed_at ? p.reviewed_at.toISOString() : null,
    submittedAt: p.submitted_at.toISOString(),
  }));
}

/** What the holder of an order link sees about the newest attempt. */
export function publicPayment(rows, order) {
  const [p] = rows;
  if (!p) return null;
  return {
    provider: p.provider,
    name: p.provider_name,
    demo: Boolean(p.is_demo),
    status: p.status,
    transactionId: mask(p.transaction_id),
    reason: p.status === 'rejected' ? p.rejection_reason : null,
    canResubmit:
      p.status === 'rejected' &&
      Boolean(p.can_resubmit) &&
      order.status === 'pending' &&
      rows.length < MAX_ATTEMPTS,
    submittedAt: p.submitted_at.toISOString(),
  };
}
