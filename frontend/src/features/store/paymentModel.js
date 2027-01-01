/** Payment methods as the shopper sees them, and the checks that need no server. */

export const EMPTY_WALLET = { senderNumber: '', transactionId: '' };

/** Every method the store takes, in the owner's order. Older store payloads have cash only. */
export function paymentMethods(store) {
  const cod = store.payment?.cod;
  const wallets = store.payment?.wallets ?? [];
  return [
    ...(cod?.enabled === false
      ? []
      : [{ code: 'COD', name: 'Cash on delivery', note: cod?.note, position: cod?.position ?? 0 }]),
    ...wallets,
  ].sort((a, b) => a.position - b.position);
}

/** What the sender does in the provider's own app, by the kind of account the store has. */
export const SEND_ACTION = {
  personal: 'Send Money',
  agent: 'Cash Out',
  merchant: 'Payment',
};
export const ACCOUNT_TYPE = {
  personal: 'Personal account',
  agent: 'Agent account',
  merchant: 'Merchant account',
};

/** The server repeats these checks and adds the provider's own transaction ID format. */
export function walletErrors(method, { senderNumber, transactionId }) {
  const errors = {};
  const sender = senderNumber.replace(/[\s().-]/g, '').replace(/^\+?88(?=01)/, '');
  if (!(method.demo ? /^01[0-9]{9,10}$/ : /^01[3-9][0-9]{8,9}$/).test(sender))
    errors.senderNumber = 'Enter the 11-digit mobile number you paid from, such as 01712345678.';
  const id = transactionId.replace(/\s/g, '');
  if (method.demo ? !/^DEMO-[A-Z0-9]{10}$/i.test(id) : !/^[A-Za-z0-9]{6,20}$/.test(id))
    errors.transactionId = method.demo
      ? 'Choose “Generate sample payment” to fill this in.'
      : 'Copy the transaction ID from your payment message.';
  return errors;
}

/** A made-up payment for demo mode. The 010 prefix belongs to no mobile operator. */
export function samplePayment() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const id = [...bytes.slice(0, 10)].map((b) => letters[b % letters.length]).join('');
  const digits = [...bytes.slice(10)].map((b) => b % 10).join('');
  return { senderNumber: `010${digits}`, transactionId: `DEMO-${id}` };
}

/** Server error paths, as the wallet form names its fields. */
export function walletServerErrors(fields) {
  const out = {};
  if (fields['payment.senderNumber']) out.senderNumber = fields['payment.senderNumber'];
  if (fields['payment.transactionId']) out.transactionId = fields['payment.transactionId'];
  return out;
}
