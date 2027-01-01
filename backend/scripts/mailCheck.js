import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Safe Gmail OAuth 2.0 diagnostic script (`npm run mail:check -w backend`).
 * Tests token refresh and verifies granted OAuth scopes without sending any email
 * and without ever printing secrets, client secrets, or tokens.
 */

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const transport = process.env.MAIL_TRANSPORT || '(unset -> outbox in dev)';
const from = process.env.MAIL_FROM || '(unset)';
const clientId = process.env.GMAIL_CLIENT_ID?.trim();
const clientSecret = process.env.GMAIL_CLIENT_SECRET?.trim();
const refreshToken = process.env.GMAIL_REFRESH_TOKEN?.trim();

console.log(`MAIL_TRANSPORT : ${transport}`);
console.log(`MAIL_FROM      : ${from}`);
console.log(`GMAIL_CLIENT_ID     : ${clientId ? `set (${clientId.length} chars)` : 'MISSING'}`);
console.log(
  `GMAIL_CLIENT_SECRET : ${clientSecret ? `set (${clientSecret.length} chars)` : 'MISSING'}`,
);
console.log(
  `GMAIL_REFRESH_TOKEN : ${refreshToken ? `set (${refreshToken.length} chars)` : 'MISSING'}`,
);

if (!clientId || !clientSecret || !refreshToken) {
  console.error('\nFAIL: One or more GMAIL_* variables are missing in backend/.env.');
  process.exit(1);
}

console.log('\n1) Testing OAuth 2.0 refresh_token exchange with Google...');
const form = new URLSearchParams({
  client_id: clientId,
  client_secret: clientSecret,
  refresh_token: refreshToken,
  grant_type: 'refresh_token',
});

let tokenRes;
try {
  tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
    signal: AbortSignal.timeout(12_000),
  });
} catch (err) {
  console.error(`FAIL: Network error reaching oauth2.googleapis.com (${err?.name || 'Error'}).`);
  process.exit(1);
}

const tokenBody = await tokenRes.json().catch(() => ({}));
if (!tokenRes.ok || !tokenBody.access_token) {
  const errCode = tokenBody.error || `HTTP_${tokenRes.status}`;
  const desc = tokenBody.error_description || 'No description returned.';
  console.error(`FAIL (HTTP ${tokenRes.status}): ${errCode} — ${desc}`);
  if (errCode === 'unauthorized_client') {
    console.error(
      'Hint: The refresh token was generated with a DIFFERENT Client ID (e.g. OAuth Playground default). Check "Use your own OAuth credentials" in OAuth Playground and regenerate.',
    );
  } else if (errCode === 'invalid_grant') {
    console.error(
      'Hint: The refresh token expired (7 days in Google Testing mode), was revoked, or has a typo/whitespace. Generate a new refresh token.',
    );
  } else if (errCode === 'invalid_client') {
    console.error(
      'Hint: GMAIL_CLIENT_ID or GMAIL_CLIENT_SECRET is wrong or has extra spaces/quotes.',
    );
  }
  process.exit(1);
}

console.log(`OK: Access token obtained (expires_in=${tokenBody.expires_in}s).`);

console.log('\n2) Checking granted OAuth scopes...');
const infoRes = await fetch(
  `https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(tokenBody.access_token)}`,
  { signal: AbortSignal.timeout(12_000) },
);
const info = await infoRes.json().catch(() => ({}));
const scopes = String(info.scope ?? '')
  .split(/\s+/)
  .filter(Boolean);
console.log(`Granted scopes : ${scopes.join(', ') || '(none)'}`);
const hasSend =
  scopes.includes('https://www.googleapis.com/auth/gmail.send') ||
  scopes.includes('https://mail.google.com/');

if (!hasSend) {
  console.error('FAIL: Missing required scope https://www.googleapis.com/auth/gmail.send');
  process.exit(1);
}

console.log('OK: gmail.send scope is present.');

const days = Math.floor(Number(tokenBody.refresh_token_expires_in) / 86_400);
if (Number.isFinite(days))
  console.log(
    `WARNING: this refresh token stops working in about ${days} day(s), because the Google app is in Testing mode.\n` +
      '         Google Cloud Console > Google Auth Platform > Audience > Publish app, then make a new refresh token.',
  );

console.log('\n3) Checking that the Gmail API is turned on...');
// A message without a recipient: Gmail refuses it, so nothing is ever sent.
const probe = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
  method: 'POST',
  headers: {
    Authorization: `Bearer ${tokenBody.access_token}`,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    raw: Buffer.from('Subject: NexOps check\r\n\r\nNo recipient').toString('base64url'),
  }),
  signal: AbortSignal.timeout(12_000),
});
if (probe.status !== 400) {
  const body = await probe.json().catch(() => ({}));
  console.error(`FAIL (HTTP ${probe.status}): ${body.error?.message ?? 'unexpected answer'}`);
  process.exit(1);
}
console.log('OK: Gmail API is turned on.');

if (transport.trim() !== 'gmail') {
  console.error(`\nFAIL: MAIL_TRANSPORT is ${transport}, so the app does not use Gmail.`);
  process.exit(1);
}
console.log('\nPASS: Gmail is ready. Nothing was sent.');
