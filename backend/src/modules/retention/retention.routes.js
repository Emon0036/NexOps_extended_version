import { z } from 'zod';
import { businessParams, idSchema } from '../operations/operations.schemas.js';
import * as service from './retention.service.js';

const loyaltySettingsBody = z.strictObject({
  enabled: z.boolean(),
  pointsPerCurrency: z.coerce.number().min(0).max(100),
  currencyPerPoint: z.coerce.number().min(0).max(1000),
  minRedeemPoints: z.coerce.number().int().min(1).max(100000),
  expiryDays: z.coerce.number().int().min(30).max(3650),
});

const pointsBody = z.strictObject({
  customerId: idSchema,
  kind: z.enum(['earn', 'redeem', 'refund_adjust', 'manual']),
  points: z.coerce.number().int().min(1).max(1000000),
  note: z.string().trim().max(200).nullable().optional(),
});

const campaignBody = z.strictObject({
  subject: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(10000),
});

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

export function retentionRoutes({ db }) {
  return [
    {
      method: 'get',
      path: '/businesses/:businessId/loyalty/settings',
      access: 'business',
      capability: 'storefront.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.getLoyaltySettings(db, req.membership));
      },
    },
    {
      method: 'put',
      path: '/businesses/:businessId/loyalty/settings',
      access: 'business',
      capability: 'storefront.manage',
      schemas: { params: businessParams, body: loyaltySettingsBody },
      async handler(req, res) {
        res.json(await service.saveLoyaltySettings(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/loyalty/adjust',
      access: 'business',
      capability: 'customers.write',
      schemas: { params: businessParams, body: pointsBody },
      async handler(req, res) {
        res
          .status(201)
          .json(await service.adjustLoyaltyPoints(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/newsletter/campaigns',
      access: 'business',
      capability: 'storefront.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.listNewsletterCampaigns(db, req.membership));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/newsletter/campaigns',
      access: 'business',
      capability: 'storefront.edit',
      schemas: { params: businessParams, body: campaignBody },
      async handler(req, res) {
        res
          .status(201)
          .json(
            await service.createNewsletterCampaign(db, req.membership, actor(req), req.valid.body),
          );
      },
    },
  ];
}
