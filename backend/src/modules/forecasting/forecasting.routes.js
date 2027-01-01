import { z } from 'zod';
import { businessParams } from '../operations/operations.schemas.js';
import * as service from './forecasting.service.js';

const forecastQuery = z.strictObject({
  days: z.coerce.number().int().min(14).max(180).optional().default(45),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export function forecastingRoutes({ db }) {
  return [
    {
      method: 'get',
      path: '/businesses/:businessId/inventory/forecast',
      access: 'business',
      capability: 'inventory.read',
      schemas: { params: businessParams, query: forecastQuery },
      async handler(req, res) {
        res.json(await service.getBusinessForecast(db, req.membership, req.valid.query));
      },
    },
  ];
}
