/**
 * Mobile financial services an owner can take manual payments through. NexOps has no connection to
 * any of them: the customer pays in the provider's own app and the owner checks their own account.
 *
 * `service` is what public sources said when this list was last checked (January 2027), so the
 * settings page never implies more than is known:
 *   active       recent reports or the provider's own pages show it in use
 *   unconfirmed  no recent source found; the owner should check before relying on it
 *   closed       the service has ended, so it can only be shown in demo mode
 * `transaction` is how IDs on the provider's receipts usually look. It is deliberately loose: the
 * check catches typing mistakes and proves nothing about a payment.
 */
const anyId = /^[A-Z0-9]{6,20}$/;

export const PROVIDERS = Object.freeze({
  bkash: { name: 'bKash', service: 'active', transaction: /^[A-Z0-9]{8,12}$/ },
  nagad: { name: 'Nagad', service: 'active', transaction: /^[A-Z0-9]{7,12}$/ },
  rocket: { name: 'Rocket', service: 'active', transaction: /^[0-9]{8,14}$/, suffix: true },
  upay: { name: 'upay', service: 'active', transaction: anyId },
  mcash: { name: 'mCash', service: 'active', transaction: anyId, suffix: true },
  okwallet: { name: 'OK Wallet', service: 'active', transaction: anyId },
  tap: { name: 'tap', service: 'unconfirmed', transaction: anyId },
  mycash: { name: 'MYCash', service: 'unconfirmed', transaction: anyId, suffix: true },
  rupalicash: { name: 'RupaliCash', service: 'active', transaction: anyId },
  surecash: {
    name: 'SureCash',
    service: 'closed',
    note: 'Rupali Bank ended SureCash in September 2025 and replaced it with RupaliCash.',
    transaction: anyId,
  },
});

/** Codes of wallets the owner named themselves. */
export const CUSTOM_CODE = /^custom-[a-z0-9]{8}$/;
export const METHOD_CODE = /^(?:[a-z]{3,12}|custom-[a-z0-9]{8})$/;

/** What demo mode shows: no such operator prefix exists, so nobody can be sent money. */
export const DEMO_ACCOUNT = Object.freeze({
  accountName: 'Demo Store',
  accountNumber: '01000000000',
  accountType: 'personal',
});
export const DEMO_TRANSACTION = /^DEMO-[A-Z0-9]{10}$/;
const DEMO_SENDER = /^010[0-9]{8}$/;

/** Bangladesh mobile numbers, stored as 01XXXXXXXXX. */
export const normalizeMobile = (value) =>
  String(value)
    .replace(/[\s().-]/g, '')
    .replace(/^(?:\+?88)(?=01)/, '');
export const MOBILE = /^01[3-9][0-9]{8}$/;
/** Some bank wallets add a check digit to the mobile number. */
const MOBILE_WITH_DIGIT = /^01[3-9][0-9]{8,9}$/;

export const isWalletNumber = (code, value) =>
  (PROVIDERS[code]?.suffix || !PROVIDERS[code] ? MOBILE_WITH_DIGIT : MOBILE).test(value);

export const normalizeTransaction = (value) => String(value).replace(/\s/g, '').toUpperCase();

/**
 * Problems with what the customer typed, by field; empty when it can be sent for review.
 * @param {{ code: string, demo: boolean }} method
 */
export function paymentProblems(method, { senderNumber, transactionId }) {
  const problems = {};
  const isDemoId = DEMO_TRANSACTION.test(transactionId);
  if (method.demo) {
    if (!DEMO_SENDER.test(senderNumber) && !isWalletNumber(method.code, senderNumber))
      problems.senderNumber = 'Use the sample number, or an 11-digit mobile number.';
    if (!isDemoId)
      problems.transactionId =
        'This is a demo payment. Use “Generate sample payment”; never send real money.';
    return problems;
  }
  if (!isWalletNumber(method.code, senderNumber))
    problems.senderNumber = 'Enter the 11-digit mobile number you paid from, such as 01712345678.';
  const pattern = PROVIDERS[method.code]?.transaction ?? anyId;
  if (transactionId.startsWith('DEMO') || !pattern.test(transactionId))
    problems.transactionId =
      'This does not look like a transaction ID. Copy it from your payment message.';
  return problems;
}
