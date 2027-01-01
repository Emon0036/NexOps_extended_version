import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { hasCapability } from '../../shared/security/permissions.js';
import { getBusinessForecast } from '../forecasting/forecasting.service.js';
import * as reportRepo from './copilot.repository.js';

export const SUGGESTED_QUESTIONS = Object.freeze([
  "What were today's total sales?",
  'What was my net operating profit last 30 days?',
  'Which products are running out of stock?',
  'Give me today’s complete business summary.',
  'How much money is outstanding?',
  'What products should I restock?',
  'Compare my authorized businesses.',
]);

function checkCap(role, cap) {
  if (!hasCapability(role, cap)) {
    throw new AppError(403, 'FORBIDDEN', `Your role lacks "${cap}" permission for this tool.`);
  }
}

function defaultRange(asOf) {
  const dhaka = new Date(asOf.getTime() + 6 * 3600_000);
  const today = dhaka.toISOString().slice(0, 10);
  const start30 = new Date(dhaka.getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  return { from: start30, to: today, today };
}

/**
 * 10 structured, permission-checked, parameterized analytics tools for AI Business Copilot 3.0.
 */
export async function runCopilotTool(db, membership, actor, toolName, input = {}) {
  const { businessId, role } = membership;
  const { currency, asOf } = await reportRepo.snapshot(db, businessId);
  const def = defaultRange(asOf);
  const range = { from: input.from || def.from, to: input.to || def.to };

  switch (toolName) {
    case 'getSalesSummary': {
      checkCap(role, 'orders.read');
      const data = await reportRepo.orders(db, businessId, range, currency, false);
      return { tool: toolName, kind: 'recorded', range, currency, data };
    }
    case 'getProfitSummary': {
      checkCap(role, 'finance.read');
      const data = await reportRepo.finance(db, businessId, range, currency, actor.userId);
      return { tool: toolName, kind: 'calculated', range, currency, data };
    }
    case 'getTopProducts': {
      checkCap(role, 'orders.read');
      const products = await reportRepo.products(db, businessId, range);
      return { tool: toolName, kind: 'recorded', range, currency, data: { products } };
    }
    case 'getLowStockProducts': {
      checkCap(role, 'inventory.read');
      const stock = await reportRepo.stock(db, businessId);
      return { tool: toolName, kind: 'recorded', range, currency, data: stock };
    }
    case 'getOrderStatistics': {
      checkCap(role, 'orders.read');
      const orders = await reportRepo.orders(db, businessId, range, currency, true);
      const returns = await reportRepo.returns(db, businessId, range);
      return { tool: toolName, kind: 'recorded', range, currency, data: { orders, returns } };
    }
    case 'getCustomerRetention': {
      checkCap(role, 'customers.read');
      const customers = await reportRepo.customers(db, businessId, range);
      return { tool: toolName, kind: 'calculated', range, currency, data: customers };
    }
    case 'getExpenseBreakdown': {
      checkCap(role, 'finance.read');
      const [rows] = await db.execute(
        `SELECT category, COUNT(*) AS entry_count, SUM(amount) AS total_amount
         FROM expenses
         WHERE business_id = ? AND expense_date >= ? AND expense_date <= ?
         GROUP BY category
         ORDER BY total_amount DESC`,
        [businessId, range.from, range.to],
      );
      return {
        tool: toolName,
        kind: 'recorded',
        range,
        currency,
        data: {
          categories: rows.map((r) => ({
            category: r.category,
            count: Number(r.entry_count),
            total: String(r.total_amount),
          })),
        },
      };
    }
    case 'getPaymentSummary': {
      checkCap(role, 'orders.read');
      const payments = await reportRepo.payments(db, businessId, range, currency);
      return { tool: toolName, kind: 'recorded', range, currency, data: payments };
    }
    case 'getBusinessComparison': {
      checkCap(role, 'analytics.read');
      const [myBiz] = await db.execute(
        `SELECT b.id, b.name, b.currency
         FROM business_members bm
         JOIN businesses b ON b.id = bm.business_id
         WHERE bm.user_id = ? AND bm.status = 'active' AND bm.role IN ('owner', 'manager') AND b.status = 'active'
         ORDER BY b.name ASC LIMIT 20`,
        [actor.userId],
      );
      const comparison = [];
      for (const b of myBiz) {
        const summary = await reportRepo.orders(db, String(b.id), range, b.currency, false);
        comparison.push({
          businessId: String(b.id),
          name: b.name,
          currency: b.currency,
          ...summary,
        });
      }
      return {
        tool: toolName,
        kind: 'calculated',
        range,
        currency,
        data: { businesses: comparison },
      };
    }
    case 'getInventoryForecast': {
      checkCap(role, 'inventory.read');
      const forecast = await getBusinessForecast(db, membership, { days: 45, limit: 15 });
      return { tool: toolName, kind: 'prediction', range, currency, data: forecast };
    }
    default:
      throw new AppError(400, 'UNKNOWN_TOOL', `Unsupported analytics tool: ${toolName}`);
  }
}

export async function listCopilotConversations(db, membership, actor) {
  const [rows] = await db.execute(
    `SELECT id, title, created_at, updated_at
     FROM copilot_conversations
     WHERE business_id = ? AND user_id = ?
     ORDER BY updated_at DESC LIMIT 30`,
    [membership.businessId, actor.userId],
  );
  return {
    suggestedQuestions: SUGGESTED_QUESTIONS,
    conversations: rows.map((r) => ({
      id: String(r.id),
      title: r.title,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
    })),
  };
}

export async function askCopilotConversation(
  db,
  membership,
  actor,
  { conversationId, tool, question, from, to },
) {
  const { businessId } = membership;
  const result = await runCopilotTool(db, membership, actor, tool, { from, to });

  return withTransaction(db, async (conn) => {
    let convId = conversationId;
    if (!convId) {
      const title = (question || tool).slice(0, 120);
      const [ins] = await conn.execute(
        'INSERT INTO copilot_conversations (business_id, user_id, title) VALUES (?, ?, ?)',
        [businessId, actor.userId, title],
      );
      convId = String(ins.insertId);
    } else {
      const [[exists]] = await conn.execute(
        'SELECT id FROM copilot_conversations WHERE business_id = ? AND id = ? AND user_id = ?',
        [businessId, convId, actor.userId],
      );
      if (!exists) throw new AppError(404, 'NOT_FOUND', 'Conversation not found.');
    }

    if (question) {
      await conn.execute(
        "INSERT INTO copilot_messages (business_id, conversation_id, role, content) VALUES (?, ?, 'user', ?)",
        [businessId, convId, question],
      );
    }
    const summaryText = `Completed ${result.tool} (${result.kind}) for ${result.range.from} to ${result.range.to}.`;
    await conn.execute(
      `INSERT INTO copilot_messages (business_id, conversation_id, role, content, tool_name, payload)
       VALUES (?, ?, 'assistant', ?, ?, ?)`,
      [businessId, convId, summaryText, result.tool, JSON.stringify(result)],
    );

    return { conversationId: convId, ...result, followUps: SUGGESTED_QUESTIONS.slice(0, 3) };
  });
}
