import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { cents, decimal, placeOrder } from '../operations/orderPlacement.js';

const NUMBER_WORDS = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
  ekta: 1,
  dui: 2,
  duita: 2,
  tin: 3,
  tinta: 3,
  char: 4,
  pach: 5,
  '১': 1,
  '২': 2,
  '৩': 3,
  '৪': 4,
  '৫': 5,
};

const CITIES = [
  'Dhaka',
  'Chattogram',
  'Chittagong',
  'Sylhet',
  'Rajshahi',
  'Khulna',
  'Barishal',
  'Rangpur',
  'Gazipur',
  'Narayanganj',
];

function normalizeDigits(text) {
  return String(text ?? '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
}

/**
 * Pure, grounded purchase-intent & structured order extractor (English, Bangla, Banglish).
 * NEVER invents products, prices, or missing fields. Matches strictly against authorized catalog.
 * @param {string[]} customerMessages
 * @param {Array<{ id: string, name: string, sku: string, price: string, stock_qty: number, variant_options?: Record<string, string>|null }>} catalog
 */
export function extractStructuredOrderDraft(customerMessages, catalog) {
  const raw = customerMessages.join('\n');
  const norm = normalizeDigits(raw);
  const lower = norm.toLowerCase();

  // 1. Phone extraction (Bangladesh 01[3-9]XXXXXXXX)
  const phoneMatch = norm.match(/(?:\+?88)?\s*(01[3-9]\d{8})\b/);
  const customerPhone = phoneMatch ? phoneMatch[1] : null;

  // 2. Customer name extraction
  const nameMatch = raw.match(
    /(?:my name is|name\s*[:=-]|i am|amar nam|আমার নাম)\s+([A-Za-z\u0980-\u09FF][A-Za-z\u0980-\u09FF '-]{1,50})/i,
  );
  const customerName = nameMatch ? nameMatch[1].trim() : null;

  // 3. Delivery address & city extraction
  const addrMatch = raw.match(
    /(?:delivery address is|address\s*[:=-]|deliver to|thikana\s*[:=-]|ঠিকানা\s*[:=-]?)\s*([^\n.!?]{4,200})/i,
  );
  const deliveryAddress = addrMatch ? addrMatch[1].trim() : null;
  const matchedCity = CITIES.find((c) => lower.includes(c.toLowerCase())) ?? null;

  // 4. Payment preference
  let paymentMethod = 'COD';
  if (/bkash|বিকাশ/i.test(raw)) paymentMethod = 'bKash';
  else if (/nagad|নগদ/i.test(raw)) paymentMethod = 'Nagad';

  // 5. Quantity detection (ignore address numbers like "Mirpur 10", "Road 5", "Sector 7")
  let detectedQty = 1;
  const qtySource = lower.replace(
    /\b(?:mirpur|sector|road|house|block|flat|floor|lane|avenue|ward|zip)\s*\d+\b/gi,
    '',
  );
  const qtyUnitMatch = qtySource.match(/\b(\d{1,2})\s*(?:pcs?|pieces?|ta|টি|টা|x)\b/);
  if (qtyUnitMatch && Number(qtyUnitMatch[1]) >= 1 && Number(qtyUnitMatch[1]) <= 20) {
    detectedQty = Number(qtyUnitMatch[1]);
  } else {
    let foundWord = false;
    for (const [word, num] of Object.entries(NUMBER_WORDS)) {
      if (new RegExp(`\\b${word}\\b`, 'i').test(qtySource)) {
        detectedQty = num;
        foundWord = true;
        break;
      }
    }
    if (!foundWord) {
      const bareNum = qtySource.match(/\b([1-9]|1\d|20)\b/);
      if (bareNum) detectedQty = Number(bareNum[1]);
    }
  }

  // 6. Grounded product matching against authorized catalog
  const matchedItems = [];
  const uncertaintyNotes = [];
  const scored = catalog
    .map((p) => {
      const tokens = [
        ...String(p.name)
          .toLowerCase()
          .split(/[^a-z0-9\u0980-\u09FF]+/),
        String(p.sku).toLowerCase(),
        ...(p.variant_options
          ? Object.values(p.variant_options).map((v) => String(v).toLowerCase())
          : []),
      ].filter((t) => t.length >= 2);
      let hits = 0;
      for (const tok of new Set(tokens)) {
        if (lower.includes(tok)) hits += tok.length >= 4 ? 2 : 1;
      }
      return { product: p, hits };
    })
    .filter((s) => s.hits >= 2)
    .sort((a, b) => b.hits - a.hits);

  if (scored.length > 0) {
    const top = scored[0].product;
    const stockQty = Number(top.stock_qty ?? 0);
    if (stockQty < detectedQty) {
      uncertaintyNotes.push(
        `Requested ${detectedQty} of "${top.name}", but only ${stockQty} in stock.`,
      );
    }
    matchedItems.push({
      productId: String(top.id),
      productName: top.name,
      sku: top.sku,
      variantOptions: top.variant_options ?? null,
      quantity: detectedQty,
      unitPrice: String(top.price),
      stockQty,
    });
    if (scored.length > 1 && scored[1].hits === scored[0].hits) {
      uncertaintyNotes.push(
        `Multiple products matched equally closely ("${top.name}" and "${scored[1].product.name}"). Confirm the exact variant before approving.`,
      );
    }
  } else {
    uncertaintyNotes.push(
      'No authorized catalog product matched confidently. Select product manually.',
    );
  }

  const missingFields = [];
  if (!customerName) missingFields.push('customerName');
  if (!customerPhone) missingFields.push('customerPhone');
  if (!deliveryAddress) missingFields.push('deliveryAddress');
  if (!matchedItems.length) missingFields.push('items');

  const intentSignals =
    /order|want|buy|need|deliver|cash on delivery|cod|bkash|nagad|অর্ডার|নিতে চাই|পাঠান|কিনব/i.test(
      raw,
    );
  const detectedIntent =
    intentSignals || matchedItems.length ? 'purchase_intent' : 'general_enquiry';
  const confidence = Math.min(
    0.98,
    (intentSignals ? 0.35 : 0.1) +
      (matchedItems.length ? 0.3 : 0) +
      (customerPhone ? 0.15 : 0) +
      (deliveryAddress ? 0.1 : 0) +
      (customerName ? 0.08 : 0),
  );

  return {
    detectedIntent,
    confidence: Number(confidence.toFixed(3)),
    customerName,
    customerPhone,
    deliveryAddress,
    deliveryCity: matchedCity,
    paymentMethod,
    customerNote: null,
    deliveryFee: matchedCity === 'Dhaka' || !matchedCity ? '80.00' : '130.00',
    items: matchedItems,
    missingFields,
    uncertaintyNotes,
  };
}

function draftDto(row) {
  if (!row) return null;
  const items = typeof row.items === 'string' ? JSON.parse(row.items) : row.items;
  const subtotalCents = items.reduce(
    (sum, item) => sum + cents(item.unitPrice) * BigInt(item.quantity),
    0n,
  );
  const feeCents = cents(row.delivery_fee ?? '0');
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    channelId: row.channel_id ? String(row.channel_id) : null,
    status: row.status,
    detectedIntent: row.detected_intent,
    confidence: Number(row.confidence),
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    deliveryAddress: row.delivery_address,
    deliveryCity: row.delivery_city,
    paymentMethod: row.payment_method,
    customerNote: row.customer_note,
    deliveryFee: row.delivery_fee,
    subtotal: decimal(subtotalCents),
    total: decimal(subtotalCents + feeCents),
    items,
    missingFields:
      typeof row.missing_fields === 'string' ? JSON.parse(row.missing_fields) : row.missing_fields,
    uncertaintyNotes:
      typeof row.uncertainty_notes === 'string'
        ? JSON.parse(row.uncertainty_notes)
        : row.uncertainty_notes,
    createdOrderId: row.created_order_id ? String(row.created_order_id) : null,
    confirmedAt: row.confirmed_at ? row.confirmed_at.toISOString() : null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export async function generateConversationDraft(db, membership, actor, conversationId) {
  const { businessId } = membership;
  const [[conv]] = await db.execute(
    `SELECT c.id, c.channel_id, ct.display_name AS contact_name
     FROM conversations c
     LEFT JOIN channel_contacts ct ON ct.id = c.contact_id
     WHERE c.business_id = ? AND c.id = ?`,
    [businessId, conversationId],
  );
  if (!conv) throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');

  const [msgs] = await db.execute(
    `SELECT id, body FROM messages
     WHERE business_id = ? AND conversation_id = ? AND direction = 'inbound'
     ORDER BY id DESC LIMIT 12`,
    [businessId, conversationId],
  );
  const customerTexts = msgs
    .reverse()
    .map((m) => m.body)
    .filter(Boolean);
  const latestMsgId = msgs.length ? msgs[msgs.length - 1].id : null;

  const [products] = await db.execute(
    `SELECT id, name, sku, price, stock_qty, variant_options
     FROM products
     WHERE business_id = ? AND status = 'active'
     ORDER BY updated_at DESC LIMIT 200`,
    [businessId],
  );
  const catalog = products.map((p) => ({
    ...p,
    variant_options:
      typeof p.variant_options === 'string' ? JSON.parse(p.variant_options) : p.variant_options,
  }));

  const extracted = extractStructuredOrderDraft(customerTexts, catalog);
  if (!extracted.customerName && conv.contact_name) {
    extracted.customerName = conv.contact_name;
    extracted.missingFields = extracted.missingFields.filter((f) => f !== 'customerName');
  }

  const draftId = await withTransaction(db, async (conn) => {
    const [res] = await conn.execute(
      `INSERT INTO messenger_order_drafts
       (business_id, conversation_id, channel_id, detected_intent, confidence,
        customer_name, customer_phone, delivery_address, delivery_city, payment_method,
        customer_note, delivery_fee, items, missing_fields, uncertainty_notes, source_message_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        businessId,
        conversationId,
        conv.channel_id,
        extracted.detectedIntent,
        extracted.confidence,
        extracted.customerName,
        extracted.customerPhone,
        extracted.deliveryAddress,
        extracted.deliveryCity,
        extracted.paymentMethod,
        extracted.customerNote,
        extracted.deliveryFee,
        JSON.stringify(extracted.items),
        JSON.stringify(extracted.missingFields),
        JSON.stringify(extracted.uncertaintyNotes),
        latestMsgId,
      ],
    );
    const id = String(res.insertId);
    await insertAuditLog(conn, {
      action: 'ai.order_draft_created',
      resourceType: 'messenger_order_draft',
      resourceId: id,
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { conversationId: String(conversationId), itemCount: extracted.items.length },
    });
    return id;
  });

  const [[saved]] = await db.execute(
    'SELECT * FROM messenger_order_drafts WHERE business_id = ? AND id = ?',
    [businessId, draftId],
  );
  return { draft: draftDto(saved) };
}

export async function getConversationDraft(db, membership, conversationId) {
  const [rows] = await db.execute(
    `SELECT * FROM messenger_order_drafts
     WHERE business_id = ? AND conversation_id = ? AND status = 'draft'
     ORDER BY id DESC LIMIT 1`,
    [membership.businessId, conversationId],
  );
  return { draft: draftDto(rows[0] ?? null) };
}

export async function updateDraft(db, membership, actor, draftId, input) {
  const { businessId } = membership;
  await withTransaction(db, async (conn) => {
    const [[row]] = await conn.execute(
      "SELECT * FROM messenger_order_drafts WHERE business_id = ? AND id = ? AND status = 'draft' FOR UPDATE",
      [businessId, draftId],
    );
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Editable order draft not found.');

    let items = typeof row.items === 'string' ? JSON.parse(row.items) : row.items;
    if (input.items) {
      // Re-validate every product against live authorized catalog prices & stock
      const resolved = [];
      for (const item of input.items) {
        const [[p]] = await conn.execute(
          "SELECT id, name, sku, price, stock_qty, variant_options FROM products WHERE business_id = ? AND id = ? AND status = 'active'",
          [businessId, item.productId],
        );
        if (!p)
          throw new AppError(404, 'PRODUCT_NOT_FOUND', `Product ${item.productId} not found.`);
        resolved.push({
          productId: String(p.id),
          productName: p.name,
          sku: p.sku,
          variantOptions:
            typeof p.variant_options === 'string'
              ? JSON.parse(p.variant_options)
              : (p.variant_options ?? null),
          quantity: item.quantity,
          unitPrice: String(p.price),
          stockQty: Number(p.stock_qty),
        });
      }
      items = resolved;
    }

    const nextName = input.customerName !== undefined ? input.customerName : row.customer_name;
    const nextPhone = input.customerPhone !== undefined ? input.customerPhone : row.customer_phone;
    const nextAddr =
      input.deliveryAddress !== undefined ? input.deliveryAddress : row.delivery_address;
    const nextCity = input.deliveryCity !== undefined ? input.deliveryCity : row.delivery_city;
    const nextPay = input.paymentMethod ?? row.payment_method;
    const nextNote = input.customerNote !== undefined ? input.customerNote : row.customer_note;
    const nextFee = input.deliveryFee ?? row.delivery_fee;

    const missing = [];
    if (!nextName) missing.push('customerName');
    if (!nextPhone) missing.push('customerPhone');
    if (!nextAddr) missing.push('deliveryAddress');
    if (!items.length) missing.push('items');

    await conn.execute(
      `UPDATE messenger_order_drafts
       SET customer_name = ?, customer_phone = ?, delivery_address = ?, delivery_city = ?,
           payment_method = ?, customer_note = ?, delivery_fee = ?, items = ?, missing_fields = ?
       WHERE business_id = ? AND id = ?`,
      [
        nextName,
        nextPhone,
        nextAddr,
        nextCity,
        nextPay,
        nextNote,
        nextFee,
        JSON.stringify(items),
        JSON.stringify(missing),
        businessId,
        draftId,
      ],
    );
  });

  const [[updated]] = await db.execute(
    'SELECT * FROM messenger_order_drafts WHERE business_id = ? AND id = ?',
    [businessId, draftId],
  );
  return { draft: draftDto(updated) };
}

export async function confirmDraft(db, membership, actor, draftId) {
  const { businessId } = membership;
  const [[draft]] = await db.execute(
    'SELECT * FROM messenger_order_drafts WHERE business_id = ? AND id = ?',
    [businessId, draftId],
  );
  if (!draft) throw new AppError(404, 'NOT_FOUND', 'Order draft not found.');
  if (draft.status === 'confirmed' && draft.created_order_id) {
    return { orderId: String(draft.created_order_id), replayed: true };
  }
  if (draft.status !== 'draft') {
    throw new AppError(409, 'DRAFT_CLOSED', 'This order draft has already been discarded.');
  }

  const items = typeof draft.items === 'string' ? JSON.parse(draft.items) : draft.items;
  if (!draft.customer_name || !draft.customer_phone || !draft.delivery_address || !items.length) {
    throw new AppError(
      400,
      'INCOMPLETE_DRAFT',
      'Fill in customer name, phone, delivery address, and at least one product before confirming.',
    );
  }

  // Find or create customer record inside this business
  let customerId;
  const [existing] = await db.execute(
    'SELECT id FROM customers WHERE business_id = ? AND phone = ? ORDER BY id ASC LIMIT 1',
    [businessId, draft.customer_phone],
  );
  if (existing.length) {
    customerId = String(existing[0].id);
  } else {
    const [ins] = await db.execute(
      'INSERT INTO customers (business_id, name, phone, city, area, status) VALUES (?, ?, ?, ?, ?, ?)',
      [
        businessId,
        draft.customer_name,
        draft.customer_phone,
        draft.delivery_city ?? null,
        draft.delivery_address.slice(0, 120),
        'new',
      ],
    );
    customerId = String(ins.insertId);
  }

  // Place order through the single transactional orderPlacement.js path with idempotent requestKey
  const placed = await placeOrder(db, {
    businessId,
    customerId,
    actor,
    source: 'manual',
    paymentMethod: draft.payment_method || 'COD',
    deliveryFee: String(draft.delivery_fee ?? '0.00'),
    discount: '0.00',
    requestKey: `messenger-draft-${draftId}`,
    shipping: {
      name: draft.customer_name,
      phone: draft.customer_phone,
      address: draft.delivery_address,
      city: draft.delivery_city ?? null,
    },
    customerNote: draft.customer_note ?? 'Confirmed from Messenger AI Order Draft',
    items: items.map((i) => ({ productId: String(i.productId), quantity: Number(i.quantity) })),
  });

  await withTransaction(db, async (conn) => {
    await conn.execute(
      `UPDATE messenger_order_drafts
       SET status = 'confirmed', created_order_id = ?, confirmed_by_user_id = ?, confirmed_at = UTC_TIMESTAMP(3)
       WHERE business_id = ? AND id = ?`,
      [placed.id, actor.userId, businessId, draftId],
    );
    await insertAuditLog(conn, {
      action: 'ai.order_draft_confirmed',
      resourceType: 'messenger_order_draft',
      resourceId: String(draftId),
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { orderId: String(placed.id), conversationId: String(draft.conversation_id) },
    });
  });

  return { orderId: String(placed.id), replayed: false };
}

export async function discardDraft(db, membership, actor, draftId) {
  const { businessId } = membership;
  const [res] = await db.execute(
    "UPDATE messenger_order_drafts SET status = 'discarded' WHERE business_id = ? AND id = ? AND status = 'draft'",
    [businessId, draftId],
  );
  if (!res.affectedRows) throw new AppError(404, 'NOT_FOUND', 'Draft not found.');
  await insertAuditLog(db, {
    action: 'ai.order_draft_discarded',
    resourceType: 'messenger_order_draft',
    resourceId: String(draftId),
    businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
  });
  return { discarded: true };
}
