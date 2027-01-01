import { createHash } from 'node:crypto';

/**
 * Resend transactional email over HTTPS (https://resend.com/docs/api-reference/emails/send-email).
 * The API key goes in one header and never into an error, a log line or a response.
 */
const ENDPOINT = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;
const HOUR = 3600;

/** An error the queue can act on: `retryable`, and how long the provider asked to wait. */
function mailError(code, { retryable, retryAfter = 0, status } = {}) {
  return Object.assign(new Error(`Resend: ${code}`), { code, retryable, retryAfter, status });
}

/** The daily quota starts again at midnight UTC; five minutes more covers a clock difference. */
function untilTomorrow(now = Date.now()) {
  const day = 24 * HOUR * 1000;
  return Math.ceil((day - (now % day)) / 1000) + 300;
}

async function problem(res) {
  const body = await res.json().catch(() => null);
  // The message can quote an address, so only the error's name is used.
  const name = String(body?.name ?? '').replace(/[^a-z_]/gi, '');
  // The plan's sending limit is used up; it is not the message's fault.
  if (name === 'daily_quota_exceeded')
    return mailError('MAIL_NO_CREDITS', { retryable: true, retryAfter: untilTomorrow() });
  if (name === 'monthly_quota_exceeded' || name === 'email_above_quota')
    return mailError('MAIL_NO_CREDITS', { retryable: true, retryAfter: 6 * HOUR });
  if (res.status === 429) {
    const wait =
      Number(res.headers.get('retry-after')) || Number(res.headers.get('ratelimit-reset')) || 60;
    return mailError('MAIL_RATE_LIMITED', {
      retryable: true,
      retryAfter: Math.min(Math.max(wait, 1), HOUR),
      status: 429,
    });
  }
  // The sender's domain is not verified yet, or the resend.dev test sender wrote to someone else.
  if (res.status === 403 && name === 'validation_error')
    return mailError('MAIL_SENDER_NOT_VERIFIED', { retryable: true, retryAfter: HOUR / 2 });
  // A wrong or blocked key. Someone has to fix it in Resend, then a retry works. An invalid key is
  // also documented as a 400 with the name of an ordinary field error, so its text is checked.
  if (
    res.status === 401 ||
    res.status === 403 ||
    (res.status === 400 && /^api key is invalid/i.test(String(body?.message ?? '')))
  )
    return mailError('MAIL_NOT_AUTHORIZED', { retryable: true, retryAfter: HOUR / 2 });
  // 409 here means the same email is being sent right now.
  if (res.status >= 500 || res.status === 408 || res.status === 409)
    return mailError('MAIL_PROVIDER_DOWN', { retryable: true });
  return mailError(`MAIL_REFUSED${name ? `_${name.toUpperCase()}` : ''}`.slice(0, 40), {
    retryable: false,
  });
}

/** `"Shop" <address>`: quoted, so no character in a store's name can change the address. */
const sender = (name, address) => `"${name.slice(0, 70).replace(/["\\]/g, '')}" <${address}>`;

/**
 * @param {{ apiKey: string, from: string, fromName: string }} mail
 * @param {{ fetch?: typeof fetch, timeoutMs?: number }} [options]
 */
export function createResendSender(mail, { fetch: send = fetch, timeoutMs = TIMEOUT_MS } = {}) {
  return async (message) => {
    const body = JSON.stringify({
      from: sender(message.fromName ?? mail.fromName, mail.from),
      to: [message.to],
      ...(message.replyTo ? { reply_to: message.replyTo } : {}),
      subject: message.subject,
      ...(message.html ? { html: message.html } : {}),
      text: message.text,
      ...(message.tag ? { tags: [{ name: 'kind', value: message.tag }] } : {}),
    });
    // Resend drops a repeat with the same key for 24 hours. The key covers the content too: a retry
    // with a new one-time link replaces the old link, so that email must go out, not be refused.
    const key =
      message.id && `${message.id}-${createHash('sha256').update(body).digest('hex').slice(0, 32)}`;
    let res;
    try {
      res = await send(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${mail.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(key ? { 'Idempotency-Key': key } : {}),
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw mailError(error?.name === 'TimeoutError' ? 'MAIL_TIMEOUT' : 'MAIL_UNREACHABLE', {
        retryable: true,
      });
    }
    if (!res.ok) throw await problem(res);
    const answer = await res.json().catch(() => null);
    return { messageId: answer?.id ? String(answer.id).slice(0, 200) : null };
  };
}
