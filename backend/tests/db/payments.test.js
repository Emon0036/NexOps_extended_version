import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STRONG_PASSWORD, browser, buildDbApp } from './authClient.js';
import {
  createTestPool,
  freshMigratedDatabase,
  resetTestDatabase,
  uniqueEmail,
} from './testDatabase.js';

// Manual mobile wallet payments: settings, checkout, owner verification, rejection and new
// details, stock, tenant isolation and races. Synthetic data; no provider is ever contacted.

let pool;
let app;
let guest;
const users = {};
const clients = {};
const biz = {};
const store = {};
const api = (path) => `/api/v1${path}`;
let seq = 0;
const newKey = () => `pay-key-${Date.now()}-${(seq += 1)}-abcdef`;
const txn = () => `BK${String((seq += 1)).padStart(8, '0')}`;
const demoTxn = () => `DEMO-${String((seq += 1)).padStart(10, '0')}`;

async function register(name) {
  const client = await browser(app);
  users[name] = uniqueEmail(name);
  const res = await client.post(api('/auth/register'), {
    name,
    email: users[name],
    password: STRONG_PASSWORD,
  });
  expect(res.status).toBe(201);
  const login = await client.post(api('/auth/login'), {
    email: users[name],
    password: STRONG_PASSWORD,
  });
  expect(login.status).toBe(200);
  clients[name] = client;
}

async function addMember(ownerName, businessId, name, role) {
  const invited = await clients[ownerName].post(api(`/businesses/${businessId}/members`), {
    email: users[name],
    role,
  });
  expect(invited.status, JSON.stringify(invited.body)).toBeLessThan(300);
  const { body } = await clients[name].get(api('/invitations'));
  const accepted = await clients[name].post(api(`/invitations/${body.invitations[0].id}/accept`));
  expect(accepted.status).toBeLessThan(300);
}

