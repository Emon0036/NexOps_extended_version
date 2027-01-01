import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockApi } from '../../test/mockApi.js';
import { renderRoute } from '../../test/renderRoute.jsx';
import { addToCart } from '../store/cart.js';
import { samplePayment, walletErrors } from '../store/paymentModel.js';

// Manual wallet payments on screen: checkout, tracking, owner verification and settings.

const TOKEN = 'b'.repeat(43);
const bkash = {
  code: 'bkash',
  name: 'bKash',
  demo: false,
  accountName: 'Elora Store',
  accountNumber: '01712345678',
  accountType: 'personal',
  instructions: 'Write your name as the reference.',
  position: 1,
};
const nagadDemo = {
  ...bkash,
  code: 'nagad',
  name: 'Nagad',
  demo: true,
  accountName: 'Demo Store',
  accountNumber: '01000000000',
  instructions: null,
  position: 2,
};
const store = {
  slug: 'elora',
  name: 'Elora',
  accentColor: '#7a2e3a',
  accentText: '#ffffff',
  look: 'modern',
  contact: { email: null, phone: null, address: null },
  policies: { shipping: null, returns: null, privacy: null },
  delivery: {
    options: [{ id: '5', label: 'Inside Dhaka', fee: '80.00', eta: null }],
    freeDeliveryMin: null,
  },
  payment: {
    cod: { enabled: true, note: null, position: 0 },
    wallets: [bkash, nagadDemo],
    online: { enabled: false },
  },
  currency: 'BDT',
  aiChatEnabled: false,
  categories: [],
};
const quote = {
  lines: [
    {
      slug: 'rose',
      name: 'Rose Mist',
      quantity: 1,
      unitPrice: '1000.00',
      image: null,
      status: 'ok',
      lineTotal: '1000.00',
    },
  ],
  subtotal: '1000.00',
  deliveryOptionId: '5',
  deliveryFee: '80.00',
  freeDelivery: false,
  total: '1080.00',
  currency: 'BDT',
  ready: true,
  deliveryOptions: store.delivery.options,
};
const publicOrder = (payment, over = {}) => ({
  orderNumber: 'NX-PAY',
  status: 'pending',
  paymentStatus: 'pending',
  paymentMethod: 'bkash',
  demo: false,
  placedAt: '2026-12-30T10:00:00.000Z',
  items: [{ name: 'Rose Mist', quantity: 1, unitPrice: '1000.00', lineTotal: '1000.00' }],
  subtotal: '1000.00',
  discount: '0.00',
  deliveryFee: '80.00',
  total: '1080.00',
  currency: 'BDT',
  deliveryLabel: 'Inside Dhaka',
  shipTo: { name: 'Nusrat Jahan', city: 'Dhaka', area: null, phone: '••••••••111' },
  payment: {
    provider: 'bkash',
    name: 'bKash',
    demo: false,
    status: 'under_review',
    transactionId: '•••••••A1B',
    reason: null,
    canResubmit: false,
    submittedAt: '2026-12-30T10:00:00.000Z',
    ...payment,
  },
  ...over,
});
const click = (user, name) => user.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

async function toPayment(user) {
  await user.type(await screen.findByLabelText('Full name'), 'Nusrat Jahan');
  await user.type(screen.getByLabelText('Phone'), '01711000111');
  await user.type(screen.getByLabelText('Address'), 'House 12, Road 5');
  await user.type(screen.getByLabelText('City'), 'Dhaka');
  await click(user, 'Continue to delivery');
  await user.click(await screen.findByRole('button', { name: 'Continue to payment' }));
  await screen.findByRole('heading', { name: 'Payment method' });
}
function storeApi(extra) {
  return {
    'GET /storefronts/elora': () => [200, { store }],
    'POST /storefronts/elora/checkout/quote': () => [200, { quote }],
    ...extra,
  };
}

