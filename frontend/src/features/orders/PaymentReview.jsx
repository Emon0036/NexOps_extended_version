import { useState } from 'react';
import { formatDate } from '../../shared/lib/format.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Field, Textarea } from '../../shared/ui/form.jsx';
import { VerificationBadge } from '../../shared/ui/statusBadges.jsx';
import { WalletMark } from '../../shared/ui/WalletMark.jsx';

function Facts({ payment, money }) {
  const rows = [
    ['Amount to find', money(payment.amount)],
    ['Sent from', payment.senderNumber ?? 'Removed'],
    ['Transaction ID', payment.transactionId],
    ['Your account', payment.receiverNumber],
    ['Submitted', formatDate(payment.submittedAt, true)],
    ...(payment.reviewedAt
      ? [
          [
            payment.status === 'rejected' ? 'Rejected' : 'Verified',
            `${formatDate(payment.reviewedAt, true)}${payment.reviewedBy ? ` by ${payment.reviewedBy}` : ''}`,
          ],
        ]
      : []),
    ...(payment.reason ? [['Reason', payment.reason]] : []),
  ];
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted">{label}</dt>
          <dd className="font-medium break-words tabular-nums select-all">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The owner's check of a wallet payment. The customer's transaction ID is only what they typed,
 * so the panel always sends the owner to their own account first.
 */
export function PaymentReview({ order, money, canVerify, busy, onReview }) {
  const [step, setStep] = useState(null);
  const [reason, setReason] = useState('');
  const [payment, ...earlier] = order.payments ?? [];
  if (!payment) return null;
  const waiting = payment.status === 'under_review';
  const decide = (body) => onReview(payment.id, body);

  return (
    <section
      aria-labelledby="payment-check"
      className={`grid gap-4 rounded-ui border p-4 ${waiting ? 'border-warning' : 'border-line'}`}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <WalletMark code={payment.provider} name={payment.providerName} className="size-7" />
        <h3 id="payment-check" className="font-bold">
          {payment.providerName} payment
        </h3>
        <VerificationBadge status={payment.status} />
        {payment.demo && <Badge tone="info">Demo payment</Badge>}
      </div>
      {payment.demo && (
        <p className="text-muted">
          A practice payment. No money was sent, and this order is left out of revenue.
        </p>
      )}
      <Facts payment={payment} money={money} />
      {waiting && !canVerify && (
        <p className="text-muted">An owner needs to check this payment before the order goes on.</p>
      )}
      {waiting && canVerify && !step && (
        <>
          {!payment.demo && (
            <p className="text-muted">
              Open your {payment.providerName} account and find this exact amount and transaction
              ID. What the customer typed is not proof that the money arrived.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              loading={busy === 'verified'}
              disabled={busy !== null}
              onClick={() => decide({ decision: 'verified' })}
            >
              Verify payment &amp; confirm order
            </Button>
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() => setStep('resubmit')}
            >
              Ask for new details
            </Button>
            <Button variant="ghost" disabled={busy !== null} onClick={() => setStep('reject')}>
              Reject payment
            </Button>
          </div>
        </>
      )}
      {waiting && step && (
        <form
          className="grid gap-3 rounded-ui bg-surface-2 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            decide({
              decision: 'rejected',
              reason: reason.trim(),
              allowResubmit: step === 'resubmit',
            });
          }}
        >
          <p className="text-muted">
            {step === 'resubmit'
              ? 'The customer sees your message and can send new payment details from their order page.'
              : 'The customer sees your message and cannot send new details. The order stays open until you cancel it.'}
          </p>
          <Field label="Message to the customer">
            {(ids) => (
              <Textarea
                {...ids}
                required
                maxLength={300}
                placeholder="For example: No payment with this transaction ID arrived."
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="ghost" onClick={() => setStep(null)}>
              Not now
            </Button>
            <Button
              type="submit"
              variant={step === 'resubmit' ? 'primary' : 'danger'}
              loading={busy === 'rejected'}
              disabled={busy !== null || reason.trim().length < 3}
            >
              {step === 'resubmit' ? 'Ask for new details' : 'Reject payment'}
            </Button>
          </div>
        </form>
      )}
      {earlier.length > 0 && (
        <details>
          <summary className="w-fit cursor-pointer font-medium text-primary">
            Earlier payment details ({earlier.length})
          </summary>
          <ul className="mt-3 grid gap-4">
            {earlier.map((old) => (
              <li key={old.id} className="border-t border-line pt-3">
                <p className="mb-2 flex items-center gap-2 font-medium">
                  {old.providerName} <VerificationBadge status={old.status} />
                </p>
                <Facts payment={old} money={money} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
