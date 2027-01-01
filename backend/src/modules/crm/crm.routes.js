import { z } from 'zod';
import { businessParams, idSchema, resourceParams } from '../operations/operations.schemas.js';
import * as service from './crm.service.js';

const tagBody = z.strictObject({
  name: z.string().trim().min(1).max(40),
  color: z.enum(['neutral', 'primary', 'success', 'warning', 'danger']).optional(),
});
const assignTagsBody = z.strictObject({
  tagIds: z.array(idSchema).max(20),
});
const segmentRulesBody = z.strictObject({
  vipMinSpend: z.coerce.number().min(0).max(10_000_000),
  highValueMinAov: z.coerce.number().min(0).max(10_000_000),
  frequentMinOrders: z.coerce.number().int().min(1).max(1000),
  inactiveDays: z.coerce.number().int().min(1).max(3650),
});
const riskDecisionBody = z.strictObject({
  decision: z.enum(['approved', 'flagged']),
  reviewNote: z.string().trim().max(300).nullable().optional(),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function crmRoutes({ db }) {
  return [
    {
      method: 'get',
      path: '/businesses/:businessId/customers/:id/profile',
      access: 'business',
      capability: 'customers.read',
      schemas: { params: resourceParams },
      async handler(req, res) {
        res.json(await service.getCustomerProfile(db, req.membership, req.valid.params.id));
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/crm/tags',
      access: 'business',
      capability: 'customers.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listTags(db, req.membership));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/crm/tags',
      access: 'business',
      capability: 'customers.write',
      schemas: { params: businessParams, body: tagBody },
      async handler(req, res) {
        res
          .status(201)
          .json(await service.createTag(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'put',
      path: '/businesses/:businessId/customers/:id/tags',
      access: 'business',
      capability: 'customers.write',
      schemas: { params: resourceParams, body: assignTagsBody },
      async handler(req, res) {
        res.json(
          await service.setCustomerTags(
            db,
            req.membership,
            actor(req),
            req.valid.params.id,
            req.valid.body.tagIds,
          ),
        );
      },
    },
    {
      method: 'put',
      path: '/businesses/:businessId/crm/segment-rules',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: businessParams, body: segmentRulesBody },
      async handler(req, res) {
        res.json(await service.saveSegmentRules(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/orders/:id/risk-review',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: resourceParams },
      async handler(req, res) {
        res.json(await service.assessOrderRisk(db, req.membership, req.valid.params.id));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/orders/:id/risk-review',
      access: 'business',
      capability: 'orders.write',
      schemas: { params: resourceParams, body: riskDecisionBody },
      async handler(req, res) {
        res.json(
          await service.decideOrderRisk(
            db,
            req.membership,
            actor(req),
            req.valid.params.id,
            req.valid.body,
          ),
        );
      },
    },
  ];
}
