import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  queueDailySummaries,
  queueStockDigests,
  sendDueNotifications,
} from '../../src/modules/operations/notifications.service.js';
import { createMemoryMailer } from '../../src/shared/mail/mailer.js';
import { STRONG_PASSWORD, browser, buildDbApp } from './authClient.js';
import {
  createTestPool,
  freshMigratedDatabase,
  resetTestDatabase,
  uniqueEmail,
} from './testDatabase.js';

// Transactional email end to end against the isolated database: order emails for guests, payment
// rejection, staff recovery, store settings, the contact form, retries. Email stays in memory.

let pool;
let app;
let config;
let mailer;
let owner;
let guest;
const ownerEmail = uniqueEmail('mail-owner');
const store = {};
const api = (path) => `/api/v1${path}`;
const biz = (path) => api(`/businesses/${store.id}${path}`);
const shop = (path) => api(`/storefronts/mail-shop${path}`);
const NEW_PASSWORD = 'another good phrase';
let seq = 0;

const send = (options = {}) =>
  sendDueNotifications({ db: pool, config, mailer, logger: null, limit: 200, ...options });
const mailsTo = (to) => mailer.messages.filter((m) => m.to === to);
const tokenIn = (mail, page = '') =>
  new RegExp(`${page}#(?:token=)?([A-Za-z0-9_-]{43})`).exec(mail?.text ?? '')?.[1];
const ok = (res, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body;
};
/** Recovery answers before its email is sent, so the tests wait for it. */
async function until(find) {
  for (let i = 0; i < 100; i += 1) {
    const found = find();
    if (found) return found;
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
  }
  throw new Error('no email arrived');
}
/** A new client each time: one visitor's rate limit must not decide another test. */
const fresh = () => buildDbApp(pool, { mailer }).app;

async function order({ email = uniqueEmail('buyer'), wallet = true } = {}) {
  seq += 1;
  const body = ok(
    await guest.post(shop('/orders'), {
      requestKey: `mail-key-${Date.now()}-${seq}-abcdef`,
      items: [{ slug: store.slug, quantity: 1 }],
      deliveryOptionId: store.option,
      contact: { name: 'Nusrat Jahan', phone: '01711000111', email },
      address: { line: 'House 12, Road 5', city: 'Dhaka', area: 'Dhanmondi' },
      expectedTotal: '1080',
      ...(wallet
        ? {
            payment: {
              method: 'bkash',
              senderNumber: '01811000222',
              transactionId: `BKX${String(seq).padStart(7, '0')}`,
            },
          }
        : {}),
    }),
    201,
  );
  const [[row]] = await pool.execute('SELECT id FROM orders WHERE order_number = ?', [
    body.order.orderNumber,
  ]);
  const id = String(row.id);
  const seen = ok(await owner.get(biz(`/orders/${id}`)));
  return {
    id,
    email,
    number: body.order.orderNumber,
    paymentId: seen.order.payments[0]?.id,
  };
}
const review = (o, body) => owner.post(biz(`/orders/${o.id}/payments/${o.paymentId}/review`), body);
const rows = async (o) => {
  const [list] = await pool.execute(
    'SELECT event_key, state, outcome FROM order_notifications WHERE order_id = ? ORDER BY id',
    [o.id],
  );
  return list.map((r) => `${r.event_key.replace(/\d+/, 'N')} ${r.state} ${r.outcome ?? ''}`.trim());
};
const settings = async () => ok(await owner.get(biz('/email-settings')));
const saveChoices = async (choices, extra = {}) => {
  const now = await settings();
  return ok(
    await owner.put(biz('/email-settings'), {
      language: 'en',
      footerNote: null,
      choices: { ...now.choices, ...choices },
      ...extra,
    }),
  );
};

