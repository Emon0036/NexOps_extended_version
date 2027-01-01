/**
 * Scoped, bounded multi-turn conversational memory (Phase 06).
 *
 * Scoped strictly by (business_id, channel, conversation_key).
 * Retains structured shopping context (current product, variant, quantity, budget,
 * delivery location, last intent, pending clarification) without storing sensitive PII.
 */

const SIZE_PATTERN = /\b(xs|s|m|l|xl|xxl|xxxl|2xl|3xl|\d{2,3}\s?ml)\b/i;
const COLOR_PATTERN =
  /\b(black|white|navy|blue|red|green|pink|grey|gray|brown|beige|maroon|olive|yellow|orange|purple|কালো|সাদা|নীল|লাল|সবুজ)\b/iu;
const BUDGET_PATTERN =
  /(?:under|within|below|budget|max|around|কম|নিচে|ভিতরে)\s*(?:bdt|tk|taka|৳)?\s*(\d{2,6})\b/iu;
const LOCATION_PATTERN =
  /\b(dhaka|chittagong|chattogram|sylhet|rajshahi|khulna|barishal|rangpur|mymensingh|mirpur|uttara|dhanmondi|gulshan|banani|mohammadpur|gazipur|narayanganj|ঢাকা|মিরপুর|উত্তরা|ধানমন্ডি|গুলশান|চট্টগ্রাম|সিলেট)\b/iu;

const EMPTY_STATE = Object.freeze({
  currentProduct: null,
  selectedVariant: null,
  color: null,
  size: null,
  quantity: null,
  budget: null,
  deliveryLocation: null,
  lastIntent: null,
  pendingClarification: null,
  pendingDraftId: null,
});

/**
 * Extracts non-PII shopping context signals from a customer message against known product names.
 * @param {string} text
 * @param {Array<{ name?: string, slug?: string }>} [products]
 */
export function extractMemorySignals(text, products = []) {
  const value = String(text ?? '');
  const lower = value.toLowerCase();
  const patch = {};

  for (const p of products) {
    const name = String(p?.name ?? '').trim();
    if (name.length >= 3 && lower.includes(name.toLowerCase())) {
      patch.currentProduct = name.slice(0, 120);
      break;
    }
  }

  const sizeMatch = value.match(SIZE_PATTERN);
  if (sizeMatch) patch.size = sizeMatch[1].toUpperCase();

  const colorMatch = value.match(COLOR_PATTERN);
  if (colorMatch) patch.color = colorMatch[1];

  const budgetMatch = value.match(BUDGET_PATTERN);
  if (budgetMatch) {
    const num = Number(budgetMatch[1]);
    if (num >= 50 && num <= 500_000) patch.budget = num;
  }

  // Quantity: avoid matching budget numbers or phone numbers
  const stripped = value.replace(/\b01\d{9}\b/g, '').replace(BUDGET_PATTERN, '');
  const qtyMatch = stripped.match(
    /(?:give\s+me|want|need|order|buy|lagbe|diben|nibo|নিব|লাগবে)?\s*\b(1|2|3|4|5|6|7|8|9|10|two|three|four|five|ekta|duita|tinta|একটা|দুইটা|তিনটা)\b/iu,
  );
  if (qtyMatch) {
    const wordMap = {
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      ekta: 1,
      duita: 2,
      tinta: 3,
      একটা: 1,
      দুইটা: 2,
      তিনটা: 3,
    };
    const raw = qtyMatch[1].toLowerCase();
    const parsed = wordMap[raw] ?? Number(raw);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 50) {
      patch.quantity = parsed;
    }
  }

  const locMatch = value.match(LOCATION_PATTERN);
  if (locMatch) patch.deliveryLocation = locMatch[1];

  if (patch.color || patch.size) {
    patch.selectedVariant = [patch.color, patch.size].filter(Boolean).join(' / ');
  }

  return patch;
}

/**
 * Merges new extracted signals into prior memory state and builds a compact prompt summary.
 */
export function mergeMemoryState(prev, patch) {
  const merged = { ...EMPTY_STATE, ...(prev ?? {}), ...(patch ?? {}) };
  if (merged.color || merged.size) {
    merged.selectedVariant = [merged.color, merged.size].filter(Boolean).join(' / ');
  }
  const parts = [];
  if (merged.currentProduct) parts.push(`Product: ${merged.currentProduct}`);
  if (merged.selectedVariant) parts.push(`Variant: ${merged.selectedVariant}`);
  if (merged.quantity) parts.push(`Qty: ${merged.quantity}`);
  if (merged.budget) parts.push(`Budget: <= ${merged.budget}`);
  if (merged.deliveryLocation) parts.push(`Location: ${merged.deliveryLocation}`);
  if (merged.lastIntent) parts.push(`Intent: ${merged.lastIntent}`);
  const summary = parts.join(' | ').slice(0, 1000) || null;
  return { state: merged, summary };
}

/**
 * Loads scoped conversational memory from MySQL.
 */
export async function loadMemory(db, businessId, channel, conversationKey) {
  const [[row]] = await db.execute(
    `SELECT state, summary, turn_count
     FROM ai_conversation_memory
     WHERE business_id = ? AND channel = ? AND conversation_key = ?
     LIMIT 1`,
    [businessId, channel, String(conversationKey)],
  );
  if (!row) return { state: { ...EMPTY_STATE }, summary: null, turnCount: 0 };
  const parsed = typeof row.state === 'string' ? JSON.parse(row.state) : row.state;
  return {
    state: { ...EMPTY_STATE, ...(parsed ?? {}) },
    summary: row.summary ?? null,
    turnCount: Number(row.turn_count ?? 0),
  };
}

/**
 * Upserts scoped conversational memory in MySQL.
 */
export async function saveMemory(db, businessId, channel, conversationKey, patch) {
  const current = await loadMemory(db, businessId, channel, conversationKey);
  const { state, summary } = mergeMemoryState(current.state, patch);
  await db.execute(
    `INSERT INTO ai_conversation_memory (business_id, channel, conversation_key, state, summary, turn_count)
     VALUES (?, ?, ?, ?, ?, 1)
     ON DUPLICATE KEY UPDATE
       state = VALUES(state),
       summary = VALUES(summary),
       turn_count = turn_count + 1,
       updated_at = CURRENT_TIMESTAMP(3)`,
    [businessId, channel, String(conversationKey), JSON.stringify(state), summary],
  );
  return { state, summary, turnCount: current.turnCount + 1 };
}
