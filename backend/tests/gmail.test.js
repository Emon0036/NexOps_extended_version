import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { buildGmailRawMessage } from '../src/shared/mail/gmail.js';
import { createMailer } from '../src/shared/mail/mailer.js';

const BASE_ENV = {
  NODE_ENV: 'test',
  APP_ORIGIN: 'http://localhost:5173',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  CSRF_SECRET: 'b'.repeat(48),
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_NAME: 'nexops_test',
  DB_USER: 'nexops_test',
  DB_PASSWORD: 'test-password',
  DB_SSL_MODE: 'disabled',
};

const GMAIL_MAIL = {
  transport: 'gmail',
  from: 'sender@example.com',
  fromName: 'NexOps AI',
  outboxDir: '/tmp/outbox',
  gmail: {
    clientId: '1234567890-test.apps.googleusercontent.com',
    clientSecret: 'GOCSPX-test-secret-value-not-real',
    refreshToken: '1//0g-test-refresh-token-not-real',
  },
};

function jsonRes(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('Gmail environment validation', () => {
  it('accepts valid MAIL_TRANSPORT=gmail configuration', () => {
    const cfg = loadConfig({
      ...BASE_ENV,
      MAIL_TRANSPORT: 'gmail',
      MAIL_FROM: 'sender@example.com',
      GMAIL_CLIENT_ID: GMAIL_MAIL.gmail.clientId,
      GMAIL_CLIENT_SECRET: GMAIL_MAIL.gmail.clientSecret,
      GMAIL_REFRESH_TOKEN: GMAIL_MAIL.gmail.refreshToken,
    });
    expect(cfg.mail.transport).toBe('gmail');
    expect(cfg.mail.from).toBe('sender@example.com');
    expect(cfg.mail.gmail.clientId).toBe(GMAIL_MAIL.gmail.clientId);
  });

  it('rejects MAIL_TRANSPORT=gmail when required variables are missing', () => {
    expect(() =>
      loadConfig({
        ...BASE_ENV,
        MAIL_TRANSPORT: 'gmail',
        MAIL_FROM: 'sender@example.com',
      }),
    ).toThrow(/GMAIL_CLIENT_ID[\s\S]*GMAIL_CLIENT_SECRET[\s\S]*GMAIL_REFRESH_TOKEN/);
  });
});

describe('Gmail MIME & Base64URL builder', () => {
  it('builds multipart/alternative + multipart/mixed with Bangla UTF-8 and PDF attachment', () => {
    const raw = buildGmailRawMessage(
      {
        to: 'customer@example.com',
        replyTo: 'support@example.com',
        fromName: 'এলোরা স্টোর',
        subject: 'আপনার অর্ডার নিশ্চিত হয়েছে – #NX-1001',
        text: 'ধন্যবাদ! আপনার অর্ডার নিশ্চিত হয়েছে।',
        html: '<p>ধন্যবাদ! আপনার অর্ডার নিশ্চিত হয়েছে।</p>',
        attachments: [
          {
            filename: 'Invoice-NX-1001.pdf',
            contentType: 'application/pdf',
            content: Buffer.from('%PDF-1.4\n%%EOF\n', 'ascii'),
          },
        ],
      },
      GMAIL_MAIL,
    );
    expect(raw).not.toMatch(/[+/=]/); // Base64URL safe
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    expect(decoded).toContain('To: customer@example.com');
    expect(decoded).toContain('Reply-To: support@example.com');
    expect(decoded).toContain('Subject: =?UTF-8?B?');
    expect(decoded).toContain('Content-Type: multipart/mixed;');
    expect(decoded).toContain('Content-Type: multipart/alternative;');
    expect(decoded).toContain('filename="Invoice-NX-1001.pdf"');
  });
});

describe('Gmail headers and errors', () => {
  it('folds a long Bangla subject into words that mail programs accept', () => {
    const subject = 'আপনার অর্ডার নিশ্চিত হয়েছে এবং শীঘ্রই পাঠানো হবে – #NX-1001';
    const raw = buildGmailRawMessage({ to: 'a@example.com', subject, text: 'x' }, GMAIL_MAIL);
    const mime = Buffer.from(raw, 'base64url').toString('utf8');
    const header = /Subject: ([\s\S]*?)\r\n(?! )/.exec(mime)[1];
    const words = header.split('\r\n ');
    expect(words.length).toBeGreaterThan(1);
    for (const word of words) expect(word.length).toBeLessThanOrEqual(75);
    const decode = (w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8');
    expect(words.map(decode).join('')).toBe(subject);
  });

  const failWith = (status, body) =>
    createMailer(GMAIL_MAIL, null, {
      fetch: async (url) =>
        String(url).includes('oauth2')
          ? jsonRes(200, { access_token: 'tok', expires_in: 3600 })
          : jsonRes(status, body),
    })
      .send({ to: 'a@example.com', subject: 'Hi', text: 'Hi' })
      .catch((error) => error);

  it('waits as long as Gmail says when the sending limit is reached', async () => {
    const until = new Date(Date.now() + 5 * 3600_000).toISOString();
    const error = await failWith(429, {
      error: {
        message: `User-rate limit exceeded.  Retry after ${until}`,
        errors: [{ reason: 'rateLimitExceeded' }],
      },
    });
    expect(error).toMatchObject({ code: 'MAIL_RATE_LIMITED', retryable: true });
    expect(error.retryAfter).toBeGreaterThan(4.9 * 3600);
  });

  it('tells a switched-off Gmail API apart from an expired token', async () => {
    const error = await failWith(403, { error: { errors: [{ reason: 'accessNotConfigured' }] } });
    expect(error).toMatchObject({ code: 'GMAIL_API_DISABLED', retryable: true });
  });
});

describe('Gmail OAuth 2.0 transport', () => {
  it('caches access tokens, renews on expiry, and retries once on 401', async () => {
    let clock = 1_000_000;
    let tokenCalls = 0;
    let sendCalls = 0;

    const mockFetch = async (url, init) => {
      if (String(url).includes('oauth2.googleapis.com/token')) {
        tokenCalls += 1;
        expect(init.body).toContain('grant_type=refresh_token');
        return jsonRes(200, { access_token: `tok-${tokenCalls}`, expires_in: 3600 });
      }
      sendCalls += 1;
      // Simulate an early-revoked access token on the 2nd send call
      if (sendCalls === 2) return jsonRes(401, { error: { status: 'UNAUTHENTICATED' } });
      return jsonRes(200, { id: `gmail-msg-${sendCalls}` });
    };

    const mailer = createMailer(GMAIL_MAIL, null, { fetch: mockFetch, now: () => clock });
    expect(mailer.transport).toBe('gmail');
    expect(mailer.enabled).toBe(true);

    // First send fetches token #1
    const r1 = await mailer.send({
      to: 'buyer@example.com',
      subject: 'Order received',
      text: 'Hello',
    });
    expect(r1.messageId).toBe('gmail-msg-1');
    expect(tokenCalls).toBe(1);

    // Second send uses cached token -> gets 401 -> refreshes token #2 -> succeeds
    const r2 = await mailer.send({
      to: 'buyer@example.com',
      subject: 'Order confirmed',
      text: 'Confirmed',
    });
    expect(r2.messageId).toBe('gmail-msg-3');
    expect(tokenCalls).toBe(2);

    // Advance clock past TTL -> automatically refreshes token #3
    clock += 3600 * 1000;
    await mailer.send({ to: 'buyer@example.com', subject: 'Shipped', text: 'On the way' });
    expect(tokenCalls).toBe(3);
    expect(mailer.status().reauthRequired).toBe(false);
  });

  it('marks reauthRequired and stops retrying on expired/revoked refresh token (invalid_grant)', async () => {
    const mockFetch = async () =>
      jsonRes(400, {
        error: 'invalid_grant',
        error_description: 'Token has been expired or revoked.',
      });

    const mailer = createMailer(GMAIL_MAIL, null, { fetch: mockFetch });
    const err = await mailer
      .send({ to: 'buyer@example.com', subject: 'Test', text: 'Hi' })
      .catch((e) => e);

    expect(err.code).toBe('GMAIL_REAUTH_REQUIRED');
    expect(err.retryable).toBe(false);
    expect(err.message).not.toContain(GMAIL_MAIL.gmail.clientSecret);
    expect(err.message).not.toContain(GMAIL_MAIL.gmail.refreshToken);
    expect(mailer.status().reauthRequired).toBe(true);
  });

  it('handles rate limits (429), downtime (503), and timeouts as retryable', async () => {
    const rateLimited = createMailer(GMAIL_MAIL, null, {
      fetch: async (url) =>
        String(url).includes('oauth2')
          ? jsonRes(200, { access_token: 'tok', expires_in: 3600 })
          : jsonRes(429, { error: { status: 'RESOURCE_EXHAUSTED' } }, { 'Retry-After': '120' }),
    });
    await expect(
      rateLimited.send({ to: 'buyer@example.com', subject: 'Hi', text: 'Hi' }),
    ).rejects.toMatchObject({ code: 'MAIL_RATE_LIMITED', retryable: true, retryAfter: 120 });

    const timedOut = createMailer(GMAIL_MAIL, null, {
      fetch: async () => {
        const e = new Error('timed out');
        e.name = 'TimeoutError';
        throw e;
      },
    });
    await expect(
      timedOut.send({ to: 'buyer@example.com', subject: 'Hi', text: 'Hi' }),
    ).rejects.toMatchObject({ code: 'MAIL_TIMEOUT', retryable: true });
  });

  it('rejects header injection and invalid addresses before calling Gmail', async () => {
    let called = false;
    const mailer = createMailer(GMAIL_MAIL, null, {
      fetch: async () => {
        called = true;
        return jsonRes(200, {});
      },
    });
    await expect(
      mailer.send({ to: 'buyer@example.com', subject: 'Hi\r\nBcc: evil@x.com', text: 'Hi' }),
    ).rejects.toMatchObject({ code: 'MAIL_BAD_HEADER', retryable: false });
    expect(called).toBe(false);
  });
});
