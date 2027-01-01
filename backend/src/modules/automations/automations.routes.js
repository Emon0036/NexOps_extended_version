import { z } from 'zod';
import { businessParams, resourceParams } from '../operations/operations.schemas.js';
import * as service from './automations.service.js';

const conditionSchema = z.strictObject({
  field: z.string().trim().min(1).max(40),
  op: z.enum(['eq', 'neq', 'lt', 'lte', 'gt', 'gte', 'contains']),
  value: z.union([z.string().max(120), z.number(), z.boolean()]),
});

const actionSchema = z.strictObject({
  type: z.enum([
    'send_email',
    'notify_owner',
    'create_task',
    'assign_member',
    'add_customer_tag',
    'generate_invoice',
    'generate_report',
    'request_human_review',
  ]),
  title: z.string().trim().max(160).optional(),
  template: z.string().trim().max(60).optional(),
  tag: z.string().trim().max(40).optional(),
  report: z.string().trim().max(60).optional(),
});

const ruleBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).nullable().optional(),
  enabled: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  triggerEvent: z.enum(service.AUTOMATION_TRIGGERS),
  conditions: z.array(conditionSchema).max(10).default([]),
  actions: z.array(actionSchema).min(1).max(5),
  cooldownMinutes: z.coerce.number().int().min(0).max(10080).optional(),
  maxRunsPerDay: z.coerce.number().int().min(1).max(1000).optional(),
  timezone: z.string().trim().max(60).optional(),
});

const testTriggerBody = z.strictObject({
  triggerEvent: z.enum(service.AUTOMATION_TRIGGERS),
  eventKey: z.string().trim().min(1).max(120),
  context: z.record(z.string().max(40), z.union([z.string(), z.number(), z.boolean()])).default({}),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function automationRoutes({ db }) {
  return [
    {
      method: 'get',
      path: '/businesses/:businessId/automations',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listRules(db, req.membership));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/automations',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: businessParams, body: ruleBody },
      async handler(req, res) {
        res
          .status(201)
          .json(await service.createRule(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'patch',
      path: '/businesses/:businessId/automations/:id',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: resourceParams, body: ruleBody.partial() },
      async handler(req, res) {
        res.json(
          await service.updateRule(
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
      method: 'delete',
      path: '/businesses/:businessId/automations/:id',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: resourceParams },
      async handler(req, res) {
        await service.deleteRule(db, req.membership, actor(req), req.valid.params.id);
        res.status(204).end();
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/automations/history',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listRunsAndTasks(db, req.membership));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/automations/trigger',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: businessParams, body: testTriggerBody },
      async handler(req, res) {
        const { triggerEvent, eventKey, context } = req.valid.body;
        res.json({
          results: await service.triggerAutomationEvent(
            db,
            req.membership.businessId,
            triggerEvent,
            eventKey,
            context,
          ),
        });
      },
    },
  ];
}
