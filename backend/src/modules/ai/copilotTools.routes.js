import { z } from 'zod';
import { businessParams, idSchema } from '../operations/operations.schemas.js';
import * as service from './copilotTools.service.js';

const toolBody = z.strictObject({
  tool: z.enum([
    'getSalesSummary',
    'getProfitSummary',
    'getTopProducts',
    'getLowStockProducts',
    'getOrderStatistics',
    'getCustomerRetention',
    'getExpenseBreakdown',
    'getPaymentSummary',
    'getBusinessComparison',
    'getInventoryForecast',
  ]),
  conversationId: idSchema.optional(),
  question: z.string().trim().max(500).optional(),
  from: z
    .string()
    .regex(/^20\d{2}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^20\d{2}-\d{2}-\d{2}$/)
    .optional(),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function copilotToolRoutes({ db }) {
  return [
    {
      method: 'get',
      path: '/businesses/:businessId/ai/copilot/conversations',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listCopilotConversations(db, req.membership, actor(req)));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/ai/copilot/tool',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: businessParams, body: toolBody },
      async handler(req, res) {
        res.json(
          await service.askCopilotConversation(db, req.membership, actor(req), req.valid.body),
        );
      },
    },
  ];
}
