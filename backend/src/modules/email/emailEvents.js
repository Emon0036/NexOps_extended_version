/**
 * Every email NexOps sends, by event key: who it is for, how urgent it is, and which store choice
 * turns it off. Security emails have no choice: they are always sent.
 */

/** Store choices and their defaults. `store_email_settings.choices` holds only the differences. */
export const CHOICES = Object.freeze({
  orderReceived: true,
  orderConfirmed: true,
  paymentRejected: true,
  // Off by default: packing is a small step that shoppers can see on the order page.
  orderProcessing: false,
  orderShipped: true,
  orderDelivered: true,
  orderCancelled: true,
  returnsRefunds: true,
  enquiryReceived: true,
  ownerOrders: true,
  ownerPayments: true,
  ownerEnquiries: true,
  ownerStock: true,
  ownerFailures: true,
  ownerDaily: true,
});

/** Order changes that are worth an email to the buyer. */
export const NOTIFIED_STATUSES = new Set([
  'confirmed',
  'processing',
  'shipped',
  'delivered',
  'cancelled',
  'returned',
]);

const STATUS_CHOICE = {
  confirmed: 'orderConfirmed',
  processing: 'orderProcessing',
  shipped: 'orderShipped',
  delivered: 'orderDelivered',
  cancelled: 'orderCancelled',
  returned: 'returnsRefunds',
};
const OWNER_CHOICE = {
  order: 'ownerOrders',
  payment: 'ownerPayments',
  stock: 'ownerStock',
  failures: 'ownerFailures',
  daily: 'ownerDaily',
};

/** The store choice that covers an event, or null when it cannot be turned off. */
export function choiceFor(eventKey) {
  const [kind, value] = eventKey.split(':');
  if (kind === 'placed') return 'orderReceived';
  if (kind === 'status') return STATUS_CHOICE[value] ?? null;
  if (kind === 'payment') return 'paymentRejected';
  if (kind === 'refund' || kind === 'request') return 'returnsRefunds';
  if (kind === 'owner') return OWNER_CHOICE[value] ?? null;
  if (eventKey === 'contact:owner') return 'ownerEnquiries';
  if (eventKey === 'contact:ack') return 'enquiryReceived';
  return null;
}

/** Lower goes first when many emails wait, for example while the provider limits sending. */
export function priorityOf(eventKey) {
  const [kind, value] = eventKey.split(':');
  if (value === 'reset') return 1;
  if (['verify', 'change_email'].includes(value)) return 2;
  if (['staff', 'account', 'team'].includes(kind)) return 2;
  if (eventKey === 'placed' || eventKey === 'status:confirmed') return 3;
  if (kind === 'payment' || kind === 'newsletter') return 4;
  if (['status', 'refund', 'request'].includes(kind)) return 5;
  if (kind === 'contact' || eventKey.startsWith('owner:payment')) return 6;
  return 7;
}

/** How long an email stays useful, in hours. A late reset link is only confusing. */
export function staleHours(eventKey) {
  return eventKey.endsWith(':reset') ? 1 : 48;
}

export const withDefaults = (choices) => ({ ...CHOICES, ...(choices ?? {}) });
