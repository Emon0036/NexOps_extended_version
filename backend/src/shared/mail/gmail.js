import { randomBytes } from 'node:crypto';

/**
 * Gmail transactional email over HTTPS using OAuth 2.0 (refresh token -> short-lived access token)
 * and the official Gmail REST API (`users/me/messages/send`).
 *
 * Required OAuth scope: https://www.googleapis.com/auth/gmail.send
 * Credentials (clientId, clientSecret, refreshToken) never appear in errors, logs or responses.
 */
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const TIMEOUT_MS = 12_000;
const TOKEN_MARGIN_MS = 60_000;
const HOUR = 3600;

function mailError(code, { retryable, retryAfter = 0, status } = {}) {
  return Object.assign(new Error(`Gmail: ${code}`), { code, retryable, retryAfter, status });
}

/**
 * RFC 2047 allows 75 characters in one encoded word, so a long or Bangla subject becomes several
 * on folded lines. It is cut between characters, never inside one.
 */
export function encodeHeaderWord(text) {
  const chunks = [''];
  for (const char of String(text)) {
    if (Buffer.byteLength(chunks.at(-1) + char, 'utf8') > 45) chunks.push('');
    chunks[chunks.length - 1] += char;
  }
  return chunks
    .map((chunk) => `=?UTF-8?B?${Buffer.from(chunk, 'utf8').toString('base64')}?=`)
    .join('\r\n ');
}

/** Wraps base64 into 76-character CRLF lines per RFC 2045. */
export function wrapBase64(input) {
  const b64 = Buffer.isBuffer(input)
    ? input.toString('base64')
    : Buffer.from(String(input), 'utf8').toString('base64');
  return b64.replace(/.{1,76}/g, '$&\r\n').replace(/\r\n$/, '');
}

export function sanitizeFilename(name) {
  return String(name ?? 'attachment.pdf')
    .replace(/[^\w.-]+/g, '_')
    .slice(0, 120);
}

/**
 * Builds an RFC 2822 / MIME message with UTF-8 (including Bangla) support, multipart/alternative
 * (plain text + HTML), and optional PDF/file attachments, then encodes as RFC 4648 Base64URL.
 *
 * @param {{ to: string, subject: string, text: string, html?: string, replyTo?: string,
 *   fromName?: string, id?: string, date?: Date,
 *   attachments?: Array<{ filename: string, contentType: string, content: Buffer }> }} message
 * @param {{ from: string, fromName: string }} mail
 */
export function buildGmailRawMessage(message, mail) {
  const displayName = String(message.fromName ?? mail.fromName ?? 'NexOps AI').slice(0, 70);
  const headers = [
    `From: ${encodeHeaderWord(displayName)} <${mail.from}>`,
    `To: ${message.to}`,
    ...(message.replyTo ? [`Reply-To: ${message.replyTo}`] : []),
    `Subject: ${encodeHeaderWord(message.subject)}`,
    `Date: ${(message.date ?? new Date()).toUTCString()}`,
    'MIME-Version: 1.0',
  ];

  const textPart = [
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(message.text ?? ''),
  ].join('\r\n');

  const altBoundary = `nexops-alt-${randomBytes(8).toString('hex')}`;
  const bodyBlock = message.html
    ? [
        `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
        '',
        `--${altBoundary}`,
        textPart,
        `--${altBoundary}`,
        'Content-Type: text/html; charset="UTF-8"',
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(message.html),
        `--${altBoundary}--`,
      ].join('\r\n')
    : textPart;

  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  let mime;
  if (attachments.length > 0) {
    const mixedBoundary = `nexops-mix-${randomBytes(8).toString('hex')}`;
    const attParts = attachments.map((att) =>
      [
        `--${mixedBoundary}`,
        `Content-Type: ${att.contentType || 'application/octet-stream'}; name="${sanitizeFilename(att.filename)}"`,
        `Content-Disposition: attachment; filename="${sanitizeFilename(att.filename)}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(Buffer.isBuffer(att.content) ? att.content : Buffer.from(att.content)),
      ].join('\r\n'),
    );
    mime = [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
      '',
      `--${mixedBoundary}`,
      bodyBlock,
      ...attParts,
      `--${mixedBoundary}--`,
      '',
    ].join('\r\n');
  } else {
    mime = [...headers, bodyBlock, ''].join('\r\n');
  }

  return Buffer.from(mime, 'utf8').toString('base64url');
}

/** Gmail puts the end of a sending limit in its message: "Retry after 2027-01-02T03:04:05.000Z". */
function waitFrom(res, body) {
  const until = /retry after (\S+)/i.exec(body?.error?.message ?? '')?.[1];
  const seconds = Math.ceil((Date.parse(until ?? '') - Date.now()) / 1000);
  return Number(res.headers.get('retry-after')) || (seconds > 0 ? seconds : 60);
}

