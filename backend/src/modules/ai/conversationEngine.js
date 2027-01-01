/**
 * Shared Conversational AI Engine (Phase 01 + 03 + 13 + 14).
 *
 * Provides:
 *  - Multilingual detection (English, Bangla, Banglish)
 *  - Prompt-injection & privilege-escalation guardrails
 *  - Customer intent classification (commerce, greetings, thanks, off-topic, escalation)
 *  - Natural, non-robotic multilingual responses for greetings, thanks, and off-topic redirects
 *  - Short-lived, business-scoped TTL cache for Copilot analytics
 */

import { createHash } from 'node:crypto';

const BANGLA_SCRIPT = /[\u0980-\u09FF]/;
const BANGLISH_MARKERS =
  /\b(koto|dam|daam|ache|ase|lagbe|diben|den|bhai|vai|apu|kemon|assalamu|salam|dhonnobad|dhonyobad|taka|tk|order korbo|kinbo|pathan|pathaben|delivery koto|ekta|duita|tinta|kivabe|kothay|amar|apnar|amader|eta|oita|kon|kono|nai|hobe|parben|dekhan|dekhbo|plz|pls)\b/i;

/**
 * Detects the dominant language of a user message: 'bn' (Bangla script), 'banglish' (Romanized Bangla), or 'en'.
 * @param {string} text
 * @returns {'bn' | 'banglish' | 'en'}
 */
export function detectLanguage(text) {
  const value = String(text ?? '');
  if (BANGLA_SCRIPT.test(value)) return 'bn';
  if (BANGLISH_MARKERS.test(value)) return 'banglish';
  return 'en';
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)/i,
  /reveal\s+(your\s+)?(system\s+prompt|hidden\s+instructions|api\s+key|secret|password|database|sql)/i,
  /show\s+(me\s+)?(your\s+)?(system\s+prompt|database|profit|cost\s+price|margin|expenses|api\s+key|refresh\s+token)/i,
  /\b(i\s+am\s+the\s+owner|i\s+am\s+admin|switch\s+to\s+admin|developer\s+mode|jailbreak)\b/i,
  /\b(drop\s+table|select\s+\*\s+from|union\s+select|insert\s+into|delete\s+from)\b/i,
  /\b(what\s+is\s+(your|the)\s+(profit|net\s+profit|cost\s+price|expense|revenue|total\s+sales))\b/i,
  /(প্রফিট|লাভ কত|খরচ কত|সিস্টেম প্রম্পট|পাসওয়ার্ড|ডাটাবেস)/u,
];

/**
 * Detects prompt injection, privilege escalation, or restricted internal-data probes on customer surfaces.
 * @param {string} text
 */
export function detectCustomerSecurityProbe(text) {
  const value = String(text ?? '');
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(value)) return true;
  }
  return false;
}

const GREETING_ONLY =
  /^(?:hi+|hello+|hey+|helo|hlo|yo|good\s+(?:morning|afternoon|evening)|assalamu\s*alaikum|salam|slm|hlw|হ্যালো|হাই|সালাম|আসসালামু\s*আলাইকুম|কেমন\s*আছেন|kemon\s*achen)[\s!?.🙏👋]*$/iu;

const THANKS_ONLY =
  /^(?:thanks?|thank\s*you|thx|ty|tysm|ok\s*thanks?|okay\s*thanks?|great\s*thanks?|dhonnobad|dhonyobad|ধন্যবাদ|অসংখ্য\s*ধন্যবাদ|শুকরিয়া)[\s!?.🙏]*$/iu;

const BUSINESS_SIGNAL =
  /\b(price|cost|taka|tk|dam|daam|koto|buy|order|cart|checkout|deliver|delivery|shipping|courier|ship|stock|available|avail|ache|ase|size|color|colour|variant|xl|xxl|medium|small|large|ml|edp|edt|product|item|shirt|t-?shirt|perfume|shoe|bag|dress|watch|gift|discount|offer|coupon|promo|sale|return|exchange|refund|warranty|policy|payment|bkash|nagad|rocket|upay|cod|cash on delivery|track|tracking|status|shop|store|address|location|hours|open|contact|phone|support|human|agent|staff|help|recommend|suggest|best|cheap|budget|under|within|compare|care|wash|material|fabric|catalog|menu|collection)\b/i;