beforeAll(async () => {
  pool = createTestPool();
  await freshMigratedDatabase(pool);
  mailer = createMemoryMailer();
  ({ app, config } = buildDbApp(pool, {
    mailer,
    overrides: { CHECKOUT_ORDERS_PER_10_MIN: '1000' },
  }));
  owner = await browser(app);
  guest = await browser(app);
  ok(
    await owner.post(api('/auth/register'), {
      name: 'Mail Owner',
      email: ownerEmail,
      password: STRONG_PASSWORD,
    }),
    201,
  );
  store.id = ok(await owner.post(api('/businesses'), { name: 'Mail Shop' }), 201).business.id;
  const { product } = ok(
    await owner.post(biz('/products'), {
      name: 'Rose <b>Oud</b>',
      sku: 'MAIL-1',
      price: '1000',
      stockQty: 100,
      lowStockAt: 3,
    }),
    201,
  );
  store.productId = product.id;
  store.slug = ok(
    await owner.patch(biz(`/storefront/products/${product.id}`), { visible: true }),
  ).product.slug;
  ok(
    await owner.put(biz('/storefront'), {
      slug: 'mail-shop',
      accentColor: '#603547',
      contactEmail: 'help@mail-shop.test',
      deliveryOptions: [{ label: 'Inside Dhaka', fee: '80' }],
      aiChatEnabled: false,
    }),
  );
  store.option = ok(
    await owner.patch(biz('/storefront/status'), { status: 'published' }),
  ).storefront.deliveryOptions[0].id;
  ok(
    await owner.put(biz('/storefront/payments'), {
      cod: { enabled: true, note: null, position: 0 },
      methods: [
        {
          code: 'bkash',
          name: 'bKash',
          enabled: true,
          demo: false,
          accountName: 'Mail Shop',
          accountNumber: '01712345678',
          accountType: 'personal',
          instructions: null,
          position: 1,
        },
      ],
    }),
  );
}, 60_000);

beforeEach(async () => {
  await send();
  mailer.messages.length = 0;
});

afterAll(async () => {
  await resetTestDatabase(pool);
  await pool.end();
});

