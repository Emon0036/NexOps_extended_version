import { businessParams } from '../storefront/storefront.schemas.js';
import { methodsBody, reviewBody, reviewParams } from './payments.schemas.js';
import * as settings from './paymentSettings.service.js';
import * as service from './payments.service.js';

const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });

/**
 * Payment settings and owner verification. Reading settings shows the store's own wallet numbers,
 * so it needs payments.read; changing them or judging a payment is for owners.
 */
export function paymentRoutes({ db }) {
  const path = '/businesses/:businessId/storefront/payments';
  return [
    {
      method: 'get',
      path,
      access: 'business',
      capability: 'payments.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.set('Cache-Control', 'no-store').json(await settings.getSettings(db, req.membership));
      },
    },
    {
      method: 'put',
      path,
      access: 'business',
      capability: 'storefront.manage',
      schemas: { params: businessParams, body: methodsBody },
      async handler(req, res) {
        res
          .set('Cache-Control', 'no-store')
          .json(await settings.saveSettings(db, req.membership, actor(req), req.valid.body));
      },
    },
    {
      method: 'post',
      path: '/businesses/:businessId/orders/:id/payments/:paymentId/review',
      access: 'business',
      capability: 'payments.verify',
      schemas: { params: reviewParams, body: reviewBody },
      async handler(req, res) {
        const { params, body } = req.valid;
        res.json({
          order: await service.reviewPayment(
            db,
            req.membership,
            actor(req),
            params.id,
            params.paymentId,
            body,
          ),
        });
      },
    },
  ];
}
