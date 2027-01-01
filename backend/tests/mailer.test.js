import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMailer, createMemoryMailer } from '../src/shared/mail/mailer.js';
import { renderEmail } from '../src/modules/email/layout.js';
import { CHOICES, choiceFor, priorityOf } from '../src/modules/email/emailEvents.js';
import { PREVIEWS, samplePreview } from '../src/modules/email/samples.js';
import { emailMoney } from '../src/modules/email/templates.js';
import { testConfig } from './helpers.js';

// Transports and templates. Resend is a stub here: no test ever reaches the network.

const KEY = 're_test_only_key_0123456789';
const mail = {
  transport: 'resend',
  apiKey: KEY,
  from: 'store@example.test',
  fromName: 'NexOps AI',
};
const message = {
  to: 'buyer@example.test',
  subject: 'Hello',
  text: 'Plain',
  html: '<p>Rich</p>',
  replyTo: 'help@example.test',
  fromName: 'Elora',
};
const answer = (status, body, headers) => async () =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers });
const failure = async (fetch, options = {}) => {
  const mailer = createMailer(mail, null, { fetch, ...options });
  return mailer.send(message).then(
    () => null,
    (error) => error,
  );
};

describe('resend transport', () => {
  const capture = async (over) => {
    const calls = [];
    const mailer = createMailer(mail, null, {
      fetch: async (url, init) => {
        calls.push([url, init]);
        return new Response(JSON.stringify({ id: '49a3-id' }), { status: 200 });
      },
    });
    expect(await mailer.send({ ...message, ...over })).toEqual({ messageId: '49a3-id' });
    return calls[0];
  };

  it('posts one message over HTTPS with the key only in its header', async () => {
    const [url, init] = await capture({ tag: 'status' });
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe(`Bearer ${KEY}`);
    expect(init.body).not.toContain(KEY);
    expect(JSON.parse(init.body)).toEqual({
      from: '"Elora" <store@example.test>',
      to: ['buyer@example.test'],
      reply_to: 'help@example.test',
      subject: 'Hello',
      html: '<p>Rich</p>',
      text: 'Plain',
      tags: [{ name: 'kind', value: 'status' }],
    });
  });

  it('never lets a store name change the sending address', async () => {
    const [, init] = await capture({ fromName: 'Elora" <boss@bank.test>, "' });
    expect(JSON.parse(init.body).from).toBe('"Elora <boss@bank.test>, " <store@example.test>');
  });

  it('marks a repeat of the same email, but not one with a new link', async () => {
    const key = async (over) =>
      (await capture({ id: 'order-7', ...over }))[1].headers['Idempotency-Key'];
    const first = await key();
    expect(first).toMatch(/^order-7-[0-9a-f]{32}$/);
    expect(await key()).toBe(first);
    expect(await key({ text: 'Another link' })).not.toBe(first);
  });

  it.each([
    [429, 'rate_limit_exceeded', { 'retry-after': '40' }, 'MAIL_RATE_LIMITED', true, 40],
    [429, 'monthly_quota_exceeded', {}, 'MAIL_NO_CREDITS', true, 21600],
    [401, 'missing_api_key', {}, 'MAIL_NOT_AUTHORIZED', true, 1800],
    [403, 'suspended_api_key', {}, 'MAIL_NOT_AUTHORIZED', true, 1800],
    [403, 'validation_error', {}, 'MAIL_SENDER_NOT_VERIFIED', true, 1800],
    [409, 'concurrent_idempotent_requests', {}, 'MAIL_PROVIDER_DOWN', true, 0],
    [503, 'service_unavailable', {}, 'MAIL_PROVIDER_DOWN', true, 0],
    [422, 'invalid_parameter', {}, 'MAIL_REFUSED_INVALID_PARAMETER', false, 0],
  ])('reads %i %s as retryable or final', async (status, name, headers, code, retry, wait) => {
    const error = await failure(answer(status, { name, message: `to ${message.to}` }, headers));
    expect(error).toMatchObject({ code, retryable: retry, retryAfter: wait });
    expect(JSON.stringify([error.message, error])).not.toMatch(/buyer@|re_test/);
  });

  it('waits for the next day when the daily quota is used up', async () => {
    const error = await failure(answer(429, { name: 'daily_quota_exceeded' }));
    expect(error.code).toBe('MAIL_NO_CREDITS');
    expect(error.retryAfter).toBeGreaterThan(300);
    expect(error.retryAfter).toBeLessThanOrEqual(86_700);
  });

  it('recognises an invalid key that is reported as a 400', async () => {
    const error = await failure(
      answer(400, { name: 'validation_error', message: 'API key is invalid' }),
    );
    expect(error).toMatchObject({ code: 'MAIL_NOT_AUTHORIZED', retryable: true });
  });

  it('gives up on a silent provider and can be tried again', async () => {
    const silent = (url, { signal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    const error = await failure(silent, { timeoutMs: 20 });
    expect(error).toMatchObject({ code: 'MAIL_TIMEOUT', retryable: true });
    const offline = await failure(async () => {
      throw new TypeError('fetch failed');
    });
    expect(offline).toMatchObject({ code: 'MAIL_UNREACHABLE', retryable: true });
  });

  it('needs a key and a sender before the server starts', () => {
    expect(() => testConfig({ MAIL_TRANSPORT: 'resend' })).toThrow(
      /RESEND_API_KEY[\s\S]*MAIL_FROM/,
    );
    const config = testConfig({
      MAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: KEY,
      MAIL_FROM: 'store@example.test',
    });
    expect(config.mail).toMatchObject({ transport: 'resend', fromName: 'NexOps AI' });
    expect(() => testConfig({ MAIL_FROM_NAME: 'NexOps\r\nBcc: x@example.test' })).toThrow();
  });
});

describe('message safety', () => {
  it.each([
    [{ to: 'a@example.test\r\nBcc: b@example.test' }],
    [{ to: 'a@example.test, b@example.test' }],
    [{ to: 'Name <a@example.test>' }],
    [{ replyTo: 'a@example.test\nBcc: b@example.test' }],
    [{ subject: 'Hi\r\nBcc: b@example.test' }],
    [{ fromName: 'Shop\nBcc: b@example.test' }],
  ])('refuses %o', async (over) => {
    const mailer = createMemoryMailer();
    await expect(mailer.send({ ...message, ...over })).rejects.toMatchObject({ retryable: false });
    expect(mailer.messages).toEqual([]);
  });

  it('writes both versions to the local outbox, once for each id', async () => {
    const outboxDir = await mkdtemp(join(tmpdir(), 'nexops-mail-'));
    const mailer = createMailer({ ...mail, transport: 'outbox', outboxDir });
    const same = { ...message, id: 'order-1', date: new Date(0) };
    await mailer.send(same);
    await mailer.send(same);
    const files = await readdir(outboxDir);
    expect(files).toHaveLength(1);
    const eml = await readFile(join(outboxDir, files[0]), 'utf8');
    expect(eml).toContain('multipart/alternative');
    expect(eml).toContain('Reply-To: help@example.test');
    expect(eml).toMatch(/Plain[\s\S]*<p>Rich<\/p>/);
    await rm(outboxDir, { recursive: true });
  });

  it('escapes what people typed and links only to web addresses', () => {
    const { html } = renderEmail({
      lang: 'en',
      subject: '<b>x</b>',
      heading: '<script>alert(1)</script>',
      brand: {
        name: '"><img src=x>',
        accent: 'red;background:url(x)',
        logo: 'javascript:alert(1)',
      },
      blocks: [
        { type: 'text', text: '<a href="https://evil.test">x</a>' },
        { type: 'button', label: 'Go', url: 'javascript:alert(1)' },
      ],
      footer: ['<i>f</i>'],
    });
    expect(html).not.toMatch(/<script|<img src=x|javascript:|<a href|<i>f|url\(x\)/);
  });
});

describe('templates', () => {
  const brand = {
    name: 'Elora',
    accent: '#603547',
    logo: null,
    email: 'help@elora.test',
    phone: null,
  };

  it.each(Object.keys(PREVIEWS))(
    '%s has a subject, both versions and one button at most',
    (name) => {
      for (const lang of ['en', 'bn']) {
        const mailed = samplePreview(name, { ...brand, lang });
        expect(mailed.subject.length).toBeGreaterThan(5);
        expect(mailed.text.length).toBeGreaterThan(40);
        expect(mailed.html).toContain('<!doctype html>');
        expect(mailed.html.match(/<a /g)?.length ?? 0).toBeLessThanOrEqual(1);
        for (const part of [mailed.subject, mailed.html, mailed.text])
          expect(part).not.toMatch(/undefined|null|NaN|\{\w+\}|\[object/);
        if (lang === 'bn' && !name.startsWith('owner_'))
          expect(mailed.text).toMatch(/[\u0980-\u09ff]/);
      }
    },
  );

  it('keeps receipt and confirmation apart, and shows the whole price', () => {
    const received = samplePreview('received', { ...brand, lang: 'en' });
    expect(received.subject).toBe('We received your order – #NX-SAMPLE1234');
    expect(received.text).toContain('not a confirmation yet');
    const confirmed = samplePreview('confirmed', { ...brand, lang: 'en' });
    expect(confirmed.subject).toBe('Your order has been confirmed – #NX-SAMPLE1234');
    for (const part of ['৳4,100', '−৳200', '৳80', '৳3,980', 'bKash', 'Verified', 'Track order'])
      expect(confirmed.text).toContain(part);
    expect(emailMoney('1080.5', 'BDT', 'en')).toBe('৳1,080.50');
    expect(emailMoney('1080.00', 'BDT', 'bn')).toBe('৳১,০৮০');
  });

  it('never lets a store turn off security emails, and sends them first', () => {
    for (const key of ['staff:reset', 'account:reset', 'account:password_changed', 'notify:verify'])
      expect(choiceFor(key)).toBeNull();
    for (const key of Object.keys(CHOICES)) expect(typeof CHOICES[key]).toBe('boolean');
    const order = [
      'staff:reset',
      'account:verify',
      'placed',
      'payment:1:rejected',
      'status:shipped',
    ];
    const ranks = [...order, 'contact:owner', 'owner:stock'].map(priorityOf);
    expect(ranks).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