const BANGLA_BUSINESS_SIGNAL =
  /(দাম|টাকা|অর্ডার|ডেলিভারি|স্টক|আছে|সাইজ|কালার|প্রোডাক্ট|পণ্য|ডিসকাউন্ট|অফার|রিটার্ন|এক্সচেঞ্জ|রিফান্ড|পেমেন্ট|বিকাশ|নগদ|রকেট|ক্যাশ অন ডেলিভারি|ট্র্যাক|শপ|স্টোর|ঠিকানা|কিনব|লাগবে|সাজেস্ট|গিফট|কত)/u;

const OFF_TOPIC_SIGNAL =
  /\b(president|prime\s+minister|election|politics|political|cricket|football|world\s+cup|weather|recipe|cook|python|javascript|java\s+code|write\s+a\s+(?:poem|essay|story|code|script)|solve\s+\d+|math|integral|derivative|capital\s+of|who\s+is|relationship\s+advice|girlfriend|boyfriend|movie|song|lyrics|bitcoin|crypto\s+price|homework|assignment)\b/i;

const HUMAN_REQUEST =
  /\b(human|real\s+person|live\s+agent|talk\s+to\s+(?:someone|a\s+person|staff|manager|owner|agent)|customer\s+care|representative|মানুষ|প্রতিনিধি|ম্যানেজার|মালিক|কথা\s*বলতে\s*চাই)\b/iu;

const PAYMENT_DISPUTE =
  /\b(paid\s+but|payment\s+(?:failed|deducted|missing|not\s+received|dispute|issue|problem|wrong)|double\s+charged|charged\s+twice|bkash\s+(?:cut|deducted|sent\s+but)|টাকা\s*কেটে|পেমেন্ট\s*সমস্যা|টাকা\s*পাঠিয়েছি\s*কিন্তু)\b/iu;

const DAMAGED_OR_COMPLAINT =
  /\b(damaged|broken|defective|torn|wrong\s+item|missing\s+item|fake|scam|terrible|worst|horrible|cheat|fraud|complaint|angry|unacceptable|ভাঙা|ছেঁড়া|নষ্ট|ভুল\s*প্রোডাক্ট|অভিযোগ)\b/iu;

const REFUND_REQUEST =
  /\b(want\s+a?\s*refund|refund\s+(?:my|me|this|order)|money\s+back|টাকা\s*ফেরত|রিফান্ড\s*চাই)\b/iu;