describe('staff accounts', () => {
  it('confirms the address once; store alerts wait until then', async () => {
    const before = await order();
    await send();
    expect(await rows(before)).toContain('owner:payment:N skipped OWNER_NOT_CONFIRMED');
    expect(ok(await owner.get(api('/auth/email')))).toEqual({ confirmed: false, available: true });
    expect(ok(await owner.post(api('/auth/email/resend'), {}))).toEqual({ sent: true });
    const token = tokenIn(mailsTo(ownerEmail).at(-1), 'verify-email');
    const visitor = await browser(app);
    ok(await visitor.post(api('/auth/email/verify'), { token }), 204);
    expect((await visitor.post(api('/auth/email/verify'), { token })).body.error.code).toBe(
      'INVALID_TOKEN',
    );
    expect(mailsTo(ownerEmail).at(-1).subject).toBe('Welcome to NexOps AI');

    const after = await order();
    await send();
    expect(await rows(after)).toContain('owner:payment:N sent');
    const alert = mailsTo(ownerEmail).at(-1);
    expect(alert.subject).toBe(`Check a payment for order ${after.number}`);
    expect(alert.text).not.toMatch(/01811000222|BKX|House 12/);
  });

  it('confirms a changed email again, ends old links and tells the old address', async () => {
    const [first, second, third] = ['first', 'second', 'third'].map((n) => uniqueEmail(n));
    const user = await browser(fresh());
    const details = { name: 'Mover', email: first, password: STRONG_PASSWORD };
    ok(await user.post(api('/auth/register'), details), 201);
    const verifyMail = (to) =>
      until(() => mailsTo(to).find((m) => m.subject.startsWith('Confirm your email')));
    const oldToken = tokenIn(await verifyMail(first), 'verify-email');
    const move = (email) =>
      user.patch(api('/auth/me'), { email, currentPassword: STRONG_PASSWORD });

    ok(await move(second));
    expect((await user.post(api('/auth/email/verify'), { token: oldToken })).status).toBe(400);
    const token = tokenIn(await verifyMail(second), 'verify-email');
    ok(await user.post(api('/auth/email/verify'), { token }), 204);
    expect(ok(await user.get(api('/auth/email'))).confirmed).toBe(true);
    // The first address was never confirmed, so it may be a stranger's: nothing is sent there.
    expect(mailsTo(first).map((m) => m.subject)).toEqual(['Confirm your email for NexOps AI']);

    ok(await move(third));
    expect(ok(await user.get(api('/auth/email'))).confirmed).toBe(false);
    const notice = await until(() => mailsTo(second).find((m) => /was changed/.test(m.subject)));
    expect(notice.text).toContain(third);
    await verifyMail(third);
  });

  it('resets a password once, signs out every device, and never says who has an account', async () => {
    const email = uniqueEmail('forgetful');
    const visitor = await browser(fresh());
    ok(
      await visitor.post(api('/auth/register'), {
        name: 'Forgetful',
        email,
        password: STRONG_PASSWORD,
      }),
      201,
    );
    const other = await browser(app);
    const known = await other.post(api('/auth/password/forgot'), { email });
    const unknown = await other.post(api('/auth/password/forgot'), {
      email: 'nobody@example.test',
    });
    expect([known.status, known.body]).toEqual([unknown.status, unknown.body]);
    const mail = await until(() => mailsTo(email).find((m) => /Reset your/.test(m.subject)));
    expect(mailsTo('nobody@example.test')).toEqual([]);
    const token = tokenIn(mail, 'reset-password');
    const [stored] = await pool.execute('SELECT HEX(token_hash) h FROM user_tokens');
    expect(JSON.stringify(stored)).not.toContain(token);

    const weak = await other.post(api('/auth/password/reset'), { token, password: 'short' });
    expect(weak.status).toBe(400);
    const both = await Promise.all(
      [1, 2].map(() => other.post(api('/auth/password/reset'), { token, password: NEW_PASSWORD })),
    );
    expect(both.map((r) => r.status).sort()).toEqual([204, 400]);
    expect((await visitor.get(api('/auth/me'))).status).toBe(401);
    const signIn = (password) => other.post(api('/auth/login'), { email, password });
    expect((await signIn(STRONG_PASSWORD)).status).toBe(401);
    expect((await signIn(NEW_PASSWORD)).status).toBe(200);
    expect(mailsTo(email).at(-1).subject).toBe('Your NexOps AI password was changed');
    expect(mailer.messages.map((m) => m.text).join()).not.toContain(NEW_PASSWORD);
  });

  it('refuses expired links, and an older link once a newer one was sent', async () => {
    const email = uniqueEmail('late');
    const visitor = await browser(fresh());
    ok(
      await visitor.post(api('/auth/register'), { name: 'Late', email, password: STRONG_PASSWORD }),
      201,
    );
    const ask = async (count) => {
      ok(await visitor.post(api('/auth/password/forgot'), { email }), 202);
      await until(() => mailsTo(email).filter((m) => /Reset your/.test(m.subject))[count - 1]);
      return tokenIn(mailsTo(email).at(-1), 'reset-password');
    };
    const first = await ask(1);
    const second = await ask(2);
    const use = (token) =>
      visitor.post(api('/auth/password/reset'), { token, password: NEW_PASSWORD });
    expect((await use(first)).status).toBe(400);
    await pool.execute(
      "UPDATE user_tokens SET expires_at = NOW(3) - INTERVAL 1 SECOND WHERE purpose = 'reset_password'",
    );
    expect((await use(second)).status).toBe(400);
  });

  it('keeps store accounts and staff accounts apart, even with the same address', async () => {
    const shopper = await browser(app);
    ok(
      await shopper.post(shop('/account/register'), {
        name: 'Same Person',
        email: ownerEmail,
        password: STRONG_PASSWORD,
      }),
      201,
    );
    const [[before]] = await pool.execute('SELECT password_hash h FROM users WHERE email = ?', [
      ownerEmail,
    ]);
    ok(await shopper.post(shop('/account/password/forgot'), { email: ownerEmail }), 202);
    const mail = await until(() =>
      mailsTo(ownerEmail).find((m) => /Reset your Mail Shop/.test(m.subject)),
    );
    const token = tokenIn(mail, 'account/reset');
    const staffRoute = await shopper.post(api('/auth/password/reset'), {
      token,
      password: NEW_PASSWORD,
    });
    expect(staffRoute.status).toBe(400);
    const reset = await shopper.post(shop('/account/password/reset'), {
      token,
      password: NEW_PASSWORD,
    });
    expect(reset.status).toBeLessThan(300);
    const [[after]] = await pool.execute('SELECT password_hash h FROM users WHERE email = ?', [
      ownerEmail,
    ]);
    expect(after.h).toBe(before.h);
  });
});

