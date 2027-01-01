import { Banknote, Copy, FlaskConical, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { formatMoney } from '../../shared/lib/money.js';
import { WalletMark } from '../../shared/ui/WalletMark.jsx';
import { Field } from './account/AccountFields.jsx';
import { ACCOUNT_TYPE, SEND_ACTION, samplePayment } from './paymentModel.js';

function CopyButton({ value, label }) {
  const [state, setState] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('Copied');
    } catch {
      setState('Select the number and copy it');
    }
  }
  return (
    <button type="button" className="s-btn-quiet n-btn-sm" onClick={copy} aria-label={label}>
      <Copy size={15} aria-hidden="true" />
      <span role="status">{state || 'Copy'}</span>
    </button>
  );
}

/** The store's payment methods as radio cards. */
export function MethodCards({ methods, value, onChange, pickup, name = 'payment-method' }) {
  return (
    <fieldset>
      <legend className="sr-only">Payment method</legend>
      <div className="grid gap-3">
        {methods.map((method) => (
          <label key={method.code} className="n-pay">
            <input
              type="radio"
              name={name}
              value={method.code}
              checked={value === method.code}
              onChange={() => onChange(method.code)}
              className="size-4 shrink-0"
            />
            {method.code === 'COD' ? (
              <Banknote size={22} className="mx-1.5 shrink-0" aria-hidden="true" />
            ) : (
              <WalletMark code={method.code} name={method.name} />
            )}
            <span className="min-w-0 flex-1 break-words">
              <span className="flex flex-wrap items-center gap-2">
                {method.name}
                {method.demo && <span className="n-tag">Demo Payment</span>}
              </span>
              <span className="s-muted block text-sm font-medium">
                {method.code === 'COD'
                  ? pickup
                    ? 'Pay in cash when you collect your order.'
                    : 'Pay in cash when your order arrives.'
                  : method.demo
                    ? 'Practice only. No real money is sent.'
                    : 'Pay from your app, then enter the transaction ID.'}
              </span>
              {method.code === 'COD' && method.note && (
                <span className="mt-1 block text-sm font-medium">{method.note}</span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Where to pay, how much, and what the shopper enters afterwards. It asks for a number and a
 * transaction ID only: never a PIN, an OTP or a password.
 */
export function WalletDetails({ method, amount, currency, value, errors, onChange, email }) {
  const set = (field) => (event) => onChange({ ...value, [field]: event.target.value });
  return (
    <section
      aria-label={`${method.name} payment details`}
      className="grid gap-5 rounded-[14px] border-[1.5px] border-(--n-edge-soft) p-4 sm:p-5"
    >
      {method.demo && (
        <div className="n-info text-sm">
          <p className="font-bold">Demo Payment: do not send real money</p>
          <p className="mt-1">
            This store is showing how payment works. The account below is made up and nobody would
            receive money sent to it.
          </p>
        </div>
      )}
      <dl className="grid gap-4 sm:grid-cols-2">
        <div>
          <dt className="s-muted text-sm">{method.demo ? 'Example number' : 'Pay to'}</dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-2">
            <span className="text-lg font-bold tabular-nums select-all">
              {method.accountNumber}
            </span>
            <CopyButton value={method.accountNumber} label={`Copy ${method.name} number`} />
          </dd>
          <dd className="s-muted text-sm [overflow-wrap:anywhere]">
            {method.accountName}, {ACCOUNT_TYPE[method.accountType].toLowerCase()}
          </dd>
        </div>
        <div>
          <dt className="s-muted text-sm">Exact amount</dt>
          <dd className="mt-0.5 text-lg font-bold tabular-nums">{formatMoney(amount, currency)}</dd>
        </div>
      </dl>
      {method.demo ? (
        <button
          type="button"
          className="s-btn-quiet justify-self-start"
          onClick={() => onChange(samplePayment())}
        >
          <FlaskConical size={17} aria-hidden="true" />
          Generate sample payment
        </button>
      ) : (
        <ol className="grid list-decimal gap-1.5 pl-5 text-sm">
          <li>
            Open your own {method.name} app and choose {SEND_ACTION[method.accountType]}.
          </li>
          <li>Send the exact amount to the number above.</li>
          <li>Copy the transaction ID from the payment message and enter it here.</li>
        </ol>
      )}
      {method.instructions && (
        <p className="text-sm whitespace-pre-line [overflow-wrap:anywhere]">
          {method.instructions}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Your mobile number"
          error={errors.senderNumber}
          hint="The number you paid from."
        >
          {(ids) => (
            <input
              {...ids}
              className="s-field"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              required
              maxLength={24}
              value={value.senderNumber}
              onChange={set('senderNumber')}
            />
          )}
        </Field>
        <Field label="Transaction ID" error={errors.transactionId}>
          {(ids) => (
            <input
              {...ids}
              className="s-field uppercase"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              required
              maxLength={40}
              value={value.transactionId}
              onChange={set('transactionId')}
            />
          )}
        </Field>
        {email && (
          <div className="sm:col-span-2">
            <Field
              label="Email"
              error={errors.email}
              hint="The store’s answer about your payment is sent here."
            >
              {(ids) => (
                <input
                  {...ids}
                  className="s-field"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={254}
                  value={email.value}
                  onChange={(event) => email.onChange(event.target.value)}
                />
              )}
            </Field>
          </div>
        )}
      </div>
      <p className="s-muted flex items-start gap-2 text-sm">
        <ShieldCheck size={17} className="mt-0.5 shrink-0" aria-hidden="true" />
        Never share your wallet PIN or a one-time code (OTP). This store does not need them.
      </p>
    </section>
  );
}
