import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMigrations } from '../../src/db/migrator.js';
import { chatWithCopilot } from '../../src/modules/ai/copilotChat.service.js';
import {
  deleteCopilotConversation,
  getCopilotMessages,
  listCopilotConversations,
  renameCopilotConversation,
  runCopilotTool,
} from '../../src/modules/ai/copilotTools.service.js';
import {
  createOrReuseHandoff,
  findOpenHandoff,
  listHandoffs,
  updateHandoff,
} from '../../src/modules/ai/handoff.service.js';
import { loadMemory, saveMemory } from '../../src/modules/ai/memory.service.js';
import { evaluateProactiveAlerts } from '../../src/modules/ai/proactiveAlerts.service.js';
import { createTestPool, resetTestDatabase } from './testDatabase.js';

let pool;
let ownerId;
let agentId;
let bizA;
let bizB;

beforeAll(async () => {
  pool = createTestPool();
  await resetTestDatabase(pool);
  await runMigrations(pool);

  const [u1] = await pool.execute(
    "INSERT INTO users (email, password_hash, name) VALUES ('owner@ai-test.local', 'hash', 'Owner One')",
  );
  const [u2] = await pool.execute(
    "INSERT INTO users (email, password_hash, name) VALUES ('agent@ai-test.local', 'hash', 'Agent One')",
  );
  ownerId = String(u1.insertId);
  agentId = String(u2.insertId);

  const [b1] = await pool.execute(
    "INSERT INTO businesses (name, currency, status) VALUES ('Elora Store', 'BDT', 'active')",
  );
  const [b2] = await pool.execute(
    "INSERT INTO businesses (name, currency, status) VALUES ('Soft Horizon', 'BDT', 'active')",
  );
  bizA = String(b1.insertId);
  bizB = String(b2.insertId);

  await pool.execute(
    "INSERT INTO business_members (business_id, user_id, role, status) VALUES (?, ?, 'owner', 'active'), (?, ?, 'agent', 'active'), (?, ?, 'owner', 'active')",
    [bizA, ownerId, bizA, agentId, bizB, ownerId],
  );

  // Seed customer, product, order, and expense in bizA
  const [c1] = await pool.execute(
    "INSERT INTO customers (business_id, name, phone) VALUES (?, 'Rahim', '01700000001')",
    [bizA],
  );
  const customerId = String(c1.insertId);

  const [p1] = await pool.execute(
    `INSERT INTO products (business_id, name, sku, price, cost, stock_qty, low_stock_at, status)
     VALUES (?, 'Premium Black T-Shirt', 'PBT-XL', 1200.00, 600.00, 2, 5, 'active')`,
    [bizA],
  );
  const productId = String(p1.insertId);

  const [o1] = await pool.execute(
    `INSERT INTO orders (business_id, customer_id, order_number, status, payment_status, subtotal, discount, total, currency, is_demo)
     VALUES (?, ?, 'NX-AI001', 'pending', 'pending', 2400.00, 0.00, 2400.00, 'BDT', FALSE)`,
    [bizA, customerId],
  );
  await pool.execute(
    `INSERT INTO order_items (business_id, order_id, product_id, product_name, quantity, unit_price, line_total)
     VALUES (?, ?, ?, 'Premium Black T-Shirt', 2, 1200.00, 2400.00)`,
    [bizA, o1.insertId, productId],
  );

  await pool.execute(
    `INSERT INTO expenses (business_id, category, amount, expense_date, note)
     VALUES (?, 'Marketing', 300.00, CURDATE(), 'Meta Ads')`,
    [bizA],
  );
});

afterAll(async () => {
  if (!pool) return;
  await resetTestDatabase(pool);
  await pool.end();
});

