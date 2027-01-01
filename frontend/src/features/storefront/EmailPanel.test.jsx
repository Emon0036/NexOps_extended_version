import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '../../shared/ui/Toast.jsx';
import { mockApi } from '../../test/mockApi.js';
import { EmailPanel } from './EmailPanel.jsx';

const KEYS =
  'orderReceived orderConfirmed paymentRejected orderProcessing orderShipped orderDelivered orderCancelled returnsRefunds enquiryReceived ownerOrders ownerPayments ownerEnquiries ownerStock ownerFailures ownerDaily';
const words = (lang) => ({
  subject: `Subject ${lang} {number}`,
  heading: `Heading ${lang}`,
  message: `Hi {name} ${lang}`,
});
const settings = (over = {}) => ({
  delivery: { status: 'live', provider: 'Gmail', sender: 'shop@gmail.test' },
  language: 'en',
  footerNote: null,
  storeName: 'Elora',
  senderName: null,
  replyTo: null,
  contactEmail: 'help@elora.test',
  supportEmail: 'help@elora.test',
  choices: Object.fromEntries(KEYS.split(' ').map((key) => [key, key !== 'orderProcessing'])),
  notify: { email: null, confirmed: false },
  me: { email: 'rafiq@example.com', confirmed: false },
  usage: { days: 30, sent: 12, failed: 1, waiting: 0, lastSentAt: '2027-01-01T06:00:00Z' },
  failed: [
    {
      id: '9',
      label: 'Order confirmed',
      orderNumber: 'NX-1',
      reason: 'MAIL_REFUSED',
      at: '2027-01-01T05:00:00Z',
    },
  ],
  previews: [
    { code: 'received', name: 'Order received' },
    { code: 'confirmed', name: 'Order confirmed' },
    { code: 'owner_stock', name: 'Alert: stock to refill' },
  ],
  texts: ['received', 'confirmed'].map((code) => ({
    code,
    name: code,
    fields: ['name', 'number', 'store'],
    builtIn: { en: words('en'), bn: words('bn') },
    own: {},
  })),
  ...over,
});
const BASE = '/businesses/101/email-settings';

function open({ data = settings(), canManage = true, routes = {} } = {}) {
  mockApi({
    routes: {
      [`GET ${BASE}`]: () => [200, data],
      [`GET ${BASE}/preview`]: ({ searchParams }) => [
        200,
        {
          subject: `Sample ${searchParams.get('template')} ${searchParams.get('language')}`,
          html: '<p>Hello</p><script>window.hacked = true</script>',
        },
      ],
      ...routes,
    },
  });
  return render(
    <ToastProvider>
      <EmailPanel businessId="101" canManage={canManage} />
    </ToastProvider>,
  );
}

