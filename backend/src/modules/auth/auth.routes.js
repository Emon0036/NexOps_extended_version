import { rateLimit } from 'express-rate-limit';
import { currentOrNewCsrfToken, issueCsrfToken } from '../../middleware/csrf.js';
import { AppError } from '../../shared/errors.js';
import { createMailer } from '../../shared/mail/mailer.js';
import {
  clearSessionCookies,
  cookieNames,
  setSessionCookies,
} from '../../shared/security/cookies.js';
import {
  emailSchema,
  changePasswordBody,
  emptyBody,
  forgotBody,
  loginBody,
  profileBody,
  registerBody,
  resetBody,
  verifyBody,
} from './auth.schemas.js';
import * as service from './auth.service.js';
import * as repo from './auth.repository.js';
import * as recovery from './recovery.service.js';

const FIFTEEN_MINUTES = 15 * 60_000;

/** Rate limiter returning the standard 429 envelope. In-memory: one process (see SECURITY.md). */
function limiter(options) {
  return rateLimit({
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...options,
    handler(req, res, next) {
      next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Please wait and try again.'));
    },
  });
}

/** Per-account key for login throttling; falls back to a constant bucket for malformed input. */
const emailKey = (prefix) => (req) => {
  const parsed = emailSchema.safeParse(req.body?.email);
  return `${prefix}:${parsed.success ? parsed.data : 'invalid'}`;
};

/**
 * Authentication routes under /api/v1/auth. Every state-changing route is also covered by the
 * global Origin and CSRF checks in app.js.
 * @param {{ db: import('mysql2/promise').Pool, config: import('../../config/env.js').AppConfig }} deps
 * @returns {import('../../routing/registerRoutes.js').RouteDefinition[]}
 */
