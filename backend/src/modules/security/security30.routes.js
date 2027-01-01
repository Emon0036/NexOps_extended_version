import { z } from 'zod';
import { businessParams } from '../operations/operations.schemas.js';
import * as service from './security30.service.js';

const planBody = z.strictObject({
  plan: z.enum(['free', 'starter', 'professional', 'business']),
});

export function security30Routes({ db }) {
  return [
    {
      method: 'get',
      path: '/auth/sessions',
      access: 'authenticated',
      async handler(req, res) {
        res.json(await service.listActiveSessions(db, req.auth.userId, req.auth.sessionId));
      },
    },
    {
      method: 'post',
      path: '/auth/sessions/revoke-others',
      access: 'authenticated',
      async handler(req, res) {
        res.json(await service.revokeAllOtherSessions(db, req.auth.userId, req.auth.sessionId));
      },
    },
    {
      method: 'get',
      path: '/businesses/:businessId/entitlements',
      access: 'business',
      capability: 'business.read',
      schemas: { params: businessParams },
      async handler(req, res) {
        res.json(await service.getBusinessEntitlements(db, req.membership));
      },
    },
    {
      method: 'put',
      path: '/businesses/:businessId/entitlements',
      access: 'business',
      capability: 'settings.manage',
      schemas: { params: businessParams, body: planBody },
      async handler(req, res) {
        res.json(await service.setBusinessPlan(db, req.membership, req.valid.body.plan));
      },
    },
  ];
}
