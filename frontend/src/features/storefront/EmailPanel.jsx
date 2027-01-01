import { useState } from 'react';
import { formatDate } from '../../shared/lib/format.js';
import { useResource } from '../../shared/lib/useResource.js';
import { Badge } from '../../shared/ui/Badge.jsx';
import { Button } from '../../shared/ui/Button.jsx';
import { Card, CardHeader } from '../../shared/ui/Card.jsx';
import { Field, Input, Select, Toggle } from '../../shared/ui/form.jsx';
import { ErrorState, Skeleton } from '../../shared/ui/states.jsx';
import { useToast } from '../../shared/ui/Toast.jsx';
import { describeAuthError } from '../auth/authErrors.js';
import { FormAlert } from '../auth/FormAlert.jsx';
import { resendVerification } from '../auth/recoveryApi.js';
import { emailError } from '../auth/validation.js';
import {
  getEmailSettings,
  previewEmail,
  retryEmail,
  saveEmailSettings,
  sendTestEmail,
  setAlertAddress,
} from './emailApi.js';

const CUSTOMER = [
  ['orderReceived', 'Order received', 'A receipt, as soon as the order is placed'],
  ['orderConfirmed', 'Order confirmed', 'When you confirm the order or verify its payment'],
  ['paymentRejected', 'Payment rejected', 'With your reason and a link to send new details'],
  ['orderProcessing', 'Order being packed', null],
  ['orderShipped', 'Order shipped', 'With the courier and tracking number'],
  ['orderDelivered', 'Order delivered', null],
  ['orderCancelled', 'Order cancelled', 'With your reason, if you write one'],
  ['returnsRefunds', 'Returns and refunds', 'Only after your team records them'],
  ['enquiryReceived', 'Message received', 'When someone uses the contact form'],
];
const OWNER = [
  ['ownerOrders', 'New orders', 'Cash on delivery orders'],
  ['ownerPayments', 'Payments to check', 'Wallet orders waiting for you'],
  ['ownerEnquiries', 'Customer messages', 'From the contact form. Reply straight from your email.'],
  ['ownerStock', 'Low and out of stock', 'At most one email a day'],
  ['ownerFailures', 'Emails that failed', 'At most one email a day'],
];
const STATUS = {
  live: ['success', 'Connected', 'Emails are accepted through'],
  reauth: [
    'danger',
    'Authorization required',
    'Gmail authorization expired or was revoked. Replace GMAIL_REFRESH_TOKEN on the server, restart, then retry failed emails.',
  ],
  local: ['info', 'Test mode', 'This server keeps emails on disk. Customers receive nothing.'],
  off: ['warning', 'Off', 'This server sends no email. Orders and payments still work.'],
};
const REASONS = {
  MAIL_REFUSED: 'The email service refused it. The address may be wrong.',
  MAIL_BAD_ADDRESS: 'The address is not valid.',
  MAIL_NOT_AUTHORIZED: 'The email service did not accept this server’s key.',
  GMAIL_REAUTH_REQUIRED:
    'Gmail authorization expired or was revoked (testing tokens expire after 7 days). Replace GMAIL_REFRESH_TOKEN and retry.',
  GMAIL_CREDENTIALS_MISSING: 'Gmail OAuth credentials are missing on the server.',
  MAIL_SENDER_NOT_VERIFIED:
    'The sending domain is not verified at the email service yet, so it only delivers to its own account.',
  MAIL_RATE_LIMITED: 'Too many emails at once.',
  MAIL_TIMEOUT: 'The email service did not answer in time.',
  MAIL_UNREACHABLE: 'The email service could not be reached.',
  MAIL_PROVIDER_DOWN: 'The email service had a problem.',
  MAIL_NO_CREDITS: 'The email account has no sending credit left.',
  TOO_MANY_ATTEMPTS: 'It failed several times.',
};
// A refusal carries the provider's own reason after MAIL_REFUSED.
const reasonText = (code) =>
  REASONS[code?.startsWith('MAIL_REFUSED') ? 'MAIL_REFUSED' : code] ??
  'The email service could not take it.';

