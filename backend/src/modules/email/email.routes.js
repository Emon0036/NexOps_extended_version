import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import { createMailer } from '../../shared/mail/mailer.js';
import { emailSchema, emptyBody } from '../auth/auth.schemas.js';
import { idSchema } from '../operations/operations.schemas.js';
import { businessParams } from '../storefront/storefront.schemas.js';
import { CHOICES } from './emailEvents.js';
import * as service from './emailSettings.service.js';
import { PREVIEWS } from './samples.js';

const settingsBody = z.strictObject({
  language: z.enum(['en', 'bn']),
  footerNote: z
    .union([
      z
        .string()
        .trim()
        .max(300, 'Use at most 300 characters.')
        .regex(/^[^\p{Cc}]*$/u, 'Use plain text on one line.'),
      z.null(),
    ])
    .transform((value) => value || null),
  choices: z.strictObject(
    Object.fromEntries(Object.keys(CHOICES).map((key) => [key, z.boolean()])),
  ),
});
const addressBody = z.strictObject({ email: z.union([emailSchema, z.null()]) });
const confirmBody = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is incomplete.'),
});
const previewQuery = z.strictObject({
  template: z.enum(Object.keys(PREVIEWS)),
  language: z.enum(['en', 'bn']).optional(),
});
const messageParams = z.strictObject({ businessId: idSchema, messageId: idSchema });

/** Email settings of one store. Everyone on the team may look; only owners change them. */
export function emailRoutes({ db, config, mailer, logger }) {
  const deps = { db, config, logger, mailer: mailer ?? createMailer(config.mail, logger) };
  const limit = (windowMs, max, keyGenerator) =>
    rateLimit({
      windowMs,
      limit: max,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      ...(keyGenerator ? { keyGenerator } : {}),
      handler(req, res, next) {
        next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait and try again.'));
      },
    });
  const perBusiness = (name) => (req) => `${name}:${req.membership.businessId}`;
  const sendLimit = limit(60 * 60_000, 10, perBusiness('email-send'));
  const retryLimit = limit(15 * 60_000, 30, perBusiness('email-retry'));
  const confirmLimit = limit(15 * 60_000, 20);

  const base = '/businesses/:businessId/email-settings';
  const owner = { access: 'business', capability: 'settings.manage' };
  const actor = (req) => ({ userId: req.auth.userId, requestId: req.id });
  const answer = (run) => async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await run(req));
  };
  return [
    {
      method: 'get',
      path: base,
      access: 'business',
      capability: 'storefront.read',
      schemas: { params: businessParams },
      handler: answer((req) => service.getSettings(deps, req.membership, req.auth.userId)),
    },
    {
      method: 'put',
      path: base,
      ...owner,
      schemas: { params: businessParams, body: settingsBody },
      handler: answer((req) =>
        service.saveSettings(deps, req.membership, actor(req), req.valid.body),
      ),
    },
    {
      method: 'post',
      path: `${base}/address`,
      ...owner,
      limits: [sendLimit],
      schemas: { params: businessParams, body: addressBody },
      handler: answer((req) =>
        service.setNotifyAddress(deps, req.membership, actor(req), req.valid.body.email),
      ),
    },
    {
      method: 'get',
      path: `${base}/preview`,
      access: 'business',
      capability: 'storefront.read',
      schemas: { params: businessParams, query: previewQuery },
      handler: answer((req) => service.preview(deps, req.membership, req.valid.query)),
    },
    {
      method: 'post',
      path: `${base}/test`,
      ...owner,
      limits: [sendLimit],
      schemas: { params: businessParams, body: emptyBody },
      handler: answer((req) => service.sendTest(deps, req.membership, actor(req))),
    },
    {
      method: 'post',
      path: `${base}/messages/:messageId/retry`,
      ...owner,
      limits: [retryLimit],
      schemas: { params: messageParams, body: emptyBody },
      handler: answer((req) =>
        service.retryEmail(deps, req.membership, actor(req), req.valid.params.messageId),
      ),
    },
    {
      method: 'post',
      path: '/email-address/confirm',
      access: 'public',
      limits: [confirmLimit],
      schemas: { body: confirmBody },
      handler: answer((req) => service.confirmNotifyAddress(deps, req.valid.body.token)),
    },
  ];
}
