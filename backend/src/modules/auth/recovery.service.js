import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { hashPassword } from '../../shared/security/passwords.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import * as staffTokens from '../email/staffTokens.js';
import { enqueueEmail } from '../operations/notifications.repository.js';
import { dispatch } from '../operations/notifications.service.js';
import * as repo from './auth.repository.js';

/**
 * Email confirmation and password recovery for NexOps accounts (owners and staff). Shoppers'
 * store accounts have their own tables, links and routes (modules/storeAccounts), so neither kind
 * of link can touch the other kind of account.
 */

const invalidLink = () =>
  new AppError(400, 'INVALID_TOKEN', 'This link is invalid or has expired. Request a new one.');

/** Queues an email to a user inside the caller's transaction; `dispatch` sends it. */
export const queueUserEmail = (conn, userId, template, payload = null) =>
  enqueueEmail(conn, { subjectId: userId, eventKey: `staff:${template}`, payload });

const audit = (conn, userId, action, requestId, metadata) =>
  insertAuditLog(conn, {
    action,
    resourceType: 'user',
    resourceId: userId,
    actorUserId: userId,
    requestId,
    metadata,
  });

/** The answer is the same whether or not the address has an account. */
export async function forgotPassword(deps, { email }, { requestId }) {
  // Said before looking the address up, so it reveals nothing about who has an account.
  if (!deps.mailer.enabled)
    throw new AppError(
      503,
      'MAIL_UNAVAILABLE',
      'NexOps cannot send email right now. Ask your administrator for help signing in.',
    );
  const user = await repo.findUserByEmail(deps.db, email);
  if (user?.status !== 'active') return;
  const userId = String(user.id);
  const id = await withTransaction(deps.db, async (conn) => {
    await audit(conn, userId, 'auth.password_reset_requested', requestId);
    return queueUserEmail(conn, userId, 'reset');
  });
  // Not awaited: the response time must not reveal whether a message was sent.
  void dispatch(deps, id);
}

/** Sets a new password from a link and signs the account out everywhere. */
export async function resetPassword(deps, { token, password }, { requestId }) {
  const passwordHash = await hashPassword(password, deps.auth.bcryptCost);
  const id = await withTransaction(deps.db, async (conn) => {
    const userId = await staffTokens.redeem(conn, token, 'reset_password');
    const user = userId && (await repo.findUserById(conn, userId, { forUpdate: true }));
    if (user?.status !== 'active') throw invalidLink();
    await repo.updatePasswordHash(conn, userId, passwordHash);
    await staffTokens.retireAll(conn, userId, ['reset_password']);
    // Opening the link proved that the address is theirs.
    await repo.markEmailVerified(conn, userId);
    const revoked = await repo.revokeAllUserSessions(conn, userId, 'password_reset');
    await audit(conn, userId, 'auth.password_reset', requestId, { sessionsRevoked: revoked });
    return queueUserEmail(conn, userId, 'password_changed');
  });
  await dispatch(deps, id);
}

export async function verifyEmail(deps, { token }, { requestId }) {
  const id = await withTransaction(deps.db, async (conn) => {
    const userId = await staffTokens.redeem(conn, token, 'verify_email');
    const user = userId && (await repo.findUserById(conn, userId, { forUpdate: true }));
    if (user?.status !== 'active') throw invalidLink();
    if (!(await repo.markEmailVerified(conn, userId))) return null;
    await audit(conn, userId, 'user.email_verified', requestId);
    return queueUserEmail(conn, userId, 'welcome');
  });
  await dispatch(deps, id);
}

export async function resendVerification(deps, userId) {
  if (!deps.mailer.enabled)
    throw new AppError(503, 'MAIL_UNAVAILABLE', 'NexOps cannot send email right now.');
  if (await repo.isEmailVerified(deps.db, userId)) return { sent: false };
  await dispatch(deps, await queueUserEmail(deps.db, userId, 'verify'));
  return { sent: true };
}
