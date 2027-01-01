import { z } from 'zod';
import { businessParams, idSchema, resourceParams } from '../operations/operations.schemas.js';
import * as service from './suppliers.service.js';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/));

const supplierBody = z.strictObject({
  name: z.string().trim().min(1).max(160),
  contactName: z.string().trim().max(120).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  email: z.string().trim().email().max(254).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
  leadTimeDays: z.coerce.number().int().min(1).max(365).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const poBody = z.strictObject({
  supplierId: idSchema,
  expectedDate: z
    .string()
    .regex(/^20\d{2}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  items: z
    .array(
      z.strictObject({
        productId: idSchema,
        quantityOrdered: z.coerce.number().int().min(1).max(100000),
        unitCost: money,
      }),
    )
    .min(1)
    .max(100),
});

const financeQuery = z.strictObject({
  from: z.string().regex(/^20\d{2}-\d{2}-\d{2}$/),
  to: z.string().regex(/^20\d{2}-\d{2}-\d{2}$/),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function supplierRoutes({ db }) {
  return [
    {
      method: 'get',
      path: '/businesses/:businessId/suppliers',
      access: 'business',
      capability: 'inventory.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listSuppliers(db, req.membership));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/suppliers',
      access: 'business',
      capability: 'inventory.adjust',
      schemas: { params: businessParams, body: supplierBody },
      async handler(req, res) {
        res
          .status(201)
          .json(await service.createSupplier(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/purchase-orders',
      access: 'business',
      capability: 'inventory.adjust',
      schemas: { params: businessParams, body: poBody },
      async handler(req, res) {
        res
          .status(201)
          .json(await service.createPurchaseOrder(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/purchase-orders/:id/receive',
      access: 'business',
      capability: 'inventory.adjust',
      schemas: { params: resourceParams },
      async handler(req, res) {
        res.json(
          await service.receivePurchaseOrder(db, req.membership, actor(req), req.valid.params.id),
        );
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/finance/overview',
      access: 'business',
      capability: 'finance.read',
      schemas: { params: businessParams, query: financeQuery },
      async handler(req, res) {
        res.json(await service.getFinanceOverview(db, req.membership, req.valid.query));
      },
    },
  ];
}