describe('wallet checkout', () => {
  it('shows where and how much to pay, checks the details, and promises no verification', async () => {
    addToCart('elora', 'rose', 1);
    const bodies = [];
    let tries = 0;
    mockApi({
      user: null,
      routes: storeApi({
        'POST /storefronts/elora/orders': ({ body }) => {
          bodies.push(body);
          tries += 1;
          if (tries === 1)
            return [
              409,
              {
                error: {
                  code: 'DUPLICATE_TRANSACTION',
                  message: 'This transaction ID was already used for an order.',
                  details: {
                    issues: [
                      {
                        location: 'body',
                        path: 'payment.transactionId',
                        message: 'This transaction ID was already used.',
                      },
                    ],
                  },
                },
              },
            ];
          return [
            201,
            {
              order: publicOrder(),
              tracking: { token: TOKEN, expiresAt: '2027-02-15T10:00:00.000Z' },
            },
          ];
        },
        'POST /storefronts/elora/orders/track': () => [
          200,
          { order: publicOrder(), emailUpdates: true },
        ],
      }),
    });
    const user = userEvent.setup();
    renderRoute('/store/elora/checkout');
    await toPayment(user);
    expect(screen.getByRole('radio', { name: /Cash on delivery/ })).toBeChecked();
    expect(screen.queryByLabelText('Transaction ID')).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: /bKash/ }));
    const details = screen.getByRole('region', { name: 'bKash payment details' });
    expect(details).toHaveTextContent('01712345678');
    expect(details).toHaveTextContent('৳1,080');
    expect(within(details).getByRole('button', { name: 'Copy bKash number' })).toBeInTheDocument();
    expect(details).toHaveTextContent(/Never share your wallet PIN/);
    expect(
      screen.queryByRole('textbox', { name: /\b(PIN|OTP|password)\b/ }),
    ).not.toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();

    await click(user, 'Review order');
    expect(screen.getByLabelText('Your mobile number')).toBeInvalid();
    expect(screen.getByLabelText('Transaction ID')).toBeInvalid();
    expect(screen.getByLabelText('Email')).toBeInvalid();
    await user.type(screen.getByLabelText('Your mobile number'), '01811000222');
    await user.type(screen.getByLabelText('Transaction ID'), 'bk12345678');
    await user.type(screen.getByLabelText('Email'), 'nusrat@example.test');
    await click(user, 'Review order');
    await user.click(await screen.findByRole('button', { name: 'Confirm order · ৳1,080' }));

    // The server's answer about the ID shows next to the field.
    expect(await screen.findByText('This transaction ID was already used.')).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Transaction ID'));
    await user.type(screen.getByLabelText('Transaction ID'), 'BK87654321');
    await click(user, 'Review order');
    await user.click(await screen.findByRole('button', { name: 'Confirm order · ৳1,080' }));
    expect(
      await screen.findByText(
        'Your order has been placed successfully. Payment verification is pending. You will receive an email after the store confirms your order.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Payment being checked')).toBeInTheDocument();
    expect(bodies[1]).toMatchObject({
      contact: { email: 'nusrat@example.test' },
      payment: { method: 'bkash', senderNumber: '01811000222', transactionId: 'BK87654321' },
    });
    expect(bodies[1].requestKey).not.toBe(bodies[0].requestKey);
  });

  it('labels a demo payment and fills in made-up details', async () => {
    addToCart('elora', 'rose', 1);
    mockApi({ user: null, routes: storeApi() });
    const user = userEvent.setup();
    renderRoute('/store/elora/checkout');
    await toPayment(user);
    await user.click(screen.getByRole('radio', { name: /Nagad/ }));
    expect(screen.getByText('Demo Payment: do not send real money')).toBeInTheDocument();
    await click(user, 'Generate sample payment');
    const first = screen.getByLabelText('Transaction ID').value;
    expect(first).toMatch(/^DEMO-[A-Z0-9]{10}$/);
    await click(user, 'Generate sample payment');
    expect(screen.getByLabelText('Transaction ID').value).not.toBe(first);
  });

  it('checks numbers and IDs the way the server does', () => {
    const ok = { senderNumber: '+880 1711-000111', transactionId: 'bk1234 5678' };
    expect(walletErrors(bkash, ok)).toEqual({});
    expect(walletErrors(nagadDemo, samplePayment())).toEqual({});
    expect(Object.keys(walletErrors(bkash, samplePayment())).sort()).toEqual([
      'senderNumber',
      'transactionId',
    ]);
  });

  it('takes new details after a rejection', async () => {
    const sent = [];
    const rejected = publicOrder({
      status: 'rejected',
      reason: 'No payment arrived.',
      canResubmit: true,
    });
    mockApi({
      user: null,
      routes: storeApi({
        'POST /storefronts/elora/orders/track': () => [200, { order: rejected }],
        'POST /storefronts/elora/orders/payment': ({ body }) => {
          sent.push(body);
          return [200, { order: publicOrder() }];
        },
      }),
    });
    const user = userEvent.setup();
    renderRoute(`/store/elora/orders/track#${TOKEN}`);
    expect(await screen.findByText('From the store: No payment arrived.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Your mobile number'), '01811000222');
    await user.type(screen.getByLabelText('Transaction ID'), 'BK99999999');
    await click(user, 'Send payment details');
    expect(await screen.findByText('Payment being checked')).toBeInTheDocument();
    expect(sent).toEqual([
      {
        token: TOKEN,
        payment: { method: 'bkash', senderNumber: '01811000222', transactionId: 'BK99999999' },
      },
    ]);
  });
});

