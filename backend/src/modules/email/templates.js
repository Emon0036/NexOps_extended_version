import { renderEmail } from './layout.js';

/**
 * The words of every email, in English and Bangla. These functions are pure: they take facts
 * and return `{ subject, html, text }`, so the preview tool and the tests need no database.
 *
 * @typedef {{ name: string, accent: string, logo?: string | null, email?: string | null,
 *   phone?: string | null, footerNote?: string | null, lang: 'en' | 'bn',
 *   texts?: Record<string, Record<string, { subject?: string, heading?: string, message?: string }>> }} Brand
 *   `texts` holds the owner's own words, by template and language.
 */

const PLATFORM = { name: 'NexOps AI', accent: '#1f4d3f', lang: 'en' };

/** Picks the store's language; `{x}` placeholders are filled from `values`. */
const pick = (lang, [en, bn], values = {}) =>
  (lang === 'bn' ? bn : en).replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ''));

/** ৳1,080 or ৳1,080.50; Bangla digits in Bangla emails. */
export function emailMoney(amount, currency, lang) {
  const value = Number(amount);
  const digits = new Intl.NumberFormat(lang === 'bn' ? 'bn-BD' : 'en-IN', {
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
  return currency === 'BDT' ? `৳${digits}` : `${digits} ${currency}`;
}
export const emailDate = (date, lang) =>
  new Intl.DateTimeFormat(lang === 'bn' ? 'bn-BD' : 'en-GB', {
    dateStyle: 'long',
    timeZone: 'Asia/Dhaka',
  }).format(new Date(date));

/** A template's subject, heading and main message, with the owner's own words where there are any. */
function worded(brand, template, copy) {
  const own = brand.texts?.[template]?.[brand.lang] ?? {};
  const use = (mine, builtIn) => (mine ? [mine, mine] : builtIn);
  return {
    ...copy,
    subject: use(own.subject, copy.subject),
    heading: use(own.heading, copy.heading),
    message: use(own.message, copy.lead ?? copy.body),
  };
}

function storeFooter(brand) {
  const contact = [brand.email, brand.phone].filter(Boolean).join(' · ');
  return [
    contact && pick(brand.lang, ['Questions? {contact}', 'প্রশ্ন আছে? {contact}'], { contact }),
    brand.footerNote,
    brand.manage &&
      pick(
        brand.lang,
        ['Choose which emails you get: {url}', 'কোন ইমেইল পাবেন তা বেছে নিন: {url}'],
        {
          url: brand.manage,
        },
      ),
    pick(brand.lang, ['Sent by {name}', 'পাঠিয়েছে {name}'], { name: brand.name }),
  ];
}
const mail = (brand, { subject, heading, preheader, blocks, footer }) => ({
  subject: subject.replace(/\s+/g, ' ').slice(0, 200),
  ...renderEmail({
    lang: brand.lang,
    subject,
    heading,
    preheader,
    brand,
    blocks,
    footer: footer ?? storeFooter(brand),
  }),
});

// --- Orders -------------------------------------------------------------------------------------

const PAYMENT_STATE = {
  under_review: ['Waiting for the store to check it', 'স্টোর যাচাই করছে'],
  verified: ['Verified', 'যাচাই করা হয়েছে'],
  rejected: ['Not accepted', 'গ্রহণ করা হয়নি'],
  refunded: ['Refunded', 'ফেরত দেওয়া হয়েছে'],
  pending: ['Not paid yet', 'এখনও পরিশোধ হয়নি'],
  cod: ['Not paid yet', 'এখনও পরিশোধ হয়নি'],
  paid: ['Paid', 'পরিশোধিত'],
  void: ['Nothing to pay', 'কিছু দিতে হবে না'],
};

/**
 * subject, heading and lead for each order email. `table` adds the products, `pay` the payment
 * facts, `ship` the delivery facts.
 */
const ORDER = {
  received: {
    subject: ['We received your order – #{number}', 'আপনার অর্ডার পেয়েছি – #{number}'],
    heading: ['We received your order', 'আপনার অর্ডার পেয়েছি'],
    lead: [
      'Hi {name}, thank you. This is not a confirmation yet: the store will check your order first and then write to you again.',
      'প্রিয় {name}, ধন্যবাদ। এটি এখনও নিশ্চিতকরণ নয়: স্টোর আগে আপনার অর্ডার দেখবে, তারপর আবার জানাবে।',
    ],
    table: true,
    pay: true,
    ship: true,
  },
  confirmed: {
    subject: ['Your order has been confirmed – #{number}', 'আপনার অর্ডার নিশ্চিত হয়েছে – #{number}'],
    heading: ['Your order is confirmed', 'আপনার অর্ডার নিশ্চিত হয়েছে'],
    lead: [
      'Hi {name}, {store} confirmed your order and is getting it ready.',
      'প্রিয় {name}, {store} আপনার অর্ডার নিশ্চিত করেছে এবং প্রস্তুত করছে।',
    ],
    table: true,
    pay: true,
    ship: true,
  },
  payment_rejected: {
    subject: [
      'We could not verify your payment – #{number}',
      'আপনার পেমেন্ট যাচাই করা যায়নি – #{number}',
    ],
    heading: ['We could not verify your payment', 'আপনার পেমেন্ট যাচাই করা যায়নি'],
    lead: [
      'Hi {name}, {store} could not match the payment details for your order, so the order is not confirmed.',
      'প্রিয় {name}, {store} আপনার অর্ডারের পেমেন্টের তথ্য মেলাতে পারেনি, তাই অর্ডারটি নিশ্চিত হয়নি।',
    ],
  },
  processing: {
    subject: ['Your order is packed – #{number}', 'আপনার অর্ডার প্যাক হয়েছে – #{number}'],
    heading: ['Your order is packed', 'আপনার অর্ডার প্যাক হয়েছে'],
    lead: [
      'Hi {name}, your order is packed and will leave the store soon.',
      'প্রিয় {name}, আপনার অর্ডার প্যাক হয়েছে এবং শীঘ্রই পাঠানো হবে।',
    ],
  },
  shipped: {
    subject: ['Your order is on its way – #{number}', 'আপনার অর্ডার পাঠানো হয়েছে – #{number}'],
    heading: ['Your order is on its way', 'আপনার অর্ডার পাঠানো হয়েছে'],
    lead: [
      'Hi {name}, your order left the store.',
      'প্রিয় {name}, আপনার অর্ডার স্টোর থেকে পাঠানো হয়েছে।',
    ],
    courier: true,
    ship: true,
  },
  ready: {
    subject: [
      'Your order is ready to collect – #{number}',
      'আপনার অর্ডার সংগ্রহের জন্য প্রস্তুত – #{number}',
    ],
    heading: ['Your order is ready to collect', 'আপনার অর্ডার সংগ্রহের জন্য প্রস্তুত'],
    lead: [
      'Hi {name}, your order is ready at the store.',
      'প্রিয় {name}, আপনার অর্ডার স্টোরে প্রস্তুত আছে।',
    ],
  },
  delivered: {
    subject: ['Your order was delivered – #{number}', 'আপনার অর্ডার পৌঁছে গেছে – #{number}'],
    heading: ['Your order was delivered', 'আপনার অর্ডার পৌঁছে গেছে'],
    lead: [
      'Hi {name}, {store} marked your order as delivered. If something is wrong, tell the store soon.',
      'প্রিয় {name}, {store} আপনার অর্ডার পৌঁছে গেছে বলে জানিয়েছে। কোনো সমস্যা হলে দ্রুত স্টোরকে জানান।',
    ],
  },
  collected: {
    subject: ['Your order was collected – #{number}', 'আপনার অর্ডার সংগ্রহ করা হয়েছে – #{number}'],
    heading: ['Your order was collected', 'আপনার অর্ডার সংগ্রহ করা হয়েছে'],
    lead: [
      'Hi {name}, {store} marked your order as collected.',
      'প্রিয় {name}, {store} আপনার অর্ডার সংগ্রহ করা হয়েছে বলে জানিয়েছে।',
    ],
  },
  cancelled: {
    subject: ['Your order was cancelled – #{number}', 'আপনার অর্ডার বাতিল হয়েছে – #{number}'],
    heading: ['Your order was cancelled', 'আপনার অর্ডার বাতিল হয়েছে'],
    lead: ['Hi {name}, your order was cancelled.', 'প্রিয় {name}, আপনার অর্ডার বাতিল করা হয়েছে।'],
  },
  returned: {
    subject: ['Your return was received – #{number}', 'আপনার ফেরত পণ্য পাওয়া গেছে – #{number}'],
    heading: ['Your return was received', 'আপনার ফেরত পণ্য পাওয়া গেছে'],
    lead: [
      'Hi {name}, the store received everything you sent back.',
      'প্রিয় {name}, আপনি যা ফেরত পাঠিয়েছেন স্টোর তা পেয়েছে।',
    ],
  },
  refund: {
    subject: ['Your refund was recorded – #{number}', 'আপনার টাকা ফেরত দেওয়া হয়েছে – #{number}'],
    heading: ['Your refund was recorded', 'আপনার টাকা ফেরত দেওয়া হয়েছে'],
    lead: [
      'Hi {name}, {store} recorded that it gave back {amount}. If you did not receive it, contact the store.',
      'প্রিয় {name}, {store} জানিয়েছে যে {amount} ফেরত দেওয়া হয়েছে। টাকা না পেলে স্টোরের সাথে যোগাযোগ করুন।',
    ],
  },
  request_approved: {
    subject: [
      'Your return request was approved – #{number}',
      'আপনার ফেরতের অনুরোধ অনুমোদিত – #{number}',
    ],
    heading: ['Your return request was approved', 'আপনার ফেরতের অনুরোধ অনুমোদিত হয়েছে'],
    lead: [
      'Hi {name}, the store agreed to take the items back. Follow its instructions for sending them. Nothing is refunded until the store records it.',
      'প্রিয় {name}, স্টোর পণ্য ফেরত নিতে রাজি হয়েছে। পাঠানোর জন্য স্টোরের নির্দেশনা মেনে চলুন। স্টোর নথিভুক্ত না করা পর্যন্ত টাকা ফেরত হবে না।',
    ],
  },
  request_declined: {
    subject: ['Your request was declined – #{number}', 'আপনার অনুরোধ গ্রহণ করা হয়নি – #{number}'],
    heading: ['Your request was declined', 'আপনার অনুরোধ গ্রহণ করা হয়নি'],
    lead: [
      'Hi {name}, the store could not agree to your request.',
      'প্রিয় {name}, স্টোর আপনার অনুরোধে রাজি হতে পারেনি।',
    ],
  },
  request_received: {
    subject: ['Your returned items arrived – #{number}', 'আপনার ফেরত পণ্য পৌঁছেছে – #{number}'],
    heading: ['Your returned items arrived', 'আপনার ফেরত পণ্য পৌঁছেছে'],
    lead: [
      'Hi {name}, the store received the items you sent back.',
      'প্রিয় {name}, আপনার ফেরত পাঠানো পণ্য স্টোর পেয়েছে।',
    ],
  },
};
export const ORDER_TEMPLATES = Object.keys(ORDER);

/** Which template an event key means for this order, or null when it is not one we write. */
export function orderTemplate(eventKey, { pickup }) {
  const [kind, value, outcome] = eventKey.split(':');
  if (kind === 'placed') return 'received';
  if (kind === 'payment' && outcome === 'rejected') return 'payment_rejected';
  if (kind === 'refund') return 'refund';
  if (kind === 'request') return ORDER[`request_${outcome}`] ? `request_${outcome}` : null;
  if (kind !== 'status') return null;
  if (pickup && value === 'shipped') return 'ready';
  if (pickup && value === 'delivered') return 'collected';
  return ['confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'returned'].includes(
    value,
  )
    ? value
    : null;
}

/**
 * @param {string} template  A key of ORDER.
 * @param {Brand} brand
 * @param {object} order  Facts about the order; see emailData.orderFacts.
 */
export function orderEmail(template, brand, order) {
  const copy = worded(brand, template, ORDER[template]);
  const { lang } = brand;
  const money = (amount) => emailMoney(amount, order.currency, lang);
  const values = {
    number: order.number,
    name: order.customerName,
    store: brand.name,
    amount: order.refund ? money(order.refund) : '',
  };
  const say = (pair) => pick(lang, pair, values);
  const wallet = order.payment;
  const paymentState = say(PAYMENT_STATE[wallet?.status ?? order.paymentStatus]);
  const number = [say(['Order', 'অর্ডার']), order.number];
  const placed = [say(['Ordered on', 'অর্ডারের তারিখ']), emailDate(order.placedAt, lang)];

  const facts = [number, placed];
  if (template === 'confirmed')
    facts.push([say(['Confirmed on', 'নিশ্চিত হয়েছে']), emailDate(order.confirmedAt, lang)]);
  if (copy.pay) {
    facts.push([
      say(['Payment', 'পেমেন্ট']),
      wallet ? wallet.name : say(['Cash on delivery', 'ক্যাশ অন ডেলিভারি']),
    ]);
    if (wallet?.transactionId)
      facts.push([say(['Transaction ID', 'ট্রানজেকশন আইডি']), wallet.transactionId]);
    facts.push([say(['Payment status', 'পেমেন্টের অবস্থা']), paymentState]);
  }
  if (copy.courier) {
    if (order.courier) facts.push([say(['Courier', 'কুরিয়ার']), order.courier]);
    if (order.tracking) facts.push([say(['Tracking code', 'ট্র্যাকিং কোড']), order.tracking]);
  }
  if (copy.ship) {
    facts.push([say(['Delivery to', 'ডেলিভারি']), order.shipTo]);
    if (order.deliveryLabel)
      facts.push([say(['Delivery option', 'ডেলিভারি পদ্ধতি']), order.deliveryLabel]);
    if (order.eta) facts.push([say(['Estimated delivery', 'আনুমানিক সময়']), order.eta]);
  }

  const table = copy.table && {
    type: 'items',
    headings: lang === 'bn' ? ['পণ্য', 'সংখ্যা', 'দর', 'মোট'] : ['Product', 'Qty', 'Price', 'Total'],
    items: order.items.map((item) => ({
      name: item.name,
      detail: item.detail,
      image: item.image,
      quantity: item.quantity,
      unit: money(item.unitPrice),
      total: money(item.lineTotal),
    })),
    totals: [
      [say(['Subtotal', 'উপমোট']), money(order.subtotal)],
      ...(Number(order.discount) > 0
        ? [[say(['Discount', 'ছাড়']), `−${money(order.discount)}`]]
        : []),
      [say(['Delivery', 'ডেলিভারি চার্জ']), money(order.deliveryFee)],
      [say(['Total', 'সর্বমোট']), money(order.total), true],
    ],
  };

  const canResend = template === 'payment_rejected' && wallet?.canResubmit;
  // The order page behind the button has the review form once the order is delivered.
  const canReview = ['delivered', 'collected'].includes(template);
  const blocks = [
    { type: 'text', text: say(copy.message) },
    order.demo && {
      type: 'callout',
      title: say(['Demo payment', 'ডেমো পেমেন্ট']),
      text: say([
        'This is a practice order. Do not send real money for it.',
        'এটি একটি অনুশীলন অর্ডার। এর জন্য আসল টাকা পাঠাবেন না।',
      ]),
    },
    order.storeNote && {
      type: 'callout',
      title: say(['Message from the store', 'স্টোরের বার্তা']),
      text: order.storeNote,
    },
    canResend && {
      type: 'text',
      text: say([
        'Check the transaction ID in your payment message, then send the details again. Do not pay a second time if the money already left your account. We never ask for your PIN or OTP.',
        'পেমেন্টের মেসেজে ট্রানজেকশন আইডি দেখে আবার তথ্য পাঠান। টাকা কেটে গিয়ে থাকলে আবার টাকা পাঠাবেন না। আমরা কখনও আপনার পিন বা ওটিপি চাই না।',
      ]),
    },
    template === 'cancelled' && {
      type: 'text',
      text:
        order.paymentStatus === 'refunded'
          ? say(['The store recorded your refund.', 'স্টোর আপনার টাকা ফেরত নথিভুক্ত করেছে।'])
          : wallet && !order.demo
            ? say([
                'If you already sent money for this order, contact the store about your refund and keep your transaction ID.',
                'এই অর্ডারের জন্য টাকা পাঠিয়ে থাকলে ফেরতের জন্য স্টোরের সাথে যোগাযোগ করুন এবং ট্রানজেকশন আইডি রেখে দিন।',
              ])
            : say(['You do not have to pay anything.', 'আপনাকে কিছু দিতে হবে না।']),
    },
    { type: 'facts', rows: facts },
    table,
    canReview &&
      order.link && {
        type: 'text',
        text: say([
          'Tell other shoppers what you think: rate each item from 1 to 5 stars and write a few words.',
          'অন্য ক্রেতাদের আপনার মতামত জানান: প্রতিটি পণ্যে ১ থেকে ৫ স্টার দিন এবং কয়েকটি কথা লিখুন।',
        ]),
      },
    order.link && {
      type: 'button',
      label: canResend
        ? say(['Send payment details again', 'আবার পেমেন্টের তথ্য দিন'])
        : canReview
          ? say(['Review your items', 'পণ্যের রিভিউ দিন'])
          : template === 'confirmed' || template === 'shipped'
            ? say(['Track order', 'অর্ডার ট্র্যাক করুন'])
            : say(['See your order', 'আপনার অর্ডার দেখুন']),
      url: order.link,
    },
  ];
  return mail(brand, {
    subject: say(copy.subject),
    heading: say(copy.heading),
    preheader: say(copy.message),
    blocks,
  });
}

// --- Store accounts ------------------------------------------------------------------------------

/** Sign-in and security emails for a shopper's account in one store. */
const ACCOUNT = {
  verify: {
    subject: ['Confirm your email for {store}', '{store}: আপনার ইমেইল নিশ্চিত করুন'],
    heading: ['Confirm your email', 'আপনার ইমেইল নিশ্চিত করুন'],
    body: [
      'Welcome to {store}. Confirm this address so we can send you order updates and help you back in if you forget your password.',
      '{store}-এ স্বাগতম। এই ঠিকানাটি নিশ্চিত করুন, যাতে অর্ডারের খবর পাঠাতে এবং পাসওয়ার্ড ভুলে গেলে সাহায্য করতে পারি।',
    ],
    button: ['Confirm email', 'ইমেইল নিশ্চিত করুন'],
    note: [
      'The link works once and expires in 48 hours. If you did not create this account, ignore this email.',
      'লিংকটি একবার কাজ করবে এবং ৪৮ ঘণ্টা পর মেয়াদ শেষ হবে। আপনি এই অ্যাকাউন্ট না খুললে ইমেইলটি উপেক্ষা করুন।',
    ],
  },
  reset: {
    subject: ['Reset your {store} password', '{store}: পাসওয়ার্ড রিসেট করুন'],
    heading: ['Reset your password', 'পাসওয়ার্ড রিসেট করুন'],
    body: [
      'Someone asked to reset the password for your {store} account.',
      'কেউ আপনার {store} অ্যাকাউন্টের পাসওয়ার্ড রিসেট করতে চেয়েছে।',
    ],
    button: ['Choose a new password', 'নতুন পাসওয়ার্ড দিন'],
    note: [
      'The link works once and expires in 60 minutes. If this was not you, ignore this email; your password stays the same.',
      'লিংকটি একবার কাজ করবে এবং ৬০ মিনিট পর মেয়াদ শেষ হবে। আপনি না চাইলে ইমেইলটি উপেক্ষা করুন; পাসওয়ার্ড আগের মতোই থাকবে।',
    ],
  },
  password_changed: {
    subject: ['Your {store} password was changed', '{store}: পাসওয়ার্ড বদলেছে'],
    heading: ['Your password was changed', 'আপনার পাসওয়ার্ড বদলানো হয়েছে'],
    body: [
      'The password for your {store} account was just changed, and other devices were signed out. If this was not you, reset your password and contact the store.',
      'আপনার {store} অ্যাকাউন্টের পাসওয়ার্ড এইমাত্র বদলানো হয়েছে এবং অন্য ডিভাইস থেকে সাইন আউট করা হয়েছে। আপনি না করে থাকলে পাসওয়ার্ড রিসেট করুন এবং স্টোরকে জানান।',
    ],
  },
  change_email: {
    subject: ['Confirm your new email for {store}', '{store}: নতুন ইমেইল নিশ্চিত করুন'],
    heading: ['Confirm your new email', 'নতুন ইমেইল নিশ্চিত করুন'],
    body: [
      'Confirm this address as the new email for your {store} account.',
      'এই ঠিকানাটি আপনার {store} অ্যাকাউন্টের নতুন ইমেইল হিসেবে নিশ্চিত করুন।',
    ],
    button: ['Confirm new email', 'নতুন ইমেইল নিশ্চিত করুন'],
    note: [
      'The link works once and expires in 24 hours. If you did not ask for this, ignore this email.',
      'লিংকটি একবার কাজ করবে এবং ২৪ ঘণ্টা পর মেয়াদ শেষ হবে। আপনি না চাইলে ইমেইলটি উপেক্ষা করুন।',
    ],
  },
  email_requested: {
    subject: ['Email change requested for your {store} account', '{store}: ইমেইল বদলের অনুরোধ'],
    heading: ['Email change requested', 'ইমেইল বদলের অনুরোধ'],
    body: [
      'Someone signed in to your {store} account asked to change its email to {newEmail}. Nothing changes unless the link sent to that address is opened. If this was not you, change your password.',
      'আপনার {store} অ্যাকাউন্ট থেকে কেউ ইমেইল বদলে {newEmail} করতে চেয়েছে। ওই ঠিকানায় পাঠানো লিংক না খুললে কিছু বদলাবে না। আপনি না করে থাকলে পাসওয়ার্ড বদলান।',
    ],
  },
  email_changed: {
    subject: ['Your {store} account email was changed', '{store}: ইমেইল বদলেছে'],
    heading: ['Your account email was changed', 'আপনার অ্যাকাউন্টের ইমেইল বদলেছে'],
    body: [
      'The email for your {store} account was changed to {newEmail}. If this was not you, contact the store.',
      'আপনার {store} অ্যাকাউন্টের ইমেইল বদলে {newEmail} করা হয়েছে। আপনি না করে থাকলে স্টোরকে জানান।',
    ],
  },
  deleted: {
    subject: ['Your {store} account was deleted', '{store}: অ্যাকাউন্ট মুছে ফেলা হয়েছে'],
    heading: ['Your account was deleted', 'আপনার অ্যাকাউন্ট মুছে ফেলা হয়েছে'],
    body: [
      'Your {store} account, saved addresses, cart and wishlist were deleted. The store keeps its order records. Contact the store to have your delivery details erased from them.',
      'আপনার {store} অ্যাকাউন্ট, সংরক্ষিত ঠিকানা, কার্ট ও উইশলিস্ট মুছে ফেলা হয়েছে। স্টোর তার অর্ডারের হিসাব রাখে। সেখান থেকে আপনার ডেলিভারির তথ্য মুছতে স্টোরের সাথে যোগাযোগ করুন।',
    ],
  },
};
export const ACCOUNT_TEMPLATES = Object.keys(ACCOUNT);

export function accountEmail(template, brand, { link = null, newEmail = null } = {}) {
  const copy = worded(brand, template, ACCOUNT[template]);
  const say = (pair) => pick(brand.lang, pair, { store: brand.name, newEmail });
  return mail(
    { ...brand, manage: null },
    {
      subject: say(copy.subject),
      heading: say(copy.heading),
      blocks: [
        { type: 'text', text: say(copy.message) },
        copy.button && { type: 'button', label: say(copy.button), url: link },
        copy.note && { type: 'muted', text: say(copy.note) },
      ],
    },
  );
}

// --- NexOps accounts -----------------------------------------------------------------------------

const platform = (support) => ({
  ...PLATFORM,
  footer: [
    support && `Questions? ${support}`,
    'Sent by NexOps AI about your business account. NexOps never asks for your password by email.',
  ],
});
const platformMail = (support, parts) => {
  const { footer, ...brand } = platform(support);
  return mail(brand, { ...parts, footer });
};

export const STAFF_TEMPLATES = ['verify', 'reset', 'password_changed', 'email_changed', 'welcome'];
export function staffEmail(template, { name, link = null, support = null, newEmail = null }) {
  const hi = `Hi ${name},`;
  const parts = {
    verify: {
      subject: 'Confirm your email for NexOps AI',
      heading: 'Confirm your email',
      blocks: [
        {
          type: 'text',
          text: `${hi} confirm this address so NexOps can send you store alerts and help you back in if you forget your password.`,
        },
        { type: 'button', label: 'Confirm email', url: link },
        {
          type: 'muted',
          text: 'The link works once and expires in 48 hours. If you did not create this account, ignore this email.',
        },
      ],
    },
    reset: {
      subject: 'Reset your NexOps AI password',
      heading: 'Reset your password',
      blocks: [
        {
          type: 'text',
          text: `${hi} someone asked to reset the password you use to sign in to NexOps AI.`,
        },
        { type: 'button', label: 'Choose a new password', url: link },
        {
          type: 'muted',
          text: 'The link works once and expires in 30 minutes. If this was not you, ignore this email; your password stays the same.',
        },
      ],
    },
    password_changed: {
      subject: 'Your NexOps AI password was changed',
      heading: 'Your password was changed',
      blocks: [
        {
          type: 'text',
          text: `${hi} your NexOps AI password was just changed, and your other devices were signed out.`,
        },
        {
          type: 'callout',
          title: 'Was this not you?',
          text: 'Reset your password now and check who can sign in to your business.',
        },
        { type: 'button', label: 'Reset password', url: link },
      ],
    },
    email_changed: {
      subject: 'Your NexOps AI email was changed',
      heading: 'Your sign-in email was changed',
      blocks: [
        {
          type: 'text',
          text: `${hi} the email you use to sign in to NexOps AI was changed to ${newEmail}. This address no longer works for signing in.`,
        },
        {
          type: 'callout',
          title: 'Was this not you?',
          text: support
            ? `Write to ${support} straight away.`
            : 'Contact your administrator straight away.',
        },
      ],
    },
    welcome: {
      subject: 'Welcome to NexOps AI',
      heading: `Welcome, ${name}`,
      blocks: [
        {
          type: 'text',
          text: 'Your email is confirmed. You can now get store alerts by email and recover your account if you forget your password.',
        },
        { type: 'button', label: 'Open NexOps', url: link },
      ],
    },
  }[template];
  return platformMail(support, parts);
}

export const inviteEmail = ({ business, inviter, role, link, support }) =>
  platformMail(support, {
    subject: `${inviter} invited you to ${business} on NexOps AI`,
    heading: `Join ${business}`,
    blocks: [
      {
        type: 'text',
        text: `${inviter} invited you to work on ${business} as ${/^[aeiou]/.test(role) ? 'an' : 'a'} ${role}. Sign in with this email address to accept or decline.`,
      },
      { type: 'button', label: 'See the invitation', url: link },
      { type: 'muted', text: 'If you do not know this business, ignore this email.' },
    ],
  });

// --- Contact form --------------------------------------------------------------------------------

const ENQUIRY = {
  subject: ['{store} received your message', '{store} আপনার বার্তা পেয়েছে'],
  heading: ['We received your message', 'আপনার বার্তা পেয়েছি'],
  body: [
    'Thank you for writing. The {store} team will answer by email.',
    'লেখার জন্য ধন্যবাদ। {store} ইমেইলে উত্তর দেবে।',
  ],
};

/**
 * A receipt for the contact form. Anyone can type any address there, so it repeats nothing the
 * visitor wrote: otherwise the form could be used to send text of their choice to strangers.
 */
export const enquiryAck = (brand) => {
  const copy = worded(brand, 'enquiry', ENQUIRY);
  const say = (pair) => pick(brand.lang, pair, { store: brand.name });
  return mail(brand, {
    subject: say(copy.subject),
    heading: say(copy.heading),
    blocks: [
      { type: 'text', text: say(copy.message) },
      {
        type: 'muted',
        text: say([
          'If you did not send a message, ignore this email.',
          'আপনি কোনো বার্তা না পাঠালে এই ইমেইলটি উপেক্ষা করুন।',
        ]),
      },
    ],
  });
};

export const enquiryReply = (brand, { name, subject, reply, message }) => {
  const say = (pair) => pick(brand.lang, pair, { name, store: brand.name });
  return mail(brand, {
    subject: subject
      ? `Re: ${subject}`
      : say(['{store} answered your message', '{store} উত্তর দিয়েছে']),
    heading: say(['{store} answered you', '{store} আপনাকে উত্তর দিয়েছে']),
    blocks: [
      { type: 'text', text: say(['Hi {name},', 'প্রিয় {name},']) },
      { type: 'text', text: reply },
      { type: 'callout', title: say(['You wrote', 'আপনি লিখেছেন']), text: message },
    ],
  });
};

// --- Newsletter ----------------------------------------------------------------------------------

const NEWSLETTER = {
  subject: ['Confirm your subscription to {store}', '{store}: সাবস্ক্রিপশন নিশ্চিত করুন'],
  heading: ['Confirm your subscription', 'আপনার সাবস্ক্রিপশন নিশ্চিত করুন'],
  body: [
    'Confirm that you want news and offers from {store}.',
    '{store} থেকে খবর ও অফার পেতে চান কিনা নিশ্চিত করুন।',
  ],
};

/** Double opt-in: nobody is on the list until the button is used. */
export const newsletterConfirm = (brand, { link, unsubscribe }) => {
  const copy = worded(brand, 'newsletter', NEWSLETTER);
  const say = (pair) => pick(brand.lang, pair, { store: brand.name, unsubscribe });
  return mail(brand, {
    subject: say(copy.subject),
    heading: say(copy.heading),
    blocks: [
      { type: 'text', text: say(copy.message) },
      { type: 'button', label: say(['Confirm subscription', 'নিশ্চিত করুন']), url: link },
      {
        type: 'muted',
        text: say([
          'The link works once and expires in 48 hours. If you did not ask for this, ignore this email, or remove your address here: {unsubscribe}',
          'লিংকটি একবার কাজ করবে এবং ৪৮ ঘণ্টা পর মেয়াদ শেষ হবে। আপনি না চাইলে ইমেইলটি উপেক্ষা করুন, অথবা এখানে আপনার ঠিকানা মুছুন: {unsubscribe}',
        ]),
      },
    ],
  });
};

// --- Words an owner may change -------------------------------------------------------------------

const ORDER_FIELDS = ['name', 'number', 'store'];
/**
 * Customer emails whose subject, heading and message the owner can rewrite, and the `{fields}` each
 * may use. Order facts, links, payment warnings and expiry notes stay fixed. Emails that go to an
 * address anyone can type offer no field holding a visitor's own words.
 */
export const EDITABLE = Object.freeze({
  received: { name: 'Order received', fields: ORDER_FIELDS, copy: ORDER.received },
  confirmed: { name: 'Order confirmed', fields: ORDER_FIELDS, copy: ORDER.confirmed },
  payment_rejected: {
    name: 'Payment rejected',
    fields: ORDER_FIELDS,
    copy: ORDER.payment_rejected,
  },
  processing: { name: 'Order packed', fields: ORDER_FIELDS, copy: ORDER.processing },
  shipped: { name: 'Order shipped', fields: ORDER_FIELDS, copy: ORDER.shipped },
  ready: { name: 'Ready to collect', fields: ORDER_FIELDS, copy: ORDER.ready },
  delivered: { name: 'Order delivered', fields: ORDER_FIELDS, copy: ORDER.delivered },
  collected: { name: 'Order collected', fields: ORDER_FIELDS, copy: ORDER.collected },
  cancelled: { name: 'Order cancelled', fields: ORDER_FIELDS, copy: ORDER.cancelled },
  returned: { name: 'Return received', fields: ORDER_FIELDS, copy: ORDER.returned },
  refund: { name: 'Refund recorded', fields: [...ORDER_FIELDS, 'amount'], copy: ORDER.refund },
  verify: { name: 'Confirm email', fields: ['store'], copy: ACCOUNT.verify },
  reset: { name: 'Password reset', fields: ['store'], copy: ACCOUNT.reset },
  enquiry: { name: 'Message received', fields: ['store'], copy: ENQUIRY },
  newsletter: { name: 'Newsletter confirmation', fields: ['store'], copy: NEWSLETTER },
});

/** The built-in words of one editable email, with their `{fields}` still in place. */
export function builtInText(template, lang) {
  const { copy } = EDITABLE[template];
  const at = lang === 'bn' ? 1 : 0;
  return {
    subject: copy.subject[at],
    heading: copy.heading[at],
    message: (copy.lead ?? copy.body)[at],
  };
}

// --- The store's own people ----------------------------------------------------------------------

/** Alerts for the store's team, in English like the dashboard. */
const ownerMail = (brand, parts) =>
  mail(
    { ...brand, lang: 'en' },
    {
      ...parts,
      footer: [
        `Sent to ${brand.name}'s notification address. Change what you get in Storefront, Email notifications.`,
      ],
    },
  );

export const ownerOrder = (brand, order) =>
  ownerMail(brand, {
    subject: `New order ${order.number}${order.demo ? ' (demo)' : ''}`,
    heading: 'You have a new order',
    blocks: [
      {
        type: 'facts',
        rows: [
          ['Order', order.number],
          ['Customer', order.customerName],
          ['Total', emailMoney(order.total, order.currency, 'en')],
          ['Payment', order.payment?.name ?? 'Cash on delivery'],
        ],
      },
      { type: 'button', label: 'Open orders', url: order.dashboard },
    ],
  });

export const ownerPayment = (brand, order) =>
  ownerMail(brand, {
    subject: `Check a payment for order ${order.number}${order.demo ? ' (demo)' : ''}`,
    heading: 'A payment is waiting for you',
    blocks: [
      {
        type: 'text',
        text: order.demo
          ? 'A demo payment was submitted. No real money was sent.'
          : `Find the money in your own ${order.payment.name} account before you verify it. A transaction ID alone does not prove that you were paid.`,
      },
      {
        type: 'facts',
        rows: [
          ['Order', order.number],
          ['Customer', order.customerName],
          ['Amount', emailMoney(order.payment.amount, order.currency, 'en')],
          ['Paid with', order.payment.name],
        ],
      },
      { type: 'button', label: 'Check the payment', url: order.dashboard },
    ],
  });

export const ownerEnquiry = (brand, { name, email, phone, subject, orderNumber, message, link }) =>
  ownerMail(brand, {
    subject: `New message from ${name}${subject ? `: ${subject}` : ''}`,
    heading: 'New message from your store',
    blocks: [
      {
        type: 'facts',
        rows: [
          ['From', name],
          ['Email', email],
          ...(phone ? [['Phone', phone]] : []),
          ...(subject ? [['Subject', subject]] : []),
          ...(orderNumber ? [['Order, as typed', orderNumber]] : []),
        ],
      },
      { type: 'callout', text: message },
      { type: 'button', label: 'Open the message', url: link },
      { type: 'muted', text: 'You can also answer this email; your reply goes to the customer.' },
    ],
  });

export const ownerStock = (brand, { out, low, link }) =>
  ownerMail(brand, {
    subject: `Stock to refill: ${out.length} out, ${low.length} low`,
    heading: 'Products that need stock',
    blocks: [
      out.length > 0 && {
        type: 'callout',
        title: 'Out of stock',
        text: out.map((p) => `${p.name} (${p.sku})`).join('\n'),
      },
      low.length > 0 && {
        type: 'callout',
        title: 'Running low',
        text: low.map((p) => `${p.name} (${p.sku}): ${p.stock} left`).join('\n'),
      },
      { type: 'button', label: 'Open inventory', url: link },
    ],
  });

export const ownerDaily = (brand, day) =>
  ownerMail(brand, {
    subject: `${brand.name} on ${emailDate(day.date, 'en')}: ${day.orders} ${day.orders === 1 ? 'order' : 'orders'}, ${emailMoney(day.sales, day.currency, 'en')}`,
    heading: 'Your daily summary',
    blocks: [
      {
        type: 'facts',
        rows: [
          ['Day', emailDate(day.date, 'en')],
          ['New orders', String(day.orders)],
          ['Sales', emailMoney(day.sales, day.currency, 'en')],
          ['Of that, paid', emailMoney(day.paid, day.currency, 'en')],
          ['Cancelled or returned', String(day.lost)],
          ['Customer messages', String(day.messages)],
        ],
      },
      day.best.length > 0 && {
        type: 'callout',
        title: 'Best sellers',
        text: day.best.map((p) => `${p.name}: ${p.quantity} sold`).join('\n'),
      },
      {
        type: 'callout',
        title: 'Waiting for you now',
        text: [
          `Orders to confirm: ${day.toConfirm}`,
          `Payments to check: ${day.toCheck}`,
          `Products low or out of stock: ${day.lowStock}`,
        ].join('\n'),
      },
      { type: 'button', label: 'Open dashboard', url: day.link },
    ],
  });

export const ownerFailures = (brand, { count, link }) =>
  ownerMail(brand, {
    subject: 'Some customer emails were not delivered',
    heading: 'Some customer emails were not delivered',
    blocks: [
      {
        type: 'text',
        text: `${count} customer ${count === 1 ? 'email' : 'emails'} could not be sent in the last day. Open the email settings to see them and try again.`,
      },
      { type: 'button', label: 'Open email settings', url: link },
    ],
  });

export const confirmNotifyAddress = (brand, { link }) =>
  ownerMail(brand, {
    subject: `Confirm where ${brand.name} sends store alerts`,
    heading: 'Confirm this address',
    blocks: [
      {
        type: 'text',
        text: `The owner of ${brand.name} wants order and payment alerts to come to this address. Nothing is sent here until you confirm.`,
      },
      { type: 'button', label: 'Confirm address', url: link },
      {
        type: 'muted',
        text: 'The link works once and expires in 48 hours. If you do not know this store, ignore this email.',
      },
    ],
  });

export const testEmail = (brand) =>
  ownerMail(brand, {
    subject: `Test email from ${brand.name}`,
    heading: 'Email works',
    blocks: [
      {
        type: 'text',
        text: 'This is a test from your email settings. Customers see your logo, colour and store name like this.',
      },
    ],
  });