describe('Conversational Memory & Human Handoff Lifecycle (DB)', () => {
  it('persists scoped multi-turn memory and isolates across businesses', async () => {
    await saveMemory(pool, bizA, 'messenger', 'conv-1', {
      currentProduct: 'Premium Black T-Shirt',
      size: 'XL',
      quantity: 2,
    });
    const memA = await loadMemory(pool, bizA, 'messenger', 'conv-1');
    const memB = await loadMemory(pool, bizB, 'messenger', 'conv-1');
    expect(memA.state.currentProduct).toBe('Premium Black T-Shirt');
    expect(memA.state.size).toBe('XL');
    expect(memA.turnCount).toBe(1);
    expect(memB.state.currentProduct).toBeNull();
  });

  it('prevents duplicate open handoffs, escalates priority, and resolves cleanly', async () => {
    const first = await createOrReuseHandoff(pool, {
      businessId: bizA,
      channel: 'messenger',
      conversationKey: 'conv-1',
      customerName: 'Rahim',
      priority: 'normal',
      reason: 'customer_requested_human',
      summary: 'Wants to speak with support',
    });
    expect(first.created).toBe(true);
    expect(first.handoff.status).toBe('pending');

    // Second request for the same open conversation reuses the record and upgrades priority
    const second = await createOrReuseHandoff(pool, {
      businessId: bizA,
      channel: 'messenger',
      conversationKey: 'conv-1',
      priority: 'urgent',
      reason: 'payment_dispute',
    });
    expect(second.created).toBe(false);
    expect(second.handoff.id).toBe(first.handoff.id);
    expect(second.handoff.priority).toBe('urgent');

    const listed = await listHandoffs(
      pool,
      { businessId: bizA, role: 'owner' },
      { status: 'open' },
    );
    expect(listed.counts.open).toBe(1);
    expect(listed.counts.urgent).toBe(1);

    // Resolve handoff
    const resolved = await updateHandoff(
      pool,
      { businessId: bizA, role: 'owner' },
      { userId: ownerId, requestId: 'req-1' },
      first.handoff.id,
      { status: 'resolved' },
    );
    expect(resolved.handoff.status).toBe('resolved');
    expect(await findOpenHandoff(pool, bizA, 'messenger', 'conv-1')).toBeNull();
  });
});

describe('Owner Business Copilot — Tools, Chat, RBAC & Proactive Alerts (DB)', () => {
  const ownerMembership = () => ({ businessId: bizA, role: 'owner' });
  const agentMembership = () => ({ businessId: bizA, role: 'agent' });
  const ownerActor = () => ({ userId: ownerId, requestId: 'req-copilot' });
  const agentActor = () => ({ userId: agentId, requestId: 'req-agent' });

  it('distinguishes pending orders vs pending product units accurately', async () => {
    const res = await runCopilotTool(pool, ownerMembership(), ownerActor(), 'getPendingOrders', {
      bypassCache: true,
    });
    expect(res.data.pendingOrders).toBe(1);
    expect(res.data.pendingUnits).toBe(2);
  });

  it('blocks an agent from finance tools (server-side RBAC enforcement)', async () => {
    await expect(
      runCopilotTool(pool, agentMembership(), agentActor(), 'getProfitSummary'),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });

    await expect(
      chatWithCopilot(pool, { ai: { configured: false } }, agentMembership(), agentActor(), {
        question: 'What is my net operating profit this month?',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('supports multi-turn conversational chat, rename, message load, and delete', async () => {
    const turn1 = await chatWithCopilot(
      pool,
      { ai: { configured: false } },
      ownerMembership(),
      ownerActor(),
      { question: 'How many orders are pending right now?' },
    );
    expect(turn1.conversationId).toBeTruthy();
    expect(turn1.tools).toContain('getPendingOrders');
    expect(turn1.reply).toContain('1 orders');
    expect(turn1.reply).toContain('2 product units');

    // Follow-up in same conversation
    const turn2 = await chatWithCopilot(
      pool,
      { ai: { configured: false } },
      ownerMembership(),
      ownerActor(),
      { conversationId: turn1.conversationId, question: 'Compare my authorized businesses' },
    );
    expect(turn2.tools).toContain('getBusinessComparison');
    expect(turn2.tables[0].rows.length).toBe(2);

    // Rename, fetch messages, list, and delete
    await renameCopilotConversation(
      pool,
      ownerMembership(),
      ownerActor(),
      turn1.conversationId,
      'Daily Check',
    );
    const thread = await getCopilotMessages(
      pool,
      ownerMembership(),
      ownerActor(),
      turn1.conversationId,
    );
    expect(thread.conversation.title).toBe('Daily Check');
    expect(thread.messages.length).toBe(4);

    // Cross-user isolation: agent cannot read owner's conversation
    await expect(
      getCopilotMessages(pool, agentMembership(), agentActor(), turn1.conversationId),
    ).rejects.toMatchObject({ status: 404 });

    const list = await listCopilotConversations(pool, ownerMembership(), ownerActor());
    expect(list.conversations.some((c) => c.id === turn1.conversationId)).toBe(true);

    await deleteCopilotConversation(pool, ownerMembership(), ownerActor(), turn1.conversationId);
  });

  it('evaluates deterministic proactive business alerts scoped by role', async () => {
    const ownerAlerts = await evaluateProactiveAlerts(pool, ownerMembership());
    expect(ownerAlerts.alerts.some((a) => a.key === 'low_stock')).toBe(true);

    const agentAlerts = await evaluateProactiveAlerts(pool, agentMembership());
    // Agent lacks inventory.read so should not receive low_stock alert
    expect(agentAlerts.alerts.some((a) => a.key === 'low_stock')).toBe(false);
  });
});