const staffPayment = {
  id: '31',
  provider: 'bkash',
  providerName: 'bKash',
  demo: false,
  receiverNumber: '01712345678',
  senderNumber: '01811000222',
  transactionId: 'BK12345678',
  amount: '1080.00',
  currency: 'BDT',
  status: 'under_review',
  reason: null,
  canResubmit: false,
  reviewedBy: null,
  reviewedAt: null,
  submittedAt: '2026-12-30T10:00:00.000Z',
};
const staffOrder = {
  id: '900',
  orderNumber: 'NX-PAY',
  customerId: '44',
  customerName: 'Nusrat Jahan',
  status: 'pending',
  paymentStatus: 'pending',
  paymentMethod: 'bkash',
  verification: 'under_review',
  demo: false,
  source: 'storefront',
  subtotal: '1000.00',
  discount: '0.00',
  deliveryFee: '80.00',
  total: '1080.00',
  currency: 'BDT',
  shipping: null,
  createdAt: '2026-12-30T10:00:00.000Z',
  updatedAt: '2026-12-30T10:00:00.000Z',
  items: [
    {
      id: '1',
      productId: '7',
      productName: 'Rose Mist',
      quantity: 1,
      unitPrice: '1000.00',
      lineTotal: '1000.00',
    },
  ],
  timeline: [],
  payments: [staffPayment],
};
function ownerApi(business, calls) {
  let current = staffOrder;
  return {
    [`GET /businesses/${business}/orders`]: ({ searchParams }) => {
      calls.list.push(Object.fromEntries(searchParams));
      return [200, { items: [current], total: 1, page: 1, pageSize: 20 }];
    },
    [`GET /businesses/${business}/order-filters`]: () => [
      200,
      { pages: [], categories: [], stores: [], openRequests: 0, awaitingVerification: 1 },
    ],
    [`GET /businesses/${business}/orders/900`]: () => [200, { order: current }],
    [`POST /businesses/${business}/orders/900/payments/31/review`]: ({ body }) => {
      calls.review.push(body);
      const verified = body.decision === 'verified';
      current = {
        ...current,
        status: verified ? 'confirmed' : 'pending',
        paymentStatus: verified ? 'paid' : 'pending',
        payments: [{ ...staffPayment, status: body.decision, reason: body.reason ?? null }],
      };
      return [200, { order: current }];
    },
  };
}
async function openOrder(user, business) {
  renderRoute(`/app/${business}/orders`);
  await user.click(await screen.findByRole('button', { name: 'View order NX-PAY' }));
  return screen.findByRole('dialog', { name: 'Order NX-PAY' });
}

