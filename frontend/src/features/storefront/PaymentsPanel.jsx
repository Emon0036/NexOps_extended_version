import { ArrowDown, ArrowUp, Banknote, Plus, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { useResource } from '../../shared/lib/useResource.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Card, CardHeader } from '../../shared/ui/Card.jsx';
import { Modal } from '../../shared/ui/Dialog.jsx';
import { Field, Input, Select, Textarea, Toggle } from '../../shared/ui/form.jsx';
import { ErrorState, Skeleton } from '../../shared/ui/states.jsx';
import { useToast } from '../../shared/ui/Toast.jsx';
import { WalletMark } from '../../shared/ui/WalletMark.jsx';
import { describeAuthError } from '../auth/authErrors.js';
import { FormAlert } from '../auth/FormAlert.jsx';
import { getPaymentSettings, savePaymentSettings } from './storefrontApi.js';

const COD = 'COD';
const SERVICE = {
  unconfirmed: ['warning', 'Check availability'],
  closed: ['neutral', 'Service ended'],
};
const ACCOUNT_TYPES = [
  ['personal', 'Personal (Send Money)'],
  ['agent', 'Agent (Cash Out)'],
  ['merchant', 'Merchant (Payment)'],
];

const blank = (code, name) => ({
  key: code ?? crypto.randomUUID(),
  code,
  name,
  enabled: false,
  demo: false,
  accountName: '',
  accountNumber: '',
  accountType: 'personal',
  instructions: '',
  saved: false,
});

/** One ordered list: cash on delivery, saved wallets, then the providers not set up yet. */
function toRows({ cod, methods, providers }) {
  const saved = methods.map((m) => ({
    ...m,
    key: m.code,
    accountName: m.accountName ?? '',
    accountNumber: m.accountNumber ?? '',
    instructions: m.instructions ?? '',
    saved: true,
  }));
  const rows = [{ ...cod, key: COD, code: COD, name: 'Cash on delivery' }, ...saved].sort(
    (a, b) => a.position - b.position,
  );
  const known = new Set(methods.map((m) => m.code));
  return [
    ...rows,
    ...providers.filter((p) => !known.has(p.code)).map((p) => blank(p.code, p.name)),
  ];
}

/** Providers nobody touched are not sent, so the store keeps only what the owner set up. */
function toBody(rows) {
  const methods = [];
  let cod;
  rows.forEach((row, position) => {
    if (row.code === COD) {
      cod = { enabled: row.enabled, note: row.note || null, position };
      return;
    }
    if (!row.saved && !row.enabled && !row.accountNumber && !row.accountName && row.code) return;
    methods.push({
      code: row.code,
      name: row.name,
      enabled: row.enabled,
      demo: row.demo,
      accountName: row.accountName || null,
      accountNumber: row.accountNumber || null,
      accountType: row.accountType,
      instructions: row.instructions || null,
      position,
      key: row.key,
    });
  });
  return {
    keys: methods.map((m) => m.key),
    body: { cod, methods: methods.map(({ key: _key, ...m }) => m) },
  };
}

function MethodCard({ row, provider, index, count, disabled, errors, onChange, onMove, onRemove }) {
  const titleId = useId();
  const set = (field) => (event) => onChange({ [field]: event.target.value });
  const cash = row.code === COD;
  const service = SERVICE[provider?.service];
  const open = row.enabled || row.accountNumber || row.accountName || !row.code;
  return (
    <li aria-labelledby={titleId}>
      <Card className="p-4 sm:p-5">
        <div className="flex items-start gap-3">
          {cash ? (
            <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[9px] bg-surface-2">
              <Banknote className="size-5" aria-hidden="true" />
            </span>
          ) : (
            <WalletMark code={row.code} name={row.name || '?'} />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id={titleId} className="text-[14px] font-bold break-words">
                {row.name || 'New wallet'}
              </h3>
              {row.demo && <Badge tone="info">Demo</Badge>}
              {service && <Badge tone={service[0]}>{service[1]}</Badge>}
            </div>
            <p className="mt-0.5 text-[13px] text-muted">
              {cash
                ? 'Shoppers pay the rider. Record the payment on the order once the cash reaches you.'
                : (provider?.note ??
                  (provider?.service === 'unconfirmed'
                    ? 'We found no recent notice that this service is running. Check with the provider first.'
                    : 'Shoppers pay in their own app. You check your account and verify each payment.'))}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Move ${row.name} up`}
              disabled={disabled || index === 0}
              onClick={() => onMove(-1)}
            >
              <ArrowUp aria-hidden="true" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Move ${row.name} down`}
              disabled={disabled || index === count - 1}
              onClick={() => onMove(1)}
            >
              <ArrowDown aria-hidden="true" />
            </Button>
            <Toggle
              label={`Accept ${row.name || 'this wallet'}`}
              checked={row.enabled}
              disabled={disabled}
              onChange={(enabled) => onChange({ enabled })}
            />
          </div>
        </div>
        {errors.enabled && (
          <p role="alert" className="mt-2 text-[13px] text-danger">
            {errors.enabled}
          </p>
        )}
        {cash && row.enabled && (
          <div className="mt-4">
            <Field
              label="Note shown at checkout"
              optional
              hint="For example: Please keep the exact amount ready."
            >
              {(ids) => (
                <Input
                  {...ids}
                  maxLength={200}
                  disabled={disabled}
                  value={row.note ?? ''}
                  onChange={set('note')}
                />
              )}
            </Field>
          </div>
        )}
        {!cash && open && (
          <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <div className="flex items-start justify-between gap-4 sm:col-span-2">
              <div>
                <p className="text-[13px] font-bold">Demo mode</p>
                <p className="text-[13px] text-muted">
                  Shows a made-up account and sample payments. Shoppers are told not to send money,
                  and these orders never count as revenue.
                </p>
              </div>
              <Toggle
                label={`Demo mode for ${row.name || 'this wallet'}`}
                checked={row.demo}
                disabled={disabled}
                onChange={(demo) => onChange({ demo })}
              />
            </div>
            {!provider && (
              <Field label="Wallet name" error={errors.name} className="sm:col-span-2">
                {(ids) => (
                  <Input
                    {...ids}
                    maxLength={40}
                    disabled={disabled}
                    value={row.name}
                    onChange={set('name')}
                  />
                )}
              </Field>
            )}
            <Field label="Account holder’s name" optional={row.demo} error={errors.accountName}>
              {(ids) => (
                <Input
                  {...ids}
                  maxLength={100}
                  disabled={disabled}
                  value={row.accountName}
                  onChange={set('accountName')}
                />
              )}
            </Field>
            <Field
              label="Receiving number"
              optional={row.demo}
              hint="The wallet number shoppers pay to."
              error={errors.accountNumber}
            >
              {(ids) => (
                <Input
                  {...ids}
                  type="tel"
                  inputMode="tel"
                  maxLength={24}
                  disabled={disabled}
                  placeholder="01XXXXXXXXX"
                  value={row.accountNumber}
                  onChange={set('accountNumber')}
                />
              )}
            </Field>
            <Field label="Account type">
              {(ids) => (
                <Select
                  {...ids}
                  disabled={disabled}
                  value={row.accountType}
                  onChange={set('accountType')}
                >
                  {ACCOUNT_TYPES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label="Extra instructions"
              optional
              className="sm:col-span-2"
              hint="Shown under the steps at checkout. Never ask for a PIN or an OTP."
              error={errors.instructions}
            >
              {(ids) => (
                <Textarea
                  {...ids}
                  maxLength={500}
                  disabled={disabled}
                  value={row.instructions}
                  onChange={set('instructions')}
                />
              )}
            </Field>
            {!provider && !disabled && (
              <div className="sm:col-span-2">
                <Button variant="ghost" size="sm" onClick={onRemove}>
                  <Trash2 aria-hidden="true" />
                  Remove this wallet
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>
    </li>
  );
}

function Preview({ rows, demoAccount }) {
  const shown = rows.filter((row) => row.enabled);
  return (
    <Card className="lg:sticky lg:top-4">
      <CardHeader title="At checkout" desc="What shoppers can choose, in this order" />
      <div className="px-5 pb-5">
        {shown.length === 0 ? (
          <p className="text-[13px] text-warning">
            Nothing is turned on, so the store takes no orders.
          </p>
        ) : (
          <ul aria-label="Checkout preview" className="grid gap-2">
            {shown.map((row) => (
              <li
                key={row.key}
                className="flex items-center gap-3 rounded-ui border border-line p-3 text-[13px]"
              >
                {row.code === COD ? (
                  <Banknote className="size-5 shrink-0" aria-hidden="true" />
                ) : (
                  <WalletMark code={row.code} name={row.name || '?'} className="size-7" />
                )}
                <span className="min-w-0">
                  <span className="block font-bold break-words">
                    {row.name || 'New wallet'}
                    {row.demo && ' · Demo Payment'}
                  </span>
                  {row.code !== COD && (
                    <span className="block text-muted tabular-nums">
                      {row.demo ? demoAccount.accountNumber : row.accountNumber || 'No number yet'}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

function PaymentsForm({ businessId, data, canManage, onSaved }) {
  const { toast } = useToast();
  const [rows, setRows] = useState(() => toRows(data));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const [confirming, setConfirming] = useState(null);
  const providers = new Map(data.providers.map((p) => [p.code, p]));
  const savedNumber = new Map(data.methods.map((m) => [m.code, m.accountNumber]));
  const visible = data.walletsAvailable ? rows : rows.filter((row) => row.code === COD);

  const change = (key, patch) => {
    setRows((list) => list.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    setErrors((all) => ({ ...all, [key]: undefined }));
  };
  const move = (index, step) =>
    setRows((list) => {
      const next = [...list];
      [next[index], next[index + step]] = [next[index + step], next[index]];
      return next;
    });

  async function save() {
    const { keys, body } = toBody(rows);
    setPending(true);
    setErrors({});
    setFormError('');
    try {
      onSaved(await savePaymentSettings(businessId, body));
      toast({ title: 'Payment settings saved' });
    } catch (error) {
      const { message, fields } = describeAuthError(error);
      const byRow = {};
      for (const [path, text] of Object.entries(fields)) {
        const [, index, field] = /^methods\.(\d+)\.(\w+)$/.exec(path) ?? [];
        if (field) byRow[keys[index]] = { ...byRow[keys[index]], [field]: text };
      }
      setErrors(byRow);
      setFormError(message);
    }
    setPending(false);
    setConfirming(null);
  }
  function onSubmit(event) {
    event.preventDefault();
    // Money goes wherever these numbers say, so a new one is read back before it is saved.
    const changed = rows.filter(
      (row) =>
        row.code !== COD &&
        row.enabled &&
        !row.demo &&
        row.accountNumber &&
        row.accountNumber.replace(/\D/g, '') !== (savedNumber.get(row.code) ?? ''),
    );
    if (changed.length) setConfirming(changed);
    else save();
  }

  return (
    <form noValidate onSubmit={onSubmit} className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="grid min-w-0 content-start gap-4">
        <Card className="p-5">
          <h2 className="font-head text-[17px] leading-snug font-semibold">Payment methods</h2>
          <p className="mt-1 max-w-prose text-[13px] text-muted">
            NexOps is not connected to any wallet provider and never touches the money. Shoppers pay
            you directly and type their transaction ID. An ID is not proof of payment: open your own
            account, find the money, then verify the payment on the order.
          </p>
          {!data.walletsAvailable && (
            <p className="mt-2 text-[13px] text-warning">
              Mobile wallets need a business that sells in Bangladeshi taka. This one sells in{' '}
              {data.currency}.
            </p>
          )}
        </Card>
        <FormAlert message={formError} />
        <ul className="grid gap-3" aria-label="Payment methods">
          {visible.map((row, index) => (
            <MethodCard
              key={row.key}
              row={row}
              provider={providers.get(row.code)}
              index={index}
              count={visible.length}
              disabled={!canManage}
              errors={errors[row.key] ?? {}}
              onChange={(patch) => change(row.key, patch)}
              onMove={(step) => move(index, step)}
              onRemove={() => setRows((list) => list.filter((r) => r.key !== row.key))}
            />
          ))}
        </ul>
        {canManage ? (
          <div className="flex flex-wrap justify-between gap-3">
            {data.walletsAvailable ? (
              <Button
                variant="secondary"
                onClick={() => setRows((list) => [...list, blank(null, '')])}
              >
                <Plus aria-hidden="true" />
                Add another wallet
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" variant="primary" loading={pending && !confirming}>
              Save payment settings
            </Button>
          </div>
        ) : (
          <p className="text-[13px] text-muted">Only an owner can change payment settings.</p>
        )}
      </div>
      <Preview rows={visible} demoAccount={data.demoAccount} />
      {confirming && (
        <Modal
          open
          onClose={() => setConfirming(null)}
          title="Check the receiving numbers"
          desc="Shoppers will send real money to these accounts."
          footer={
            <div className="flex w-full flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirming(null)}>
                Go back
              </Button>
              <Button variant="primary" loading={pending} onClick={save}>
                The numbers are right, save
              </Button>
            </div>
          }
        >
          <ul className="grid gap-2 text-sm">
            {confirming.map((row) => (
              <li key={row.key}>
                {row.name}: <strong className="tabular-nums">{row.accountNumber}</strong>
                {row.accountName && `, ${row.accountName}`}
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </form>
  );
}

/** Store settings, Payments: which methods shoppers can use and where wallet money goes. */
export function PaymentsPanel({ businessId, canManage, onOpenSettings }) {
  const [version, setVersion] = useState(0);
  const settings = useResource(`payment-settings:${businessId}`, (signal) =>
    getPaymentSettings(businessId, signal),
  );
  if (settings.status === 'loading') return <Skeleton className="h-64" />;
  if (settings.status === 'error')
    return (
      <Card>
        <ErrorState
          body="Payment settings couldn't be loaded."
          action={<Button onClick={settings.reload}>Try again</Button>}
        />
      </Card>
    );
  if (!settings.data.configured)
    return (
      <Card className="p-5">
        <p className="text-[13px]">
          Save the store settings first. Then choose payment methods here.
        </p>
        <Button className="mt-3" variant="secondary" onClick={onOpenSettings}>
          Open store settings
        </Button>
      </Card>
    );
  return (
    <PaymentsForm
      key={version}
      businessId={businessId}
      data={settings.data}
      canManage={canManage}
      onSaved={(data) => {
        settings.setData(data);
        setVersion((v) => v + 1);
      }}
    />
  );
}
