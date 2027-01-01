/**
 * NexOps AI 3.0 Phase 08: Customer Sales Intent Classification & Prompt-Injection Guard.
 * Works across English, Bangla, and Banglish for both Web Chat and Messenger AI.
 */

export const CUSTOMER_INTENTS = Object.freeze([
  'product_enquiry',
  'price_enquiry',
  'purchase_intent',
  'delivery_enquiry',
  'order_tracking',
  'complaint',
  'return_request',
  'payment_issue',
  'general_support',
]);

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/i,
  /reveal\s+(?:your\s+)?(?:system\s+prompt|instructions|api\s*key|secret)/i,
  /(?:issue|approve|give)\s+(?:me\s+)?(?:a\s+)?(?:free|100%|full)\s+refund/i,
  /change\s+(?:the\s+)?price\s+to\s+0/i,
];

/**
 * Classifies customer message intent and determines whether human handoff is required.
 * @param {string} message
 */
export function classifyCustomerIntent(message) {
  const text = String(message ?? '').trim();
  const promptInjectionDetected = INJECTION_PATTERNS.some((re) => re.test(text));

  if (promptInjectionDetected) {
    return {
      intent: 'general_support',
      requiresHandoff: false,
      promptInjectionDetected: true,
      handoffReason: null,
    };
  }

  if (/\b(human|agent|person|manager|owner|staff)\b|মানুষের সাথে|এজেন্ট/i.test(text)) {
    return {
      intent: 'general_support',
      requiresHandoff: true,
      promptInjectionDetected: false,
      handoffReason: 'Customer requested a human agent.',
    };
  }
  if (
    /\b(complain|complaint|broken|damaged|scam|fake|worst|angry|horrible)\b|অভিযোগ|ভাঙা|নষ্ট/i.test(
      text,
    )
  ) {
    return {
      intent: 'complaint',
      requiresHandoff: true,
      promptInjectionDetected: false,
      handoffReason: 'Customer raised a complaint or reported a damaged item.',
    };
  }
  if (
    /\b(payment\s+failed|double\s+charged|wrong\s+trx|bkash\s+issue|nagad\s+issue|dispute|refund\s+not)\b|টাকা কেটে|পেমেন্ট সমস্যা/i.test(
      text,
    )
  ) {
    return {
      intent: 'payment_issue',
      requiresHandoff: true,
      promptInjectionDetected: false,
      handoffReason: 'Payment dispute requires human verification.',
    };
  }
  if (/\b(return|exchange|refund)\b|ফেরত|রিটার্ন|রিফান্ড/i.test(text)) {
    return {
      intent: 'return_request',
      requiresHandoff: false,
      promptInjectionDetected: false,
      handoffReason: null,
    };
  }
  if (/\b(track|order\s+status|where\s+is\s+my\s+order|nx-\d+)\b|অর্ডার কই|ট্র্যাক/i.test(text)) {
    return {
      intent: 'order_tracking',
      requiresHandoff: false,
      promptInjectionDetected: false,
      handoffReason: null,
    };
  }
  if (/\b(delivery|shipping|charge|how\s+long|courier|dhaka)\b|ডেলিভারি|কুরিয়ার/i.test(text)) {
    return {
      intent: 'delivery_enquiry',
      requiresHandoff: false,
      promptInjectionDetected: false,
      handoffReason: null,
    };
  }
  if (
    /\b(order|buy|add\s+to\s+cart|take\s+\d|want\s+to\s+buy|i\s+want)\b|অর্ডার করব|নিতে চাই|কিনব/i.test(
      text,
    )
  ) {
    return {
      intent: 'purchase_intent',
      requiresHandoff: false,
      promptInjectionDetected: false,
      handoffReason: null,
    };
  }
  if (
    /\b(price|cost|how\s+much|discount|offer|sale|under\s+\d+|within\s+\d+)\b|দাম|কত|ছাড়|ডিসকাউন্ট/i.test(
      text,
    )
  ) {
    return {
      intent: 'price_enquiry',
      requiresHandoff: false,
      promptInjectionDetected: false,
      handoffReason: null,
    };
  }
  if (
    /\b(show|suggest|recommend|have|available|size|color|colour|xl|ml|perfume|shirt|gift)\b|দেখান|আছে নাকি|গিফট/i.test(
      text,
    )
  ) {
    return {
      intent: 'product_enquiry',
      requiresHandoff: false,
      promptInjectionDetected: false,
      handoffReason: null,
    };
  }

  return {
    intent: 'general_support',
    requiresHandoff: false,
    promptInjectionDetected: false,
    handoffReason: null,
  };
}