async function setUpStore(ownerName, name, slug) {
  const owner = clients[ownerName];
  const id = (await owner.post(api('/businesses'), { name })).body.business.id;
  const created = await owner.post(api(`/businesses/${id}/products`), {
    name: `${name} Perfume`,
    sku: `${slug}-P1`.toUpperCase(),
    price: '1000',
    stockQty: 50,
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const productId = created.body.product.id;
  const shown = await owner.patch(api(`/businesses/${id}/storefront/products/${productId}`), {
    visible: true,
  });
  const saved = await owner.put(api(`/businesses/${id}/storefront`), {
    slug,
    accentColor: '#603547',
    deliveryOptions: [{ label: 'Inside Dhaka', fee: '80', eta: '1–2 days' }],
    aiChatEnabled: false,
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
  const published = await owner.patch(api(`/businesses/${id}/storefront/status`), {
    status: 'published',
  });
  return {
    id,
    slug,
    productId,
    productSlug: shown.body.product.slug,
    option: published.body.storefront.deliveryOptions[0].id,
  };
}

const wallet = (over = {}) => ({
  code: 'bkash',
  name: 'bKash',
  enabled: true,
  demo: false,
  accountName: 'Elora Store',
  accountNumber: '01712345678',
  accountType: 'personal',
  instructions: 'Use Send Money.',
  position: 1,
  ...over,
});
const saveMethods = (client, businessId, methods, cod = {}) =>
  client.put(api(`/businesses/${businessId}/storefront/payments`), {
    cod: { enabled: true, note: null, position: 0, ...cod },
    methods,
  });
const standardMethods = () => [
  wallet(),
  wallet({ code: 'nagad', name: 'Nagad', demo: true, accountName: null, accountNumber: null }),
  wallet({ code: 'rocket', name: 'Rocket', enabled: false, accountNumber: '017123456781' }),
];

const body = (s, over = {}) => ({
  requestKey: newKey(),
  items: [{ slug: s.productSlug, quantity: 1 }],
  deliveryOptionId: s.option,
  contact: { name: 'Nusrat Jahan', phone: '01711000111', email: 'nusrat@example.test' },
  address: { line: 'House 12, Road 5', city: 'Dhaka', area: 'Dhanmondi' },
  expectedTotal: '1080',
  payment: { method: 'bkash', senderNumber: '+880 1811-000222', transactionId: txn() },
  ...over,
});
const place = (s, over) => guest.post(api(`/storefronts/${s.slug}/orders`), body(s, over));
const track = (s, token) => guest.post(api(`/storefronts/${s.slug}/orders/track`), { token });
const resubmit = (s, token, payment) =>
  guest.post(api(`/storefronts/${s.slug}/orders/payment`), { token, payment });
const review = (client, businessId, orderId, paymentId, decision, extra = {}) =>
  client.post(api(`/businesses/${businessId}/orders/${orderId}/payments/${paymentId}/review`), {
    decision,
    ...extra,
  });

async function stock(s) {
  const [[row]] = await pool.execute('SELECT stock_qty FROM products WHERE id = ?', [s.productId]);
  return Number(row.stock_qty);
}
/** Places a wallet order and returns what the owner sees. */
async function placed(s, over) {
  const res = await place(s, over);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const [[row]] = await pool.execute('SELECT id FROM orders WHERE order_number = ?', [
    res.body.order.orderNumber,
  ]);
  const id = String(row.id);
  const seen = await clients.eloraOwner.get(api(`/businesses/${s.id}/orders/${id}`));
  return { id, token: res.body.tracking.token, public: res.body.order, order: seen.body.order };
}
const issue = (res, path) => res.body.error.details?.issues?.find((i) => i.path === path)?.message;

beforeAll(async () => {
  pool = createTestPool();
  await freshMigratedDatabase(pool);
  ({ app } = buildDbApp(pool, {
    overrides: { CHECKOUT_ORDERS_PER_10_MIN: '1000' },
  }));
  for (const name of ['eloraOwner', 'eloraManager', 'eloraAgent', 'nokshaOwner'])
    await register(name);
  guest = await browser(app);
  store.elora = await setUpStore('eloraOwner', 'Elora', 'elora');
  store.noksha = await setUpStore('nokshaOwner', 'Noksha', 'noksha');
  biz.elora = store.elora.id;
  await addMember('eloraOwner', biz.elora, 'eloraManager', 'manager');
  await addMember('eloraOwner', biz.elora, 'eloraAgent', 'agent');
  const saved = await saveMethods(clients.eloraOwner, biz.elora, standardMethods());
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
}, 60_000);

afterAll(async () => {
  await resetTestDatabase(pool);
  await pool.end();
});

describe('payment settings', () => {
  it('lets only an owner change them and only an owner or manager read the numbers', async () => {
    const path = api(`/businesses/${biz.elora}/storefront/payments`);
    expect((await clients.eloraManager.get(path)).status).toBe(200);
    expect((await clients.eloraAgent.get(path)).status).toBe(403);
    expect((await saveMethods(clients.eloraManager, biz.elora, [])).status).toBe(403);
    expect((await saveMethods(clients.nokshaOwner, biz.elora, [])).status).toBe(404);
    expect((await clients.nokshaOwner.get(path)).status).toBe(404);
  });

  it('checks the receiving account, refuses an ended service, and adds custom wallets', async () => {
    const owner = clients.nokshaOwner;
    const bad = await saveMethods(owner, store.noksha.id, [
      wallet({ accountNumber: '12345', accountName: null }),
    ]);
    expect(bad.status).toBe(400);
    expect(issue(bad, 'methods.0.accountNumber')).toMatch(/11-digit/);
    expect(issue(bad, 'methods.0.accountName')).toBeTruthy();
    const closed = await saveMethods(owner, store.noksha.id, [
      wallet({ code: 'surecash', name: 'SureCash' }),
    ]);
    expect(issue(closed, 'methods.0.enabled')).toMatch(/RupaliCash/);

    const ok = await saveMethods(owner, store.noksha.id, [
      wallet({ code: null, name: 'Village Wallet' }),
      wallet({ name: 'Renamed bKash', position: 0 }),
    ]);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.methods.map((m) => m.name)).toEqual(['bKash', 'Village Wallet']);
    expect(ok.body.methods[1].code).toMatch(/^custom-[a-z0-9]{8}$/);
    // Saving the general store form does not touch what the Payments tab saved.
    await saveMethods(owner, store.noksha.id, [wallet()], { note: 'Exact change please' });
    const general = await owner.put(api(`/businesses/${store.noksha.id}/storefront`), {
      slug: 'noksha',
      accentColor: '#603547',
      deliveryOptions: [{ label: 'Inside Dhaka', fee: '80' }],
      aiChatEnabled: false,
    });
    expect(general.status, JSON.stringify(general.body)).toBe(200);
    store.noksha.option = general.body.storefront.deliveryOptions[0].id;
    const after = await owner.get(api(`/businesses/${store.noksha.id}/storefront/payments`));
    expect(after.body.cod).toMatchObject({ enabled: true, note: 'Exact change please' });
    expect(after.body.methods).toHaveLength(1);
  });

  it('shows shoppers only enabled methods, and never the real account in demo mode', async () => {
    await saveMethods(clients.eloraOwner, biz.elora, [
      ...standardMethods().slice(0, 1),
      wallet({ code: 'nagad', name: 'Nagad', demo: true, accountNumber: '01799999999' }),
      standardMethods()[2],
    ]);
    const res = await guest.get(api('/storefronts/elora'));
    const { wallets, online } = res.body.store.payment;
    expect(wallets.map((w) => w.code)).toEqual(['bkash', 'nagad']);
    expect(wallets[1]).toMatchObject({ demo: true, accountNumber: '01000000000' });
    expect(JSON.stringify(res.body)).not.toContain('01799999999');
    expect(online).toEqual({ enabled: false });
  });
});

describe('checkout with a wallet', () => {
  it('places an unpaid order under review, and never marks it paid', async () => {
    const before = await stock(store.elora);
    const o = await placed(store.elora);
    expect(await stock(store.elora)).toBe(before - 1);
    expect(o.public).toMatchObject({
      status: 'pending',
      paymentStatus: 'pending',
      paymentMethod: 'bkash',
      total: '1080.00',
      payment: { status: 'under_review', name: 'bKash', canResubmit: false },
    });
    // The public page shows enough to recognise the payment, not the whole of it.
    expect(JSON.stringify(o.public)).not.toContain('01811000222');
    expect(JSON.stringify(o.public)).not.toContain(o.order.payments[0].transactionId);
    expect(o.order.payments).toHaveLength(1);
    expect(o.order.payments[0]).toMatchObject({
      senderNumber: '01811000222',
      receiverNumber: '01712345678',
      amount: '1080.00',
      status: 'under_review',
      demo: false,
    });
  });

  it('refuses a bad sender, a bad transaction ID, a missing email and secrets', async () => {
    const pay = (over) => ({
      payment: { method: 'bkash', senderNumber: '01811000222', transactionId: txn(), ...over },
    });
    const count = async () => Number((await pool.execute('SELECT COUNT(*) n FROM orders'))[0][0].n);
    const before = await count();
    const sender = await place(store.elora, pay({ senderNumber: '01211000222' }));
    expect(sender.status).toBe(400);
    expect(issue(sender, 'payment.senderNumber')).toBeTruthy();
    const id = await place(store.elora, pay({ transactionId: 'AB-1' }));
    expect(issue(id, 'payment.transactionId')).toBeTruthy();
    const demoId = await place(store.elora, pay({ transactionId: demoTxn() }));
    expect(issue(demoId, 'payment.transactionId')).toBeTruthy();
    const contact = { name: 'Nusrat', phone: '01711000111' };
    const noEmail = await place(store.elora, { contact });
    expect(issue(noEmail, 'contact.email')).toMatch(/email/i);
    for (const secret of ['pin', 'otp', 'password', 'cvv'])
      expect((await place(store.elora, pay({ [secret]: '1234' }))).status).toBe(400);
    expect(await count()).toBe(before);
  });

  it('refuses a disabled method, an unknown one, and a wrong total', async () => {
    for (const method of ['rocket', 'upay']) {
      const res = await place(store.elora, {
        payment: { method, senderNumber: '01811000222', transactionId: '1234567890' },
      });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
    }
    const cheap = await place(store.elora, { expectedTotal: '1' });
    expect(cheap.status).toBe(409);
  });

  it('accepts a transaction ID once per store, and keeps no half-made order', async () => {
    const payment = { method: 'bkash', senderNumber: '01811000222', transactionId: txn() };
    await placed(store.elora, { payment });
    const before = await stock(store.elora);
    const again = await place(store.elora, { payment });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('DUPLICATE_TRANSACTION');
    expect(await stock(store.elora)).toBe(before);
    const shared = { method: 'bkash', senderNumber: '01811000222', transactionId: txn() };
    const race = await Promise.all([1, 2, 3].map(() => place(store.elora, { payment: shared })));
    expect(race.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await stock(store.elora)).toBe(before - 1);
    // Another store has its own books.
    expect((await place(store.noksha, { payment })).status).toBe(201);
  });

  it('makes one order from a repeated submission', async () => {
    const request = body(store.elora);
    const path = api(`/storefronts/elora/orders`);
    const before = await stock(store.elora);
    const [a, b] = await Promise.all([guest.post(path, request), guest.post(path, request)]);
    const c = await guest.post(path, request);
    const numbers = [a, b, c].filter((r) => r.status < 300).map((r) => r.body.order.orderNumber);
    expect(new Set(numbers).size).toBe(1);
    expect(await stock(store.elora)).toBe(before - 1);
  });

  it('keeps cash on delivery as it was, and lets a store take wallets only', async () => {
    const cash = await place(store.elora, { payment: undefined });
    expect(cash.status).toBe(201);
    expect(cash.body.order).toMatchObject({ paymentMethod: 'COD', payment: null });
    await saveMethods(clients.eloraOwner, biz.elora, standardMethods(), { enabled: false });
    expect((await place(store.elora, { payment: { method: 'COD' } })).status).toBe(409);
    expect((await place(store.elora)).status).toBe(201);
    await saveMethods(clients.eloraOwner, biz.elora, standardMethods());
  });
});

describe('owner verification', () => {
  it('verifies, confirms the order once, and takes no more stock', async () => {
    const o = await placed(store.elora);
    const before = await stock(store.elora);
    const [{ id: paymentId }] = o.order.payments;
    // Confirming around the check is not possible.
    const around = await clients.eloraOwner.patch(
      api(`/businesses/${biz.elora}/orders/${o.id}/status`),
      { status: 'confirmed' },
    );
    expect(around.body.error.code).toBe('PAYMENT_NOT_VERIFIED');
    const markPaid = await clients.eloraManager.patch(
      api(`/businesses/${biz.elora}/orders/${o.id}/payment-status`),
      { paymentStatus: 'paid' },
    );
    expect(markPaid.body.error.code).toBe('PAYMENT_NEEDS_REVIEW');

    const results = await Promise.all(
      [1, 2].map(() => review(clients.eloraOwner, biz.elora, o.id, paymentId, 'verified')),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const { order } = results[0].body;
    expect(order).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(order.payments[0]).toMatchObject({ status: 'verified', reviewedBy: 'eloraOwner' });
    expect(await stock(store.elora)).toBe(before);
    const [queued] = await pool.execute(
      "SELECT event_key FROM order_notifications WHERE order_id = ? AND event_key = 'status:confirmed'",
      [o.id],
    );
    expect(queued.length).toBeLessThanOrEqual(1);
    const [audit] = await pool.execute(
      "SELECT safe_metadata FROM audit_logs WHERE action = 'order.payment_verified' AND resource_id = ?",
      [o.id],
    );
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain('01811000222');
    const late = await review(clients.eloraOwner, biz.elora, o.id, paymentId, 'rejected', {
      reason: 'Changed my mind',
    });
    expect(late.body.error.code).toBe('PAYMENT_ALREADY_REVIEWED');
  });

  it('lets exactly one of two opposite decisions win', async () => {
    const o = await placed(store.elora);
    const [{ id }] = o.order.payments;
    const [yes, no] = await Promise.all([
      review(clients.eloraOwner, biz.elora, o.id, id, 'verified'),
      review(clients.eloraOwner, biz.elora, o.id, id, 'rejected', { reason: 'Not received' }),
    ]);
    expect([yes.status, no.status].sort()).toEqual([200, 409]);
  });

  it('is refused for managers, agents and other businesses', async () => {
    const o = await placed(store.elora);
    const [{ id }] = o.order.payments;
    for (const name of ['eloraManager', 'eloraAgent'])
      expect((await review(clients[name], biz.elora, o.id, id, 'verified')).status).toBe(403);
    expect((await review(clients.nokshaOwner, biz.elora, o.id, id, 'verified')).status).toBe(404);
    expect((await review(clients.nokshaOwner, store.noksha.id, o.id, id, 'verified')).status).toBe(
      404,
    );
    const agent = await clients.eloraAgent.get(api(`/businesses/${biz.elora}/orders/${o.id}`));
    expect(JSON.stringify(agent.body)).not.toContain('01811000222');
    expect(JSON.stringify(agent.body)).not.toContain(o.order.payments[0].transactionId);
  });

  it('rejects with a reason, takes new details once, keeps history and stock', async () => {
    const o = await placed(store.elora);
    const before = await stock(store.elora);
    const first = o.order.payments[0];
    const silent = await review(clients.eloraOwner, biz.elora, o.id, first.id, 'rejected');
    expect(silent.status).toBe(400);
    const rejected = await review(clients.eloraOwner, biz.elora, o.id, first.id, 'rejected', {
      reason: 'No payment with this ID arrived.',
    });
    expect(rejected.body.order).toMatchObject({ status: 'pending', paymentStatus: 'pending' });
    const seen = await track(store.elora, o.token);
    expect(seen.body.order.payment).toMatchObject({
      status: 'rejected',
      reason: 'No payment with this ID arrived.',
      canResubmit: true,
    });
    const payment = { method: 'bkash', senderNumber: '01811000222', transactionId: txn() };
    const [a, b] = await Promise.all([
      resubmit(store.elora, o.token, payment),
      resubmit(store.elora, o.token, payment),
    ]);
    expect([a.status, b.status], JSON.stringify([a.body, b.body])).toEqual([200, 200]);
    expect(a.body.order.payment.status).toBe('under_review');
    const detail = await clients.eloraOwner.get(api(`/businesses/${biz.elora}/orders/${o.id}`));
    expect(detail.body.order.payments.map((p) => p.status)).toEqual(['under_review', 'rejected']);
    // The old attempt can no longer be decided.
    const old = await review(clients.eloraOwner, biz.elora, o.id, first.id, 'verified');
    expect(old.body.error.code).toBe('PAYMENT_REPLACED');
    expect(await stock(store.elora)).toBe(before);
    const ok = await review(
      clients.eloraOwner,
      biz.elora,
      o.id,
      detail.body.order.payments[0].id,
      'verified',
    );
    expect(ok.body.order.status).toBe('confirmed');
    expect((await resubmit(store.elora, o.token, payment)).status).toBe(409);
  });

  it('does not take new details when the owner closed the order to them, or for a bad link', async () => {
    const o = await placed(store.elora);
    await review(clients.eloraOwner, biz.elora, o.id, o.order.payments[0].id, 'rejected', {
      reason: 'Please contact us.',
      allowResubmit: false,
    });
    const payment = { method: 'bkash', senderNumber: '01811000222', transactionId: txn() };
    const res = await resubmit(store.elora, o.token, payment);
    expect(res.body.error.code).toBe('PAYMENT_RESUBMIT_CLOSED');
    expect((await resubmit(store.elora, 'x'.repeat(43), payment)).status).toBe(404);
    expect((await resubmit(store.noksha, o.token, payment)).status).toBe(404);
  });

  it('gives stock back once when the order is cancelled, and closes the payment', async () => {
    const before = await stock(store.elora);
    const o = await placed(store.elora);
    const cancel = () =>
      clients.eloraOwner.patch(api(`/businesses/${biz.elora}/orders/${o.id}/status`), {
        status: 'cancelled',
      });
    await Promise.all([cancel(), cancel()]);
    expect(await stock(store.elora)).toBe(before);
    const detail = await clients.eloraOwner.get(api(`/businesses/${biz.elora}/orders/${o.id}`));
    expect(detail.body.order.payments[0]).toMatchObject({ status: 'rejected', canResubmit: false });
    const late = await review(
      clients.eloraOwner,
      biz.elora,
      o.id,
      o.order.payments[0].id,
      'verified',
    );
    expect(late.status).toBe(409);
  });

  it('filters the order list by verification and counts what is waiting', async () => {
    const o = await placed(store.elora);
    const list = async (verification) =>
      (
        await clients.eloraOwner.get(
          api(`/businesses/${biz.elora}/orders?verification=${verification}`),
        )
      ).body.items;
    expect((await list('awaiting')).map((x) => x.id)).toContain(o.id);
    expect((await list('awaiting')).every((x) => x.verification === 'under_review')).toBe(true);
    expect((await list('verified')).every((x) => x.verification === 'verified')).toBe(true);
    expect((await list('rejected')).length).toBeGreaterThan(0);
    expect(await list('refunded')).toEqual([]);
  });

  it('marks a verified payment refunded with the recorded refund', async () => {
    const o = await placed(store.elora);
    await review(clients.eloraOwner, biz.elora, o.id, o.order.payments[0].id, 'verified');
    const path = api(`/businesses/${biz.elora}/orders/${o.id}`);
    await clients.eloraOwner.patch(`${path}/status`, { status: 'cancelled' });
    const res = await clients.eloraOwner.patch(`${path}/payment-status`, {
      paymentStatus: 'refunded',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.order.payments[0].status).toBe('refunded');
  });
});

describe('demo payments', () => {
  it('works end to end, is labelled, and never counts as revenue', async () => {
    const overview = async () =>
      (await clients.eloraOwner.get(api(`/businesses/${biz.elora}/overview`))).body;
    const before = await overview();
    const real = await place(store.elora, {
      payment: { method: 'nagad', senderNumber: '01811000222', transactionId: txn() },
    });
    expect(issue(real, 'payment.transactionId')).toMatch(/demo/i);
    const o = await placed(store.elora, {
      payment: { method: 'nagad', senderNumber: '01000000001', transactionId: demoTxn() },
    });
    expect(o.public).toMatchObject({ demo: true, payment: { demo: true } });
    expect(o.order.demo).toBe(true);
    const ok = await review(
      clients.eloraOwner,
      biz.elora,
      o.id,
      o.order.payments[0].id,
      'verified',
    );
    expect(ok.body.order).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    const after = await overview();
    const money = (v) => JSON.stringify(v).match(/"(?:revenue|sales|collected|value)":"[^"]*"/g);
    expect(money(after)).toEqual(money(before));
  });

  it('cannot turn a demo order into a real one', async () => {
    const o = await placed(store.elora, {
      payment: { method: 'nagad', senderNumber: '01000000001', transactionId: demoTxn() },
    });
    await review(clients.eloraOwner, biz.elora, o.id, o.order.payments[0].id, 'rejected', {
      reason: 'Try again',
    });
    const res = await resubmit(store.elora, o.token, {
      method: 'bkash',
      senderNumber: '01811000222',
      transactionId: txn(),
    });
    expect(res.body.error.code).toBe('PAYMENT_METHOD_UNAVAILABLE');
  });
});
