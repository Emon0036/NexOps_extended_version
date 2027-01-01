import { z } from 'zod';
import { businessParams, idSchema } from '../operations/operations.schemas.js';
import * as chatService from './copilotChat.service.js';
import * as service from './copilotTools.service.js';
import * as handoffService from './handoff.service.js';
import { evaluateProactiveAlerts } from './proactiveAlerts.service.js';

const isoDate = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/);

const toolBody = z.strictObject({
  tool: z.enum(service.COPILOT_TOOL_NAMES),
  conversationId: idSchema.optional(),
  question: z.string().trim().max(500).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

const chatBody = z.strictObject({
  question: z.string().trim().min(1).max(600),
  conversationId: idSchema.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

const conversationParams = z.strictObject({
  businessId: idSchema,
  id: idSchema,
});

const renameBody = z.strictObject({
  title: z.string().trim().min(1).max(120),
});

const handoffQuery = z.strictObject({
  status: z.enum(['open', 'pending', 'assigned', 'in_progress', 'resolved']).optional(),
  priority: z.enum(['normal', 'high', 'urgent']).optional(),
});

const handoffPatchBody = z.strictObject({
  status: z.enum(['pending', 'assigned', 'in_progress', 'resolved']).optional(),
  priority: z.enum(['normal', 'high', 'urgent']).optional(),
  assignedUserId: idSchema.nullable().optional(),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function copilotToolRoutes({ db, config, realtime }) {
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
      method: 'get',
      path: '/businesses/:businessId/ai/copilot/conversations/:id/messages',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: conversationParams },
      async handler(req, res) {
        res.json(
          await service.getCopilotMessages(db, req.membership, actor(req), req.valid.params.id),
        );
      },
    },
    {
      method: 'patch',
      path: '/businesses/:businessId/ai/copilot/conversations/:id',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: conversationParams, body: renameBody },
      async handler(req, res) {
        res.json(
          await service.renameCopilotConversation(
            db,
            req.membership,
            actor(req),
            req.valid.params.id,
            req.valid.body.title,
          ),
        );
      },
    },
    {
      method: 'delete',
      path: '/businesses/:businessId/ai/copilot/conversations/:id',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: conversationParams },
      async handler(req, res) {
        await service.deleteCopilotConversation(
          db,
          req.membership,
          actor(req),
          req.valid.params.id,
        );
        res.status(204).end();
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/ai/copilot/chat',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: businessParams, body: chatBody },
      async handler(req, res) {
        res.json(
          await chatService.chatWithCopilot(db, config, req.membership, actor(req), req.valid.body),
        );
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
    {
      method: 'get',
      path: '/businesses/:businessId/ai/alerts',
      access: 'business',
      capability: 'overview.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await evaluateProactiveAlerts(db, req.membership));
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/ai/handoffs',
      access: 'business',
      capability: 'inbox.read',
      schemas: { params: businessParams, query: handoffQuery },
      async handler(req, res) {
        res.json(await handoffService.listHandoffs(db, req.membership, req.valid.query));
      },
    },
    {
      method: 'patch',
      path: '/businesses/:businessId/ai/handoffs/:id',
      access: 'business',
      capability: 'inbox.reply',
      schemas: { params: conversationParams, body: handoffPatchBody },
      async handler(req, res) {
        res.json(
          await handoffService.updateHandoff(
            db,
            req.membership,
            actor(req),
            req.valid.params.id,
            req.valid.body,
            realtime,
          ),
        );
      },
    },
  ];
}