describe('owner verification', () => {
  it('verifies from the order, which has no way to confirm around the check', async () => {
    const calls = { list: [], review: [] };
    mockApi({ routes: ownerApi(101, calls) });
    const user = userEvent.setup();
    const dialog = within(await openOrder(user, 101));
    expect(dialog.getByText('BK12345678')).toBeInTheDocument();
    expect(dialog.getByText(/not proof that the money arrived/)).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: 'Confirm order' })).not.toBeInTheDocument();
    expect(
      dialog.queryByRole('button', { name: 'Record payment received' }),
    ).not.toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Verify payment & confirm order' }));
    await waitFor(() => expect(calls.review).toEqual([{ decision: 'verified' }]));
    expect(await dialog.findByText('Verified', { selector: 'span' })).toBeInTheDocument();
  });

  it('needs a message to ask for new details', async () => {
    const calls = { list: [], review: [] };
    mockApi({ routes: ownerApi(101, calls) });
    const user = userEvent.setup();
    const dialog = within(await openOrder(user, 101));
    await user.click(dialog.getByRole('button', { name: 'Ask for new details' }));
    const send = dialog.getByRole('button', { name: 'Ask for new details' });
    expect(send).toBeDisabled();
    await user.type(dialog.getByLabelText('Message to the customer'), 'No payment arrived.');
    await user.click(send);
    await waitFor(() =>
      expect(calls.review).toEqual([
        { decision: 'rejected', reason: 'No payment arrived.', allowResubmit: true },
      ]),
    );
  });

  it('gives a manager no decision, and filters the list by what is waiting', async () => {
    const calls = { list: [], review: [] };
    mockApi({ routes: ownerApi(102, calls) });
    const user = userEvent.setup();
    const dialog = within(await openOrder(user, 102));
    expect(dialog.getByText(/An owner needs to check this payment/)).toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /Verify payment/ })).not.toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: /close/i }));
    await click(user, 'Show the payment');
    await waitFor(() => expect(calls.list.at(-1)).toMatchObject({ verification: 'awaiting' }));
  });
});

describe('payment settings', () => {
  const settings = {
    configured: true,
    currency: 'BDT',
    walletsAvailable: true,
    cod: { enabled: true, note: null, position: 0 },
    methods: [],
    providers: [
      { code: 'bkash', name: 'bKash', service: 'active', note: null },
      { code: 'tap', name: 'tap', service: 'unconfirmed', note: null },
    ],
    demoAccount: { accountName: 'Demo Store', accountNumber: '01000000000' },
  };

  it('reads a new receiving number back before saving it', async () => {
    const saved = [];
    mockApi({
      routes: {
        'GET /businesses/101/storefront': () => [
          200,
          {
            storefront: null,
            suggestion: { slug: 'dhaka-threads', displayName: 'Dhaka Threads' },
            catalog: { active: 0, visible: 0 },
            currency: 'BDT',
          },
        ],
        'GET /businesses/101/storefront/payments': () => [200, settings],
        'PUT /businesses/101/storefront/payments': ({ body }) => {
          saved.push(body);
          return [200, { ...settings, methods: body.methods }];
        },
      },
    });
    const user = userEvent.setup();
    renderRoute('/app/101/storefront');
    await user.click(await screen.findByRole('tab', { name: 'Payments' }));
    expect(await screen.findByText('Check availability')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Accept bKash' }));
    await user.type(screen.getByLabelText('Account holder’s name'), 'Elora Store');
    await user.type(screen.getByLabelText('Receiving number'), '01712345678');
    const preview = screen.getByRole('list', { name: 'Checkout preview' });
    expect(preview).toHaveTextContent('01712345678');
    await click(user, 'Save payment settings');
    const dialog = await screen.findByRole('dialog', { name: 'Check the receiving numbers' });
    expect(saved).toEqual([]);
    expect(dialog).toHaveTextContent('01712345678');
    await user.click(within(dialog).getByRole('button', { name: /numbers are right/ }));
    await waitFor(() => expect(saved).toHaveLength(1));
    // Providers nobody touched are not sent.
    expect(saved[0].methods.map((m) => m.code)).toEqual(['bkash']);
  });
});
