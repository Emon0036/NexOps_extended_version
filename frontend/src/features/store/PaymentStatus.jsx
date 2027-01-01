import { useRef, useState } from 'react';
import { ApiError } from '../../lib/apiClient.js';
import { describeAuthError } from '../auth/authErrors.js';
import { FormNotice } from './account/AccountFields.jsx';
import { EMPTY_WALLET, paymentMethods, walletErrors, walletServerErrors } from './paymentModel.js';
import { useStore } from './StoreContext.js';
import { MethodCards, WalletDetails } from './WalletPayment.jsx';

const STATUS = {
  under_review: [
    'Payment being checked',
    'The store compares your transaction ID with the money it received. Your order is confirmed after that.',
  ],
  verified: ['Payment verified', 'The store confirmed that it received your payment.'],
  rejected: ['Payment not accepted', 'The store could not match your payment.'],
  refunded: [
    'Payment refunded',
    'The store recorded that it gave your money back. If you did not get it, contact the store.',
  ],
};
const TONE = { verified: 'good', rejected: 'low' };

/** New payment details for an order whose earlier ones were rejected. */
function ResubmitForm({ order, onSend }) {
  const { store } = useStore();
  const methods = paymentMethods(store).filter(
    (m) => m.code !== 'COD' && Boolean(m.demo) === Boolean(order.demo),
  );
  const [code, setCode] = useState(
    () => (methods.find((m) => m.code === order.payment.provider) ?? methods[0])?.code,
  );
  const [value, setValue] = useState(EMPTY_WALLET);
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const busy = useRef(false);
  const method = methods.find((m) => m.code === code);
  if (!method) return <p className="text-sm">Contact the store to finish paying for this order.</p>;

  async function submit(event) {
    event.preventDefault();
    if (busy.current) return;
    const found = walletErrors(method, value);
    setErrors(found);
    setNotice('');
    if (Object.keys(found).length) return;
    busy.current = true;
    setSending(true);
    try {
      await onSend({ method: code, ...value });
    } catch (error) {
      const { message, fields } = describeAuthError(error);
      const typed = walletServerErrors(fields);
      setErrors(typed);
      if (error instanceof ApiError && error.status === 0)
        setNotice("Couldn't reach the store. Check your connection and send it again.");
      else if (!Object.keys(typed).length) setNotice(message);
      setSending(false);
    }
    busy.current = false;
  }

  return (
    <form noValidate className="grid gap-4" onSubmit={submit}>
      {methods.length > 1 && <MethodCards methods={methods} value={code} onChange={setCode} />}
      <WalletDetails
        method={method}
        amount={order.total}
        currency={order.currency}
        value={value}
        errors={errors}
        onChange={(next) => {
          setValue(next);
          setErrors({});
        }}
      />
      <FormNotice>{notice}</FormNotice>
      <button type="submit" className="s-btn" disabled={sending}>
        {sending ? 'Sending…' : 'Send payment details'}
      </button>
    </form>
  );
}

/** Where a wallet payment stands. Renders nothing for cash on delivery. */
export function PaymentStatus({ order, onSend }) {
  const { payment } = order;
  if (!payment) return null;
  const closed = ['cancelled', 'returned'].includes(order.status);
  const [title, text] = STATUS[payment.status];
  return (
    <section aria-labelledby="payment-heading" className="n-panel grid gap-4 text-[15px]">
      <div>
        <h2 id="payment-heading" className="s-head n-h3 mb-2">
          Payment
        </h2>
        <p className="flex flex-wrap items-center gap-2">
          <span className="n-tag" data-tone={TONE[payment.status]}>
            {title}
          </span>
          {payment.demo && <span className="n-tag">Demo Payment</span>}
        </p>
        <p className="mt-3">
          {payment.name}, transaction {payment.transactionId}
        </p>
        {!closed && (
          <p className="s-muted mt-1 text-sm">
            {payment.demo ? 'A practice payment. No real money was sent.' : text}
          </p>
        )}
      </div>
      {payment.reason && !closed && (
        <p className="n-info text-sm [overflow-wrap:anywhere]">From the store: {payment.reason}</p>
      )}
      {payment.canResubmit && (
        <ResubmitForm key={payment.submittedAt} order={order} onSend={onSend} />
      )}
      {payment.status === 'rejected' && !payment.canResubmit && !closed && (
        <p className="text-sm">Contact the store to finish paying for this order.</p>
      )}
    </section>
  );
}