describe('order emails for guests', () => {
  it('sends a receipt, then a confirmation once the owner verifies', async () => {
    const o = await order();
    await send();
    const [receipt] = mailsTo(o.email);
    expect(receipt).toMatchObject({
      subject: `We received your order – #${o.number}`,
      fromName: 'Mail Shop',
      replyTo: 'help@mail-shop.test',
    });
    expect(receipt.text).toContain('Waiting for the store to check it');
    expect(receipt.html).toContain('Rose &lt;b&gt;Oud&lt;/b&gt;');
    ok(await review(o, { decision: 'verified' }));
    await Promise.all([send(), send()]);
    await send();
    expect(mailsTo(o.email).map((m) => m.subject)).toEqual([
      receipt.subject,
      `Your order has been confirmed – #${o.number}`,
    ]);
    const confirmation = mailsTo(o.email)[1];
    expect(confirmation.text).toContain('Payment status: Verified');
    expect(JSON.stringify(mailsTo(o.email))).not.toMatch(/01711000111|01811000222|House 12/);
    // The link opens this order without an account.
    const tracked = await guest.post(shop('/orders/track'), {
      token: tokenIn(confirmation, 'track'),
    });
    expect(ok(tracked).order.orderNumber).toBe(o.number);
  });

  it('explains a rejection and lets the buyer send new details from the email', async () => {
    const o = await order();
    ok(await review(o, { decision: 'rejected', reason: 'No such <payment>.' }));
    await send();
    const mail = mailsTo(o.email).find((m) => /could not verify/.test(m.subject));
    expect(mail.text).toContain('No such <payment>.');
    expect(mail.html).toContain('No such &lt;payment&gt;.');
    const token = tokenIn(mail, 'track');
    ok(
      await guest.post(shop('/orders/payment'), {
        token,
        payment: { method: 'bkash', senderNumber: '01811000222', transactionId: 'BKAGAIN001' },
      }),
    );
  });

  it('never blocks an order when email fails, then reports and retries it', async () => {
    const o = await order();
    const down = {
      enabled: true,
      async send() {
        throw Object.assign(new Error('x'), { code: 'MAIL_REFUSED', retryable: false });
      },
    };
    await send({ mailer: down });
    expect(await rows(o)).toContain('placed failed MAIL_REFUSED');
    ok(await review(o, { decision: 'verified' }));
    await pool.execute(
      "UPDATE order_notifications SET due_at = NOW(3) WHERE event_key = 'owner:failures'",
    );
    await sendDueNotifications({ db: pool, config, mailer, logger: null, limit: 200 });
    expect(mailsTo(ownerEmail).map((m) => m.subject)).toContain(
      'Some customer emails were not delivered',
    );
    const seen = await settings();
    const failed = seen.failed.find((f) => f.orderNumber === o.number && /received/.test(f.label));
    expect(failed.reason).toBe('MAIL_REFUSED');
    const after = ok(await owner.post(biz(`/email-settings/messages/${failed.id}/retry`), {}));
    expect(after.failed.map((f) => f.id)).not.toContain(failed.id);
    expect(mailsTo(o.email).at(-1).subject).toMatch(/We received/);
    const again = await owner.post(biz(`/email-settings/messages/${failed.id}/retry`), {});
    expect(again.status).toBe(404);
  });

  it('pauses when the provider asks, in order of importance', async () => {
    const o = await order();
    let calls = 0;
    const limited = {
      enabled: true,
      async send() {
        calls += 1;
        throw Object.assign(new Error('x'), {
          code: 'MAIL_RATE_LIMITED',
          retryable: true,
          retryAfter: 900,
        });
      },
    };
    await send({ mailer: limited });
    expect(calls).toBe(1);
    const [[row]] = await pool.execute(
      `SELECT event_key, TIMESTAMPDIFF(SECOND, NOW(3), due_at) wait FROM order_notifications
        WHERE order_id = ? AND outcome = 'MAIL_RATE_LIMITED'`,
      [o.id],
    );
    expect(row.event_key).toBe('placed');
    expect(Number(row.wait)).toBeGreaterThan(800);
  });
});