describe('email notification settings', () => {
  it('saves every choice, the language and the footer', async () => {
    const user = userEvent.setup();
    const saved = [];
    open({
      routes: {
        [`PUT ${BASE}`]: ({ body }) => {
          saved.push(body);
          return [200, settings({ ...body })];
        },
      },
    });
    await user.click(await screen.findByRole('switch', { name: 'Order shipped' }));
    await user.selectOptions(screen.getByLabelText('Language of customer emails'), 'bn');
    await user.type(screen.getByLabelText(/Footer note/), 'Dhanmondi, Dhaka');
    await user.type(screen.getByLabelText(/Sender name/), 'Elora Shop');
    await user.type(screen.getByLabelText(/Reply address/), 'orders@elora.test');
    await user.click(screen.getByRole('button', { name: 'Save email settings' }));
    expect(await screen.findByText('Email settings saved')).toBeInTheDocument();
    expect(saved).toEqual([
      {
        language: 'bn',
        senderName: 'Elora Shop',
        replyTo: 'orders@elora.test',
        footerNote: 'Dhanmondi, Dhaka',
        choices: { ...settings().choices, orderShipped: false },
      },
    ]);
  });

  it('changes the words of one email, keeps drafts apart, and goes back to the original', async () => {
    const user = userEvent.setup();
    const sent = [];
    open({
      routes: {
        [`PUT ${BASE}/texts`]: ({ body }) => {
          sent.push(body);
          if (body.subject === 'Bad {x}')
            return [
              400,
              {
                error: {
                  code: 'VALIDATION_ERROR',
                  message: 'Check the fields.',
                  details: [{ path: 'subject', message: '{x} does not work here.' }],
                },
              },
            ];
          const data = settings();
          if (body.subject)
            data.texts[1].own = { en: { subject: body.subject, message: body.message } };
          return [200, data];
        },
      },
    });
    await user.selectOptions(await screen.findByLabelText('Email'), 'confirmed');
    const subject = () => screen.getByLabelText('Subject');
    expect(subject()).toHaveValue('Subject en {number}');
    expect(screen.getByRole('button', { name: 'Save email text' })).toBeDisabled();
    await user.clear(subject());
    await user.type(subject(), 'Thanks {{number}');
    await user.selectOptions(screen.getByLabelText('Email'), 'received');
    expect(subject()).toHaveValue('Subject en {number}');
    await user.selectOptions(screen.getByLabelText('Email'), 'confirmed');
    expect(subject()).toHaveValue('Thanks {number}');
    await user.click(screen.getByRole('button', { name: 'Save email text' }));
    expect(await screen.findByText('Email text saved')).toBeInTheDocument();
    expect(sent[0]).toEqual({
      template: 'confirmed',
      language: 'en',
      subject: 'Thanks {number}',
      heading: 'Heading en',
      message: 'Hi {name} en',
    });
    await user.click(screen.getByRole('button', { name: 'Use the original text' }));
    expect(await screen.findByText(/uses the original text again/)).toBeInTheDocument();
    expect(sent[1]).toMatchObject({ subject: null, heading: null, message: null });
    expect(subject()).toHaveValue('Subject en {number}');
    await user.selectOptions(screen.getByLabelText('Email'), 'owner_stock');
    expect(screen.queryByLabelText('Subject')).not.toBeInTheDocument();
  });

  it('shows failed emails with a reason and tries one again', async () => {
    const user = userEvent.setup();
    open({
      routes: {
        [`POST ${BASE}/messages/9/retry`]: () => [200, settings({ failed: [] })],
      },
    });
    const list = await screen.findByRole('list', { name: 'Emails that failed' });
    expect(within(list).getByText(/The address may be wrong/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Try again: Order confirmed NX-1/ }));
    expect(await screen.findByText('Trying that email again')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Emails that failed' })).not.toBeInTheDocument();
  });

  it('asks a new alert address to confirm before it is used', async () => {
    const user = userEvent.setup();
    const sent = [];
    open({
      routes: {
        [`POST ${BASE}/address`]: ({ body }) => {
          sent.push(body);
          return [200, settings({ notify: { email: body.email, confirmed: false } })];
        },
      },
    });
    await user.type(await screen.findByLabelText(/Use another address/), 'shop@elora.test');
    await user.click(screen.getByRole('button', { name: 'Confirm this address' }));
    expect(await screen.findByText(/has not confirmed yet/)).toBeInTheDocument();
    expect(sent).toEqual([{ email: 'shop@elora.test' }]);
  });

  it('previews in a frame that cannot run scripts, and never calls local mode delivered', async () => {
    const user = userEvent.setup();
    open({
      data: settings({ delivery: { status: 'local', provider: null } }),
      routes: { [`POST ${BASE}/test`]: () => [200, { sent: true, reason: null }] },
    });
    await user.selectOptions(await screen.findByLabelText('Email'), 'confirmed');
    await user.selectOptions(screen.getByLabelText('Email language'), 'bn');
    const frame = await screen.findByTitle('Email preview: Sample confirmed bn');
    expect(frame).toHaveAttribute('sandbox', '');
    await user.click(screen.getByRole('button', { name: 'Send a test to my email' }));
    expect(await screen.findByText(/saved on the server, not delivered/)).toBeInTheDocument();
  });

  it('is read-only for anyone but the owner, and explains when email is off', async () => {
    open({ canManage: false, data: settings({ delivery: { status: 'off', provider: null } }) });
    expect(await screen.findByText(/This server sends no email/)).toBeInTheDocument();
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeDisabled();
    expect(screen.queryByRole('button', { name: /save|send|try again/i })).not.toBeInTheDocument();
  });
});