async function mapSendError(res) {
  const body = await res.json().catch(() => null);
  const reason = String(
    body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? '',
  ).toLowerCase();

  if (res.status === 429 || reason === 'ratelimitexceeded' || reason === 'userratelimitexceeded') {
    return mailError('MAIL_RATE_LIMITED', {
      retryable: true,
      retryAfter: Math.min(Math.max(waitFrom(res, body), 1), 24 * HOUR),
      status: 429,
    });
  }
  if (reason === 'dailylimitexceeded' || reason === 'quotaexceeded') {
    return mailError('MAIL_NO_CREDITS', {
      retryable: true,
      retryAfter: 6 * HOUR,
      status: res.status,
    });
  }
  // The Gmail API is not turned on in the Google Cloud project. A new token would not help.
  if (
    reason === 'accessnotconfigured' ||
    body?.error?.details?.some((detail) => detail?.reason === 'SERVICE_DISABLED')
  ) {
    return mailError('GMAIL_API_DISABLED', {
      retryable: true,
      retryAfter: HOUR / 2,
      status: res.status,
    });
  }
  if (res.status === 401 || res.status === 403) {
    return mailError('GMAIL_REAUTH_REQUIRED', { retryable: false, status: res.status });
  }
  if (res.status >= 500 || res.status === 408) {
    return mailError('MAIL_PROVIDER_DOWN', { retryable: true, status: res.status });
  }
  return mailError('MAIL_REFUSED', { retryable: false, status: res.status });
}

/**
 * Creates a Gmail OAuth 2.0 sender with automatic access-token caching & renewal.
 *
 * @param {{ from: string, fromName: string, gmail: { clientId: string, clientSecret: string, refreshToken: string } }} mail
 * @param {{ fetch?: typeof fetch, timeoutMs?: number, now?: () => number }} [options]
 */
export function createGmailSender(
  mail,
  { fetch: httpFetch = fetch, timeoutMs = TIMEOUT_MS, now = () => Date.now() } = {},
) {
  const creds = mail.gmail ?? {};
  let cachedToken = null;
  let expiresAt = 0;
  let refreshInFlight = null;
  let reauthRequired = false;

  async function refreshAccessToken() {
    if (!creds.clientId || !creds.clientSecret || !creds.refreshToken) {
      reauthRequired = true;
      throw mailError('GMAIL_CREDENTIALS_MISSING', { retryable: false });
    }
    const form = new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type: 'refresh_token',
    });

    let res;
    try {
      res = await httpFetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw mailError(error?.name === 'TimeoutError' ? 'MAIL_TIMEOUT' : 'MAIL_UNREACHABLE', {
        retryable: true,
      });
    }

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const errCode = String(body?.error ?? '').toLowerCase();
      // In Google OAuth testing mode, refresh tokens expire after 7 days (`invalid_grant`).
      // Never hammer Google with dead credentials; mark reauthRequired and let admin replace token.
      if (
        errCode === 'invalid_grant' ||
        errCode === 'invalid_client' ||
        errCode === 'unauthorized_client' ||
        res.status === 400 ||
        res.status === 401
      ) {
        cachedToken = null;
        expiresAt = 0;
        reauthRequired = true;
        throw mailError('GMAIL_REAUTH_REQUIRED', { retryable: false, status: res.status });
      }
      throw mailError('MAIL_PROVIDER_DOWN', { retryable: true, status: res.status });
    }

    if (!body?.access_token) {
      throw mailError('MAIL_PROVIDER_DOWN', { retryable: true });
    }

    const ttlSec = Math.max(60, Number(body.expires_in) || 3599);
    cachedToken = String(body.access_token);
    expiresAt = now() + ttlSec * 1000 - TOKEN_MARGIN_MS;
    reauthRequired = false;
    return cachedToken;
  }

  async function getAccessToken(forceRefresh = false) {
    if (!forceRefresh && cachedToken && now() < expiresAt) return cachedToken;
    if (!refreshInFlight) {
      refreshInFlight = refreshAccessToken().finally(() => {
        refreshInFlight = null;
      });
    }
    return refreshInFlight;
  }

  async function postRaw(raw, token) {
    try {
      return await httpFetch(SEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw mailError(error?.name === 'TimeoutError' ? 'MAIL_TIMEOUT' : 'MAIL_UNREACHABLE', {
        retryable: true,
      });
    }
  }

  async function send(message) {
    const raw = buildGmailRawMessage(message, mail);
    let token = await getAccessToken(false);
    let res = await postRaw(raw, token);

    // If the cached token was invalidated early, renew once and retry.
    if (res.status === 401) {
      cachedToken = null;
      expiresAt = 0;
      token = await getAccessToken(true);
      res = await postRaw(raw, token);
    }

    if (!res.ok) {
      const err = await mapSendError(res);
      if (err.code === 'GMAIL_REAUTH_REQUIRED') reauthRequired = true;
      throw err;
    }

    reauthRequired = false;
    const data = await res.json().catch(() => null);
    return { messageId: data?.id ? String(data.id).slice(0, 200) : null };
  }

  return {
    send,
    status: () => ({ reauthRequired }),
  };
}
