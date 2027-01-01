import * as t from './templates.js';

/** Made-up facts for previews. No real customer ever appears in one. */

const LINK = 'https://example.com/your-order';

export const PREVIEWS = Object.freeze({
  received: 'Order received',
  confirmed: 'Order confirmed',
  payment_rejected: 'Payment rejected',
  processing: 'Order packed',
  shipped: 'Order shipped',
  ready: 'Ready to collect',
  delivered: 'Order delivered',
  collected: 'Order collected',
  cancelled: 'Order cancelled',
  returned: 'Return received',
  refund: 'Refund recorded',
  verify: 'Confirm email',
  reset: 'Password reset',
  enquiry: 'Message received',
  newsletter: 'Newsletter confirmation',
  owner_daily: 'Daily summary',
  owner_payment: 'Alert: payment to check',
  owner_stock: 'Alert: stock to refill',
});

function sampleOrder(over = {}) {
  return {
    number: 'NX-SAMPLE1234',
    customerName: 'Nusrat Jahan',
    placedAt: '2027-01-01T06:00:00Z',
    confirmedAt: '2027-01-01T08:30:00Z',
    paymentStatus: 'paid',
    demo: false,
    currency: 'BDT',
    subtotal: '4100.00',
    discount: '200.00',
    deliveryFee: '80.00',
    total: '3980.00',
    refund: '3980.00',
    courier: 'Pathao',
    tracking: 'PTH-00124',
    deliveryLabel: 'Inside Dhaka',
    shipTo: 'Nusrat Jahan, Dhanmondi, Dhaka',
    payment: { id: '1', name: 'bKash', status: 'verified', amount: '3980.00', canResubmit: false },
    items: [
      {
        name: 'Rose Oud Eau de Parfum',
        detail: 'Size: 50 ml',
        quantity: 1,
        unitPrice: '2900.00',
        lineTotal: '2900.00',
      },
      {
        name: 'Jasmine Body Mist',
        detail: '',
        quantity: 2,
        unitPrice: '600.00',
        lineTotal: '1200.00',
      },
    ],
    link: LINK,
    dashboard: LINK,
    ...over,
  };
}

/** One template as it would look for this store. */
export function samplePreview(name, brand) {
  const waiting = { id: '1', name: 'bKash', status: 'under_review', amount: '3980.00' };
  if (name === 'received')
    return t.orderEmail(name, brand, sampleOrder({ paymentStatus: 'pending', payment: waiting }));
  if (name === 'payment_rejected')
    return t.orderEmail(
      name,
      brand,
      sampleOrder({
        paymentStatus: 'pending',
        payment: { ...waiting, status: 'rejected', canResubmit: true },
        storeNote: 'No payment with this transaction ID arrived.',
      }),
    );
  if (name === 'cancelled')
    return t.orderEmail(name, brand, sampleOrder({ storeNote: 'The product is out of stock.' }));
  if (t.ORDER_TEMPLATES.includes(name)) return t.orderEmail(name, brand, sampleOrder());
  if (t.ACCOUNT_TEMPLATES.includes(name)) return t.accountEmail(name, brand, { link: LINK });
  if (name === 'enquiry') return t.enquiryAck(brand);
  if (name === 'newsletter')
    return t.newsletterConfirm(brand, { link: LINK, unsubscribe: 'https://example.com/leave' });
  if (name === 'owner_daily')
    return t.ownerDaily(brand, {
      date: '2027-01-01T06:00:00Z',
      currency: 'BDT',
      orders: 7,
      sales: '18450.00',
      paid: '9200.00',
      lost: 1,
      messages: 2,
      best: [{ name: 'Rose Oud Eau de Parfum', quantity: 4 }],
      toConfirm: 3,
      toCheck: 1,
      lowStock: 2,
      link: LINK,
    });
  if (name === 'owner_payment') return t.ownerPayment(brand, sampleOrder({ payment: waiting }));
  if (name === 'owner_stock')
    return t.ownerStock(brand, {
      out: [{ name: 'Rose Oud Eau de Parfum', sku: 'ELR-OUD', stock: 0 }],
      low: [{ name: 'Jasmine Body Mist', sku: 'ELR-JAS', stock: 3 }],
      link: LINK,
    });
  return null;
}