describe('store email settings', () => {
  it('turns store emails off, changes the language, and keeps other stores out', async () => {
    const saved = await saveChoices(
      { orderReceived: false },
      { language: 'bn', footerNote: 'Mail Shop, Dhaka' },
    );
    expect(saved).toMatchObject({ language: 'bn', choices: { orderReceived: false } });
    const o = await order({ wallet: false });
    ok(await owner.patch(biz(`/orders/${o.id}/status`), { status: 'confirmed' }));
    await send();
    expect(await rows(o)).toContain('placed skipped STORE_OFF');
    const [mail] = mailsTo(o.email);
    expect(mail.subject).toBe(`আপনার অর্ডার নিশ্চিত হয়েছে – #${o.number}`);
    expect(mail.text).toContain('Mail Shop, Dhaka');
    await saveChoices({ orderReceived: true });

    const stranger = await browser(fresh());
    ok(
      await stranger.post(api('/auth/register'), {
        name: 'Stranger',
        email: uniqueEmail('stranger'),
        password: STRONG_PASSWORD,
      }),
      201,
    );
    for (const res of [
      await stranger.get(biz('/email-settings')),
      await stranger.post(biz('/email-settings/test'), {}),
      await stranger.get(biz('/email-settings/preview?template=received')),
    ])
      expect(res.status).toBe(404);
    expect(JSON.stringify(await settings())).not.toMatch(/api.?key|no-reply@/i);
  });

  it('uses the owner’s sender name, reply address and words, and can go back', async () => {
    const put = (body) => owner.put(biz('/email-settings/texts'), body);
    const text = { template: 'confirmed', language: 'en', heading: null, message: null };
    await saveChoices({}, { senderName: 'Rose Corner', replyTo: 'orders@rose.test' });
    const saved = ok(await put({ ...text, subject: 'Yay {number}', message: 'Dear {name},\nbye' }));
    expect(saved).toMatchObject({ senderName: 'Rose Corner', replyTo: 'orders@rose.test' });
    expect(saved.texts.find((x) => x.code === 'confirmed').own).toEqual({
      en: { subject: 'Yay {number}', message: 'Dear {name},\nbye' },
    });
    const o = await order({ wallet: false });
    ok(await owner.patch(biz(`/orders/${o.id}/status`), { status: 'confirmed' }));
    await send();
    const mail = mailsTo(o.email).at(-1);
    expect(mail).toMatchObject({
      subject: `Yay ${o.number}`,
      fromName: 'Rose Corner',
      replyTo: 'orders@rose.test',
    });
    expect(mail.text).toContain('Dear Nusrat Jahan,\nbye');
    expect(mail.attachments[0].filename).toBe(`Invoice-${o.number}.pdf`);
    expect(mail.attachments[0].content.subarray(0, 5).toString()).toBe('%PDF-');

    for (const bad of [
      { ...text, subject: 'Hi {phone}' },
      { ...text, subject: 'Hi\r\nBcc: b@example.test' },
      { ...text, template: 'enquiry', subject: 'Hi {name}' },
      { ...text, template: 'owner_stock', subject: 'Hi' },
    ])
      expect((await put(bad)).status).toBe(400);
    const now = await settings();
    const badName = await owner.put(biz('/email-settings'), {
      language: 'en',
      footerNote: null,
      choices: now.choices,
      senderName: 'Bank <boss@bank.test>',
    });
    expect(badName.status).toBe(400);
    const stranger = await browser(fresh());
    expect((await stranger.put(biz('/email-settings/texts'), text)).status).toBe(401);

    const back = ok(await put({ ...text, subject: null }));
    expect(back.texts.find((x) => x.code === 'confirmed').own).toEqual({});
    await saveChoices({});
  });

  it('sends one summary of yesterday, in the morning, and only after a day with activity', async () => {
    const o = await order({ wallet: false });
    const at = (hour) => {
      const dhaka = new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);
      return new Date(Date.parse(`${dhaka}T${hour}:00:00+06:00`) + 24 * 3600_000);
    };
    await send();
    mailer.messages.length = 0;
    expect(await queueDailySummaries(pool, at('07'))).toBe(0);
    expect(await queueDailySummaries(pool, at('09'))).toBe(1);
    expect(await queueDailySummaries(pool, at('20'))).toBe(0);
    await send();
    const [mail, ...more] = mailsTo(ownerEmail);
    expect(more).toEqual([]);
    expect(mail.subject).toMatch(/^Mail Shop on .*: \d+ orders, ৳/);
    expect(mail.text).toContain('Rose <b>Oud</b>');
    expect(mail.text).not.toContain('Nusrat');
    expect(o.number).toBeTruthy();
    const later = new Date(at('09').getTime() + 24 * 3600_000);
    expect(await queueDailySummaries(pool, later)).toBe(0);
  });

  it('sends alerts to a new address only after that address agrees', async () => {
    const alerts = uniqueEmail('alerts');
    ok(await owner.post(biz('/email-settings/address'), { email: alerts }));
    const first = await order();
    await send();
    expect(mailsTo(alerts)).toHaveLength(1); // the request to confirm, nothing else
    expect(mailsTo(ownerEmail).map((m) => m.subject)).toContain(
      `Check a payment for order ${first.number}`,
    );
    const token = tokenIn(mailsTo(alerts)[0], 'confirm-address');
    ok(await guest.post(api('/email-address/confirm'), { token }));
    expect((await guest.post(api('/email-address/confirm'), { token })).status).toBe(400);
    const second = await order();
    await send();
    expect(mailsTo(alerts).at(-1).subject).toContain(second.number);
    ok(await owner.post(biz('/email-settings/address'), { email: null }));
  });

  it('sends a test to the person who asked, and previews without any real order', async () => {
    expect(ok(await owner.post(biz('/email-settings/test'), {}))).toMatchObject({ sent: true });
    expect(mailer.messages.map((m) => m.to)).toEqual([ownerEmail]);
    const shown = ok(await owner.get(biz('/email-settings/preview?template=confirmed')));
    expect(shown.html).toContain('NX-SAMPLE1234');
  });

  it('sends one stock digest a day, and only when the list changed', async () => {
    const setStock = (n) =>
      pool.execute('UPDATE products SET stock_qty = ? WHERE id = ?', [n, store.productId]);
    await setStock(2);
    expect(await queueStockDigests(pool, '2027-01-01')).toBe(1);
    expect(await queueStockDigests(pool, '2027-01-02')).toBe(0);
    await setStock(0);
    expect(await queueStockDigests(pool, '2027-01-01')).toBe(0);
    expect(await queueStockDigests(pool, '2027-01-02')).toBe(1);
    await send();
    expect(mailsTo(ownerEmail).at(-1).text).toContain('(MAIL-1)');
    await setStock(100);
  });
});