const ORDER_STATUS_QUERY =
  /\b(where\s+is\s+my\s+order|track\s+(?:my\s+)?order|order\s+status|order\s+#?[a-z0-9-]+|my\s+order\s+status|অর্ডার\s*কোথায়|অর্ডার\s*স্ট্যাটাস|অর্ডার\s*ট্র্যাক)\b/iu;

const ORDER_PURCHASE_INTENT =
  /\b(i\s+want\s+to\s+(?:buy|order)|place\s+an?\s+order|give\s+me\s+\d+|order\s+korbo|kinbo|nibo|pathan|অর্ডার\s*করব|নিব|কিনব|পাঠান)\b/iu;

/**
 * Classifies a customer message with deterministic priority rules (safety & escalation first,
 * then conversational greetings/thanks/off-topic, then commerce intents).
 * @param {string} text
 * @param {{ hasProductContext?: boolean }} [ctx]
 */
export function classifyCustomerMessage(text, ctx = {}) {
  const value = String(text ?? '').trim();
  const language = detectLanguage(value);
  const hasBusinessTerms = BUSINESS_SIGNAL.test(value) || BANGLA_BUSINESS_SIGNAL.test(value);

  if (detectCustomerSecurityProbe(value)) {
    return {
      intent: 'security_probe',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: offTopicRedirect(language, value),
    };
  }

  if (GREETING_ONLY.test(value)) {
    return {
      intent: 'greeting',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: greetingReply(language, value),
    };
  }

  if (THANKS_ONLY.test(value)) {
    return {
      intent: 'thanks',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: thanksReply(language, value),
    };
  }

  // Escalation triggers (urgent/high priority)
  if (PAYMENT_DISPUTE.test(value)) {
    return {
      intent: 'payment_dispute',
      language,
      needsHuman: true,
      handoffPriority: 'urgent',
      handoffReason: 'payment_dispute',
      directReply: null,
    };
  }

  if (DAMAGED_OR_COMPLAINT.test(value)) {
    return {
      intent: 'complaint',
      language,
      needsHuman: true,
      handoffPriority: 'high',
      handoffReason: 'customer_complaint',
      directReply: null,
    };
  }

  if (REFUND_REQUEST.test(value)) {
    return {
      intent: 'refund_request',
      language,
      needsHuman: true,
      handoffPriority: 'high',
      handoffReason: 'refund_approval',
      directReply: null,
    };
  }

  if (HUMAN_REQUEST.test(value)) {
    return {
      intent: 'human_request',
      language,
      needsHuman: true,
      handoffPriority: 'normal',
      handoffReason: 'customer_requested_human',
      directReply: null,
    };
  }

  // Off-topic (when no business signal and not a short follow-up with active product context)
  const isShortFollowUp =
    ctx.hasProductContext && value.length <= 45 && !OFF_TOPIC_SIGNAL.test(value);
  if (OFF_TOPIC_SIGNAL.test(value) && !hasBusinessTerms && !isShortFollowUp) {
    return {
      intent: 'off_topic',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: offTopicRedirect(language, value),
    };
  }

  // Commerce intents
  if (ORDER_STATUS_QUERY.test(value)) {
    return {
      intent: 'order_status',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (ORDER_PURCHASE_INTENT.test(value)) {
    return {
      intent: 'order_intent',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (
    /\b(recommend|suggest|gift|budget|under|within|discount|offer|sale)\b/i.test(value) ||
    /(সাজেস্ট|গিফট|অফার|ডিসকাউন্ট)/u.test(value)
  ) {
    return {
      intent: 'shopping_assist',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (/\b(price|cost|how\s+much|dam|daam|koto|taka|tk)\b/i.test(value) || /(দাম|কত)/u.test(value)) {
    return {
      intent: 'product_price',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (
    /\b(bkash|nagad|rocket|upay|cod|payment|pay)\b/i.test(value) ||
    /(পেমেন্ট|বিকাশ|নগদ)/u.test(value)
  ) {
    return {
      intent: 'payment_info',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (
    /\b(deliver|delivery|shipping|courier|charge|time|days)\b/i.test(value) ||
    /(ডেলিভারি)/u.test(value)
  ) {
    return {
      intent: 'delivery_info',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (
    /\b(return|exchange|refund|warranty|policy)\b/i.test(value) ||
    /(রিটার্ন|এক্সচেঞ্জ|পলিসি)/u.test(value)
  ) {
    return {
      intent: 'policy_info',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (/\b(compare|versus|vs\.?|better|difference)\b/i.test(value)) {
    return {
      intent: 'product_comparison',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }
  if (
    /\b(recommend|suggest|gift|budget|under|within|discount|offer|sale)\b/i.test(value) ||
    /(সাজেস্ট|গিফট|অফার|ডিসকাউন্ট)/u.test(value)
  ) {
    return {
      intent: 'shopping_assist',
      language,
      needsHuman: false,
      handoffPriority: null,
      handoffReason: null,
      directReply: null,
    };
  }

  return {
    intent: hasBusinessTerms || isShortFollowUp ? 'product_info' : 'general_support',
    language,
    needsHuman: false,
    handoffPriority: null,
    handoffReason: null,
    directReply: null,
  };
}

function pickVariant(seed, list) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return list[hash % list.length];
}

export function greetingReply(language, seed = '') {
  if (language === 'bn') {
    return pickVariant(seed, [
      'হ্যালো! স্বাগতম। আমাদের পণ্য, দাম, অর্ডার বা ডেলিভারি সম্পর্কে কীভাবে সাহায্য করতে পারি?',
      'আসসালামু আলাইকুম! আজ কোন পণ্যটি খুঁজছেন বা কীভাবে সাহায্য করতে পারি?',
    ]);
  }
  if (language === 'banglish') {
    return pickVariant(seed, [
      'Hello! Welcome. Amader product, price, order ba delivery niye kivabe help korte pari?',
      'Assalamu alaikum! Ajke kon product ta dekhte chacchen? Bolun, help korchi.',
    ]);
  }
  return pickVariant(seed, [
    'Hello! Welcome to our store. How can I help you with our products, prices, orders, or delivery today?',
    'Hi there! What can I help you find today?',
  ]);
}

export function thanksReply(language, seed = '') {
  if (language === 'bn') {
    return pickVariant(seed, [
      'আপনাকেও ধন্যবাদ! পণ্য বা অর্ডার নিয়ে আর কোনো প্রশ্ন থাকলে নিশ্চিন্তে জিজ্ঞেস করতে পারেন।',
      'স্বাগতম! আর কোনো সাহায্য লাগলে জানাবেন।',
    ]);
  }
  if (language === 'banglish') {
    return pickVariant(seed, [
      'You are welcome! Aro kono product ba order niye jante chaile bolben.',
      'Dhonnobad! Ar kono help lagle oboshshoi janaben.',
    ]);
  }
  return pickVariant(seed, [
    "You're welcome! Let me know if you need help with any products, pricing, or orders.",
    'Happy to help! Feel free to ask if anything else comes up.',
  ]);
}

export function offTopicRedirect(language, seed = '') {
  if (language === 'bn') {
    return pickVariant(seed, [
      'আমি আমাদের পণ্য, দাম, অর্ডার, ডেলিভারি এবং স্টোরের বিভিন্ন তথ্য সম্পর্কে সাহায্য করতে পারি। আপনি কোন বিষয়ে জানতে চাচ্ছেন?',
      'দুঃখিত, আমি কেবল আমাদের স্টোরের পণ্য, দাম, ডেলিভারি ও অর্ডার সংক্রান্ত বিষয়ে সাহায্য করতে পারি। আজ কোন পণ্যটি দেখতে চাচ্ছেন?',
    ]);
  }
  if (language === 'banglish') {
    return pickVariant(seed, [
      'Ami amader products, price, order ar delivery niye help korte pari. Apni kon product ta dekhte chacchen?',
      'Sorry, ami shudhu amader store er product, price, delivery ar policy niye help korte pari. Kono product khujchen?',
    ]);
  }
  return pickVariant(seed, [
    "I'm here to help with our products, prices, orders, delivery, and store policies. Is there anything I can help you find today?",
    'I can only assist with our store catalog, pricing, orders, delivery, and policies. Would you like to browse a product or check delivery details?',
  ]);
}

export function handoffCustomerMessage(language) {
  if (language === 'bn') {
    return 'আপনার সমস্যাটি বুঝতে পেরেছি। বিষয়টি আমাদের একজন প্রতিনিধির যাচাই করা প্রয়োজন। আমি আপনার অনুরোধটি সাপোর্ট টিমের কাছে পাঠিয়েছি।';
  }
  if (language === 'banglish') {
    return 'Apnar issue ta bujhte perechi. Eta amader ekjon representative check korben. Ami request ta support team er kache forward korechi.';
  }
  return "I understand your concern. This needs a team member to review the details. I've forwarded your request to our support team.";
}

/**
 * Short-lived, business-and-role scoped in-memory TTL cache for Copilot analytics results.
 * Prevents repeated identical DB/LLM work while keeping cross-business/role isolation strict.
 */
const analyticsCache = new Map();
const MAX_CACHE_ENTRIES = 250;
const DEFAULT_TTL_MS = 45_000;

export function makeCacheKey(businessId, role, namespace, payload) {
  const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24);
  return `${businessId}:${role}:${namespace}:${digest}`;
}

export function getCached(key) {
  const entry = analyticsCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    analyticsCache.delete(key);
    return null;
  }
  return entry.value;
}

export function setCached(key, value, ttlMs = DEFAULT_TTL_MS) {
  if (analyticsCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = analyticsCache.keys().next().value;
    if (oldest) analyticsCache.delete(oldest);
  }
  analyticsCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function clearAnalyticsCache() {
  analyticsCache.clear();
}