export function authRoutes({ db, config, mailer, logger }) {
  const auth = config.auth;
  const deps = { db, auth, config, logger, mailer: mailer ?? createMailer(config.mail, logger) };
  const names = cookieNames(auth);
  const context = (req) => ({
    requestId: req.id,
    presentedRefreshToken: req.cookies?.[names.refresh],
  });

  const loginIpLimit = limiter({ windowMs: FIFTEEN_MINUTES, limit: 20 });
  // Counts failures only, per normalized email, so one account cannot be brute-forced from many IPs.
  const loginAccountLimit = limiter({
    windowMs: FIFTEEN_MINUTES,
    limit: 5,
    skipSuccessfulRequests: true,
    keyGenerator: emailKey('login'),
  });
  const registerLimit = limiter({ windowMs: 60 * 60_000, limit: 10 });
  const refreshLimit = limiter({ windowMs: FIFTEEN_MINUTES, limit: 60 });
  const passwordChangeLimit = limiter({
    windowMs: FIFTEEN_MINUTES,
    limit: 5,
    keyGenerator: (req) => `password:${req.auth.userId}`,
  });

  const profileLimit = limiter({
    windowMs: FIFTEEN_MINUTES,
    limit: 10,
    keyGenerator: (req) => `profile:${req.auth.userId}`,
  });

  const forgotIpLimit = limiter({ windowMs: FIFTEEN_MINUTES, limit: 10 });
  const forgotEmailLimit = limiter({
    windowMs: 60 * 60_000,
    limit: 3,
    keyGenerator: emailKey('forgot'),
  });
  const linkLimit = limiter({ windowMs: FIFTEEN_MINUTES, limit: 20 });
  const resendLimit = limiter({
    windowMs: 60 * 60_000,
    limit: 5,
    keyGenerator: (req) => `verify:${req.auth.userId}`,
  });

  return [
    {
      method: 'post',
      path: '/auth/password/forgot',
      access: 'public',
      limits: [forgotIpLimit, forgotEmailLimit],
      schemas: { body: forgotBody },
      async handler(req, res) {
        await recovery.forgotPassword(deps, req.valid.body, { requestId: req.id });
        res.set('Cache-Control', 'no-store').status(202).json({ received: true });
      },
    },
    {
      method: 'post',
      path: '/auth/password/reset',
      access: 'public',
      limits: [linkLimit],
      schemas: { body: resetBody },
      async handler(req, res) {
        await recovery.resetPassword(deps, req.valid.body, { requestId: req.id });
        res.set('Cache-Control', 'no-store').status(204).end();
      },
    },
    {
      method: 'post',
      path: '/auth/email/verify',
      access: 'public',
      limits: [linkLimit],
      schemas: { body: verifyBody },
      async handler(req, res) {
        await recovery.verifyEmail(deps, req.valid.body, { requestId: req.id });
        res.set('Cache-Control', 'no-store').status(204).end();
      },
    },
    {
      method: 'get',
      path: '/auth/email',
      access: 'authenticated',
      async handler(req, res) {
        res.set('Cache-Control', 'no-store').json({
          confirmed: await repo.isEmailVerified(db, req.auth.userId),
          available: deps.mailer.enabled,
        });
      },
    },
    {
      method: 'post',
      path: '/auth/email/resend',
      access: 'authenticated',
      limits: [resendLimit],
      schemas: { body: emptyBody },
      async handler(req, res) {
        res.json(await recovery.resendVerification(deps, req.auth.userId));
      },
    },
    {
      method: 'get',
      path: '/auth/csrf',
      access: 'public',
      handler(req, res) {
        res
          .set('Cache-Control', 'no-store')
          .json({ csrfToken: currentOrNewCsrfToken(req, res, auth) });
      },
    },
    {
      method: 'post',
      path: '/auth/register',
      access: 'public',
      limits: [registerLimit],
      schemas: { body: registerBody },
      async handler(req, res) {
        const { user, tokens } = await service.register(deps, req.valid.body, context(req));
        setSessionCookies(res, auth, tokens);
        res
          .set('Cache-Control', 'no-store')
          .status(201)
          .json({ user, csrfToken: issueCsrfToken(res, auth) });
      },
    },
    {
      method: 'post',
      path: '/auth/login',
      access: 'public',
      limits: [loginIpLimit, loginAccountLimit],
      schemas: { body: loginBody },
      async handler(req, res) {
        const { user, tokens } = await service.login(deps, req.valid.body, context(req));
        setSessionCookies(res, auth, tokens);
        res.set('Cache-Control', 'no-store').json({ user, csrfToken: issueCsrfToken(res, auth) });
      },
    },
    {
      method: 'post',
      path: '/auth/refresh',
      access: 'public',
      limits: [refreshLimit],
      schemas: { body: emptyBody },
      async handler(req, res) {
        try {
          const tokens = await service.refresh(deps, req.cookies?.[names.refresh], {
            requestId: req.id,
          });
          setSessionCookies(res, auth, tokens);
          res.set('Cache-Control', 'no-store').status(204).end();
        } catch (error) {
          // A dead session must not leave cookies behind; a 409 race keeps the newer cookies.
          if (error instanceof AppError && error.status === 401) clearSessionCookies(res, auth);
          throw error;
        }
      },
    },
    {
      method: 'get',
      path: '/auth/me',
      access: 'authenticated',
      handler(req, res) {
        res.json({ user: req.auth.user });
      },
    },
    {
      method: 'patch',
      path: '/auth/me',
      access: 'authenticated',
      limits: [profileLimit],
      schemas: { body: profileBody },
      async handler(req, res) {
        res.json(
          await service.updateProfile(deps, req.auth, req.valid.body, { requestId: req.id }),
        );
      },
    },
    {
      method: 'post',
      path: '/auth/logout',
      access: 'authenticated',
      schemas: { body: emptyBody },
      async handler(req, res) {
        await service.logout(deps, req.auth, { requestId: req.id });
        clearSessionCookies(res, auth);
        res.status(204).end();
      },
    },
    {
      method: 'post',
      path: '/auth/logout-all',
      access: 'authenticated',
      schemas: { body: emptyBody },
      async handler(req, res) {
        await service.logoutAll(deps, req.auth, { requestId: req.id });
        clearSessionCookies(res, auth);
        res.status(204).end();
      },
    },
    {
      method: 'post',
      path: '/auth/change-password',
      access: 'authenticated',
      limits: [passwordChangeLimit],
      schemas: { body: changePasswordBody },
      async handler(req, res) {
        const { user, tokens } = await service.changePassword(deps, req.auth, req.valid.body, {
          requestId: req.id,
        });
        setSessionCookies(res, auth, tokens);
        res.json({ user });
      },
    },
  ];
}