function Choices({ title, desc, options, values, disabled, onChange }) {
  return (
    <Card>
      <CardHeader title={title} desc={desc} />
      <ul className="px-5 pb-3">
        {options.map(([key, label, hint]) => (
          <li
            key={key}
            className="flex items-center justify-between gap-4 border-t border-line py-3 first:border-t-0"
          >
            <div className="min-w-0">
              <p className="text-[13px] font-bold">{label}</p>
              {hint && <p className="text-[13px] text-muted">{hint}</p>}
            </div>
            <Toggle
              label={label}
              checked={values[key]}
              disabled={disabled}
              onChange={(on) => onChange(key, on)}
            />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Delivery({ businessId, data, canManage, onData }) {
  const { toast } = useToast();
  const [busy, setBusy] = useState(null);
  const [tone, label, text] = STATUS[data.delivery.status];
  const { usage } = data;

  async function run(key, work) {
    setBusy(key);
    try {
      await work();
    } catch (error) {
      toast({ title: describeAuthError(error).message, tone: 'error' });
    }
    setBusy(null);
  }
  const test = () =>
    run('test', async () => {
      const { sent, reason } = await sendTestEmail(businessId);
      if (!sent) toast({ title: `Test not sent. ${reasonText(reason)}`, tone: 'error' });
      else if (data.delivery.status === 'live') toast({ title: `Test sent to ${data.me.email}` });
      else toast({ title: 'Test email saved on the server, not delivered' });
    });
  const retry = (id) =>
    run(id, async () => {
      const next = await retryEmail(businessId, id);
      onData(next);
      toast(
        next.failed.some((f) => f.id === id)
          ? { title: 'It failed again', tone: 'error' }
          : { title: 'Trying that email again' },
      );
    });

  const deliveryDesc =
    data.delivery.status === 'reauth'
      ? text
      : data.delivery.provider
        ? `${text} ${data.delivery.provider}${data.delivery.sender ? ` (${data.delivery.sender})` : ''}.`
        : text;

  return (
    <Card>
      <CardHeader
        title="Delivery"
        desc={deliveryDesc}
        action={
          <Badge tone={tone} dot>
            {label}
          </Badge>
        }
      />
      <div className="px-5 pb-5">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {[
            ['Sent', usage.sent],
            ['Waiting', usage.waiting],
            ['Failed', usage.failed],
            ['Last sent', usage.lastSentAt ? formatDate(usage.lastSentAt, true) : 'Never'],
          ].map(([name, value]) => (
            <div key={name}>
              <dt className="text-xs text-muted">{name}</dt>
              <dd className="mt-0.5 text-[15px] font-bold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">
          Counted by NexOps for this store over the last {usage.days} days. Your email provider’s
          own dashboard shows the sending limit that is left.
        </p>
        {canManage && data.delivery.status !== 'off' && (
          <Button className="mt-4" loading={busy === 'test'} onClick={test}>
            Send a test to my email
          </Button>
        )}
        {data.failed.length > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <h3 className="text-[13px] font-bold">Emails that failed</h3>
            <ul className="mt-1" aria-label="Emails that failed">
              {data.failed.map((f) => (
                <li
                  key={f.id}
                  className="flex items-center justify-between gap-3 border-t border-line py-3 first:border-t-0"
                >
                  <div className="min-w-0 text-[13px]">
                    <p className="font-semibold">
                      {f.label}
                      {f.orderNumber && ` · ${f.orderNumber}`}
                    </p>
                    <p className="text-muted">
                      {reasonText(f.reason)} {f.at && formatDate(f.at, true)}
                    </p>
                  </div>
                  {canManage && (
                    <Button
                      size="sm"
                      loading={busy === f.id}
                      disabled={busy !== null}
                      aria-label={`Try again: ${f.label} ${f.orderNumber ?? ''}`}
                      onClick={() => retry(f.id)}
                    >
                      Try again
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Alerts hold order facts, so they only go to an address that someone has confirmed. */
function AlertAddress({ businessId, data, canManage, onData }) {
  const { toast } = useToast();
  const [email, setEmail] = useState(data.notify.email ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { notify, me } = data;
  const off = data.delivery.status === 'off';

  async function act(work, title) {
    setBusy(true);
    setError('');
    try {
      await work();
      toast({ title });
    } catch (failure) {
      const { message, fields } = describeAuthError(failure);
      setError(fields.email ?? message);
    }
    setBusy(false);
  }
  const save = (event) => {
    event.preventDefault();
    const problem = emailError(email);
    setError(problem);
    if (problem) return;
    act(async () => onData(await setAlertAddress(businessId, email.trim())), 'Confirmation sent');
  };
  const clear = () =>
    act(async () => {
      onData(await setAlertAddress(businessId, null));
      setEmail('');
    }, 'Alerts go to the owner again');

  return (
    <Card>
      <CardHeader title="Where alerts go" desc="One address for your store’s own alerts" />
      <div className="grid gap-4 px-5 pb-5">
        <p className="text-[13px]">
          {notify.email && notify.confirmed ? (
            <>
              Alerts go to <strong className="break-all">{notify.email}</strong>.
            </>
          ) : notify.email ? (
            <>
              <strong className="break-all">{notify.email}</strong> has not confirmed yet. Until
              then, alerts go to the owner’s own address, if that is confirmed.
            </>
          ) : (
            'Alerts go to the owner’s own email address, once it is confirmed.'
          )}
        </p>
        {canManage && !me.confirmed && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-ui border border-warning/30 bg-warning-subtle p-3">
            <p className="text-[13px]">
              Your own address, <strong className="break-all">{me.email}</strong>, is not confirmed.
            </p>
            <Button
              size="sm"
              loading={busy}
              disabled={off}
              onClick={() => act(resendVerification, 'Confirmation email sent')}
            >
              Send confirmation email
            </Button>
          </div>
        )}
        {canManage && (
          <form noValidate onSubmit={save} className="grid gap-3">
            <Field
              label="Use another address"
              optional
              error={error}
              hint="We email it a link. It gets no alerts until someone opens that link."
            >
              {(ids) => (
                <Input
                  {...ids}
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              )}
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" loading={busy} disabled={off}>
                {notify.email && !notify.confirmed && notify.email === email.trim()
                  ? 'Send the link again'
                  : 'Confirm this address'}
              </Button>
              {notify.email && (
                <Button variant="ghost" disabled={busy} onClick={clear}>
                  Use the owner’s address
                </Button>
              )}
            </div>
          </form>
        )}
      </div>
    </Card>
  );
}

function Preview({ businessId, previews, language, version }) {
  const [template, setTemplate] = useState(previews[0].code);
  const [lang, setLang] = useState(language);
  const email = useResource(
    `email-preview:${businessId}:${template}:${lang}:${version}`,
    (signal) => previewEmail(businessId, template, lang, signal),
  );
  return (
    <Card className="min-w-0 lg:sticky lg:top-4">
      <CardHeader title="Preview" desc="With a made-up order and your saved branding" />
      <div className="grid gap-3 px-5 pb-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Email">
            {(ids) => (
              <Select {...ids} value={template} onChange={(e) => setTemplate(e.target.value)}>
                {previews.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Preview language">
            {(ids) => (
              <Select {...ids} value={lang} onChange={(e) => setLang(e.target.value)}>
                <option value="en">English</option>
                <option value="bn">Bangla</option>
              </Select>
            )}
          </Field>
        </div>
        {email.status === 'loading' && <Skeleton className="h-[32rem]" />}
        {email.status === 'error' && (
          <ErrorState
            body="The preview couldn't be loaded."
            action={<Button onClick={email.reload}>Try again</Button>}
          />
        )}
        {email.status === 'ready' && (
          <>
            <p className="text-[13px] break-words">
              <span className="text-muted">Subject: </span>
              <strong>{email.data.subject}</strong>
            </p>
            {/* An empty sandbox: no scripts, no links out, no access to this page. */}
            <iframe
              title={`Email preview: ${email.data.subject}`}
              sandbox=""
              srcDoc={email.data.html}
              className="h-[36rem] w-full rounded-ui border border-line bg-white"
            />
          </>
        )}
      </div>
    </Card>
  );
}

function EmailForm({ businessId, data, canManage, onData }) {
  const { toast } = useToast();
  const [form, setForm] = useState({
    language: data.language,
    footerNote: data.footerNote ?? '',
    choices: data.choices,
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState(false);
  const [version, setVersion] = useState(0);
  const choose = (key, on) => setForm((f) => ({ ...f, choices: { ...f.choices, [key]: on } }));

  async function save(event) {
    event.preventDefault();
    setPending(true);
    setErrors({});
    setFormError('');
    try {
      onData(
        await saveEmailSettings(businessId, {
          ...form,
          footerNote: form.footerNote.trim() || null,
        }),
      );
      setVersion((v) => v + 1);
      toast({ title: 'Email settings saved' });
    } catch (error) {
      const { message, fields } = describeAuthError(error);
      setErrors(fields);
      setFormError(message);
    }
    setPending(false);
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div className="grid min-w-0 content-start gap-5">
        <Delivery businessId={businessId} data={data} canManage={canManage} onData={onData} />
        <AlertAddress businessId={businessId} data={data} canManage={canManage} onData={onData} />
        <form noValidate onSubmit={save} className="grid gap-5">
          <FormAlert message={formError} />
          <Choices
            title="Emails to customers"
            desc="Password and security emails are always sent"
            options={CUSTOMER}
            values={form.choices}
            disabled={!canManage}
            onChange={choose}
          />
          <Choices
            title="Alerts to you"
            options={OWNER}
            values={form.choices}
            disabled={!canManage}
            onChange={choose}
          />
          <Card>
            <CardHeader
              title="Look and language"
              desc="Your store’s logo, colour and name come from Store settings"
            />
            <div className="grid gap-4 px-5 pb-5">
              <Field label="Language of customer emails" error={errors.language}>
                {(ids) => (
                  <Select
                    {...ids}
                    disabled={!canManage}
                    value={form.language}
                    onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}
                  >
                    <option value="en">English</option>
                    <option value="bn">Bangla</option>
                  </Select>
                )}
              </Field>
              <Field
                label="Footer note"
                optional
                hint="For example your shop address. It is at the end of every customer email."
                error={errors.footerNote}
              >
                {(ids) => (
                  <Input
                    {...ids}
                    maxLength={300}
                    disabled={!canManage}
                    value={form.footerNote}
                    onChange={(e) => setForm((f) => ({ ...f, footerNote: e.target.value }))}
                  />
                )}
              </Field>
              <p className="text-[13px] text-muted">
                {data.supportEmail ? (
                  <>
                    When customers reply, their answer goes to{' '}
                    <strong className="break-all text-fg">{data.supportEmail}</strong>, the contact
                    email in Store settings.
                  </>
                ) : (
                  'Add a contact email in Store settings, so customers can reply to these emails.'
                )}
              </p>
            </div>
          </Card>
          {canManage ? (
            <Button type="submit" variant="primary" className="justify-self-end" loading={pending}>
              Save email settings
            </Button>
          ) : (
            <p className="text-[13px] text-muted">Only an owner can change email settings.</p>
          )}
        </form>
      </div>
      <Preview
        businessId={businessId}
        previews={data.previews}
        language={data.language}
        version={version}
      />
    </div>
  );
}

/** Store settings, Email notifications: what is sent, to whom, and how delivery is going. */
export function EmailPanel({ businessId, canManage }) {
  const settings = useResource(`email-settings:${businessId}`, (signal) =>
    getEmailSettings(businessId, signal),
  );
  if (settings.status === 'loading') return <Skeleton className="h-64" />;
  if (settings.status === 'error')
    return (
      <Card>
        <ErrorState
          body="Email settings couldn't be loaded."
          action={<Button onClick={settings.reload}>Try again</Button>}
        />
      </Card>
    );
  return (
    <EmailForm
      businessId={businessId}
      data={settings.data}
      canManage={canManage}
      onData={settings.setData}
    />
  );
}
