import { z } from 'zod';
import { idSchema, resourceParams } from '../operations/operations.schemas.js';
import { conversationParams } from './ai.schemas.js';
import * as service from './orderDraft.service.js';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/));

const updateDraftBody = z.strictObject({
  customerName: z.string().trim().max(160).nullable().optional(),
  customerPhone: z.string().trim().max(32).nullable().optional(),
  deliveryAddress: z.string().trim().max(500).nullable().optional(),
  deliveryCity: z.string().trim().max(80).nullable().optional(),
  paymentMethod: z.enum(['COD', 'bKash', 'Nagad']).optional(),
  customerNote: z.string().trim().max(500).nullable().optional(),
  deliveryFee: money.optional(),
  items: z
    .array(
      z.strictObject({
        productId: idSchema,
        quantity: z.coerce.number().int().min(1).max(100),
      }),
    )
    .max(50)
    .optional(),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function orderDraftRoutes({ db }) {
  return [
    {
      method: 'post',
      path: '/businesses/:businessId/conversations/:conversationId/order-draft',
      access: 'business',
      capability: 'orders.write',
      schemas: { params: conversationParams },
      async handler(req, res) {
        res
          .status(201)
          .json(
            await service.generateConversationDraft(
              db,
              req.membership,
              actor(req),
              req.valid.params.conversationId,
            ),
          );
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/conversations/:conversationId/order-draft',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: conversationParams },
      async handler(req, res) {
        res.json(
          await service.getConversationDraft(db, req.membership, req.valid.params.conversationId),
        );
      },
    },
    {
      method: 'patch',
      path: '/businesses/:businessId/order-drafts/:id',
      access: 'business',
      capability: 'orders.write',
      schemas: { params: resourceParams, body: updateDraftBody },
      async handler(req, res) {
        res.json(
          await service.updateDraft(
            db,
            req.membership,
            actor(req),
            req.valid.params.id,
            req.valid.body,
          ),
        );
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/order-drafts/:id/confirm',
      access: 'business',
      capability: 'orders.write',
      schemas: { params: resourceParams },
      async handler(req, res) {
        res
          .status(201)
          .json(await service.confirmDraft(db, req.membership, actor(req), req.valid.params.id));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/order-drafts/:id/discard',
      access: 'business',
      capability: 'orders.write',
      schemas: { params: resourceParams },
      async handler(req, res) {
        res.json(await service.discardDraft(db, req.membership, actor(req), req.valid.params.id));
      },
    },
  ];
}