describe('contact form', () => {
  const write = (over = {}) =>
    guest.post(shop('/contact'), {
      name: 'Karim',
      email: 'karim@example.test',
      phone: '01711-000999',
      subject: 'Is it in stock?',
      orderNumber: null,
      message: 'Is the rose oud back in stock?',
      ...over,
    });

  it('stores one message, tells the owner with a safe Reply-To, and sends a plain receipt', async () => {
    ok(await write(), 202);
    ok(await write(), 202);
    await send();
    const [alert, ...more] = mailsTo(ownerEmail);
    expect(more).toEqual([]);
    expect(alert).toMatchObject({
      replyTo: 'karim@example.test',
      subject: 'New message from Karim: Is it in stock?',
    });
    const [receipt] = mailsTo('karim@example.test');
    // Anyone can type any address, so the receipt repeats none of the visitor's words.
    expect(JSON.stringify(receipt)).not.toMatch(/Karim|rose oud|Is it in stock/);

    const { messages } = ok(await owner.get(biz('/storefront/contact-messages')));
    expect(messages.filter((m) => m.email === 'karim@example.test')).toHaveLength(1);
    const replied = ok(
      await owner.post(biz(`/storefront/contact-messages/${messages[0].id}/reply`), {
        reply: 'Yes, since today.',
      }),
    );
    expect(replied.messages[0]).toMatchObject({
      status: 'done',
      replies: [{ text: 'Yes, since today.', delivery: 'sent' }],
    });
    expect(mailsTo('karim@example.test').at(-1)).toMatchObject({ subject: 'Re: Is it in stock?' });
  });

  it('refuses header tricks, a chosen recipient, and bots', async () => {
    expect((await write({ email: 'a@example.test\r\nBcc: b@example.test' })).status).toBe(400);
    expect((await write({ to: 'victim@example.test' })).status).toBe(400);
    ok(
      await write({ subject: 'Hi\r\nBcc: b@example.test', message: 'A different question.' }),
      202,
    );
    ok(await write({ website: 'http://spam.test', message: 'Buy cheap things now' }), 202);
    await send();
    const [alert, ...more] = mailsTo(ownerEmail);
    expect(more).toEqual([]);
    expect(alert.subject).not.toMatch(/[\r\n]/);
    expect(mailsTo('b@example.test')).toEqual([]);
  });
});
