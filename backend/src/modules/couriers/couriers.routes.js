import { z } from 'zod';
import { businessParams, idSchema, resourceParams } from '../operations/operations.schemas.js';
import * as service from './couriers.service.js';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/));

const accountBody = z.strictObject({
  provider: z.enum(['pathao', 'steadfast', 'redx', 'manual', 'simulation']),
  displayName: z.string().trim().min(1).max(80),
  mode: z.enum(['live', 'simulation', 'manual']).default('simulation'),
  enabled: z.boolean().default(true),
  pickupAddress: z.string().trim().max(300).nullable().optional(),
  pickupPhone: z.string().trim().max(32).nullable().optional(),
  defaultDeliveryCharge: money.optional(),
  credentials: z.record(z.string().max(40), z.string().max(300)).optional(),
});

const consignmentBody = z.strictObject({
  orderId: idSchema,
  courierAccountId: idSchema,
  deliveryArea: z.string().trim().max(120).nullable().optional(),
  deliveryCharge: money.optional(),
  codAmount: money.optional(),
  manualTrackingCode: z.string().trim().max(80).optional(),
});

const statusBody = z.strictObject({
  status: z
    .enum([
      'created',
      'pickup_requested',
      'in_transit',
      'out_for_delivery',
      'delivered',
      'delivery_failed',
      'returned',
      'cancelled',
    ])
    .optional(),
  failureReason: z.string().trim().max(300).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  codSettled: z.boolean().optional(),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function courierRoutes({ db, config }) {
  return [
    {
      method: 'get',
      path: '/businesses/:businessId/couriers/accounts',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listAccounts(db, req.membership));
      },
    },
    {
      method: 'put',
      path: '/businesses/:businessId/couriers/accounts',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: businessParams, body: accountBody },
      async handler(req, res) {
        res.json(await service.saveAccount(db, config, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/couriers/consignments',
      access: 'business',
      capability: 'orders.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listConsignments(db, req.membership));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/couriers/consignments',
      access: 'business',
      capability: 'orders.write',
      schemas: { params: businessParams, body: consignmentBody },
      async handler(req, res) {
        res
          .status(201)
          .json(await service.createConsignment(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'patch',
      path: '/businesses/:businessId/couriers/consignments/:id',
      access: 'business',
      capability: 'orders.write',
      schemas: { params: resourceParams, body: statusBody },
      async handler(req, res) {
        res.json(
          await service.updateConsignmentStatus(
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
