import { retryDeadlock, withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { hashPassword, verifyPassword } from '../../shared/security/passwords.js';
import { hashToken, randomToken } from '../../shared/security/tokens.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { enqueueEmail } from '../operations/notifications.repository.js';
import { dispatch } from '../operations/notifications.service.js';
import * as repo from './accounts.repository.js';
import { MAX_ADDRESSES } from './accounts.schemas.js';
export { TOKEN_TTL_MS } from './tokenTtl.js';

/**
 * Customer accounts for one selling store (Commerce 2.2 E01C). The store is always the business
 * behind the published slug; a Facebook Page link (?ref=) never changes which account is used.
 * Self-service only: every function acts on the signed-in account or on a single-use token.
 *
 * @typedef {{ db: import('mysql2/promise').Pool, config: import('../../config/env.js').AppConfig, mailer: import('../../shared/mail/mailer.js').Mailer, logger?: import('pino').Logger }} Deps
 * @typedef {{ businessId: string, slug: string, name: string }} Store
 */

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
const invalidLink = () =>
  new AppError(400, 'INVALID_TOKEN', 'This link is invalid or has expired. Request a new one.');
const emailTaken = () =>
  new AppError(
    409,
    'EMAIL_TAKEN',
    'An account with this email already exists in this store. Sign in or reset your password.',
  );

const wrongPassword = () =>
  new AppError(400, 'WRONG_PASSWORD', 'Your current password is incorrect.', {
    issues: [
      { location: 'body', path: 'currentPassword', message: 'Your current password is incorrect.' },
    ],
  });

const isDuplicate = (error) => error?.code === 'ER_DUP_ENTRY';

/** The account as the shopper may see it. No password hash, status or internal store id. */
export function publicAccount(row) {
  return {
    id: String(row.id),
    name: row.name,
    email: row.email,
    phone: row.phone ?? null,
    emailVerified: Boolean(row.email_verified_at),
    notifications: {
      orderUpdates: Boolean(row.notify_order_updates),
      requestUpdates: Boolean(row.notify_request_updates),
    },
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export function publicAddress(row) {
  return {
    id: String(row.id),
    label: row.label ?? null,
    recipientName: row.recipient_name,
    phone: row.phone,
    line: row.line,
    area: row.area ?? null,
    city: row.city,
    isDefault: Boolean(row.is_default),
  };
}

/**
 * Queues an email about the account in the caller's transaction; `dispatch` sends it after the
 * commit. Links and their tokens are made only when it is sent (modules/email/emailBuilder.js).
 */
const queueEmail = (conn, store, accountId, template, payload = null) =>
  enqueueEmail(conn, {
    businessId: store.businessId,
    subjectId: accountId,
    eventKey: `account:${template}`,
    payload,
  });

async function createSession(conn, config, store, accountId) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + config.customers.sessionTtlSeconds * 1000);
  const sessionId = await repo.insertSession(conn, {
    businessId: store.businessId,
    accountId,
    tokenHash: hashToken(token),
    expiresAt,
  });
  return { sessionId, token, expiresAt };
}

const audit = (conn, store, accountId, action, requestId, metadata) =>
  insertAuditLog(conn, {
    action,
    resourceType: 'customer_account',
    resourceId: accountId,
    businessId: store.businessId,
    actorUserId: null,
    requestId,
    metadata,
  });

/**
 * Registers a shopper in this store and signs them in. The same email may register at another
 * store; nothing links the account to CRM customers or past orders.
 * @param {Deps} deps @param {Store} store
 */
export async function register(deps, store, input, { requestId, presentedToken }) {
  const { db, config } = deps;
  const passwordHash = await hashPassword(input.password, config.auth.bcryptCost);
  let result;
  try {
    result = await withTransaction(db, async (conn) => {
      if (presentedToken) {
        await repo.revokeSessionByToken(
          conn,
          store.businessId,
          hashToken(presentedToken),
          'logout',
        );
      }
      const accountId = await repo.insertAccount(conn, {
        businessId: store.businessId,
        email: input.email,
        passwordHash,
        name: input.name,
      });
      const session = await createSession(conn, config, store, accountId);
      const emailId = await queueEmail(conn, store, accountId, 'verify');
      await repo.markLoggedIn(conn, store.businessId, accountId);
      await audit(conn, store, accountId, 'customer.registered', requestId);
      const account = await repo.findAccount(conn, store.businessId, accountId);
      return { account, session, emailId };
    });
  } catch (error) {
    if (isDuplicate(error)) throw emailTaken();
    throw error;
  }
  await dispatch(deps, result.emailId);
  return { account: publicAccount(result.account), session: result.session };
}

/** @param {Deps} deps @param {Store} store */
export async function login({ db, config }, store, input, { presentedToken }) {
  const row = await repo.findAccountByEmail(db, store.businessId, input.email);
  const ok = await verifyPassword(input.password, row?.password_hash, config.auth.bcryptCost);
  if (!row || !ok || row.status !== 'active') throw invalidCredentials();
  const session = await withTransaction(db, async (conn) => {
    // The password may have been reset, or the account deleted, while it was being checked.
    const current = await repo.lockAccount(conn, store.businessId, String(row.id));
    if (current?.status !== 'active' || current.password_hash !== row.password_hash)
      throw invalidCredentials();
    // Signing in always starts a new session; an old (possibly planted) one is ended.
    if (presentedToken) {
      await repo.revokeSessionByToken(conn, store.businessId, hashToken(presentedToken), 'logout');
    }
    await repo.markLoggedIn(conn, store.businessId, row.id);
    return createSession(conn, config, store, String(row.id));
  });
  return { account: publicAccount(row), session };
}

/** @param {Deps} deps @param {Store} store */
export async function logout({ db }, store, presentedToken) {
  if (!presentedToken) return;
  await repo.revokeSessionByToken(db, store.businessId, hashToken(presentedToken), 'logout');
}

/**
 * Starts password recovery. The answer is the same whether or not the email has an account, and
 * the email is sent after the response path has finished its database work.
 * @param {Deps} deps @param {Store} store
 */
export async function forgotPassword(deps, store, { email }, { requestId }) {
  const { db, mailer } = deps;
  // Said before looking the address up, so it reveals nothing about who has an account.
  if (!mailer.enabled)
    throw new AppError(
      503,
      'MAIL_UNAVAILABLE',
      'This store cannot send email right now. Contact the store for help signing in.',
    );
  const row = await repo.findAccountByEmail(db, store.businessId, email);
  if (!row || row.status !== 'active') return;
  const emailId = await withTransaction(db, async (conn) => {
    await audit(conn, store, String(row.id), 'customer.password_reset_requested', requestId);
    return queueEmail(conn, store, String(row.id), 'reset');
  });
  // Not awaited: the response time must not reveal whether a message was sent.
  void dispatch(deps, emailId);
}

/**
 * Sets a new password from a reset link. The link works once (concurrent uses queue on a row
 * lock), and every session of the account is revoked, including any an attacker may hold.
 * @param {Deps} deps @param {Store} store
 */
export async function resetPassword(deps, store, { token, password }, { requestId }) {
  const { db, config } = deps;
  const passwordHash = await hashPassword(password, config.auth.bcryptCost);
  const emailId = await withTransaction(db, async (conn) => {
    const found = await repo.lockUsableToken(conn, store.businessId, hashToken(token), [
      'reset_password',
    ]);
    if (!found || !(await repo.useToken(conn, found.id))) throw invalidLink();
    const accountId = String(found.account_id);
    const row = await repo.lockAccount(conn, store.businessId, accountId);
    if (!row || row.status !== 'active') throw invalidLink();
    await repo.setPassword(conn, store.businessId, accountId, passwordHash);
    // Also a pending email change: whoever held the account before may have asked for it.
    await repo.retireTokens(conn, store.businessId, accountId, ['reset_password', 'change_email']);
    const revoked = await repo.revokeAccountSessions(
      conn,
      store.businessId,
      accountId,
      'password_reset',
    );
    await audit(conn, store, accountId, 'customer.password_reset', requestId, {
      sessionsRevoked: revoked,
    });
    return queueEmail(conn, store, accountId, 'password_changed');
  });
  await dispatch(deps, emailId);
}

/**
 * Confirms an email address from a link: either the address used at registration, or a new
 * address the shopper asked to switch to.
 * @param {Deps} deps @param {Store} store
 */
export async function verifyEmail(deps, store, { token }, { requestId }) {
  const { db } = deps;
  let result;
  try {
    result = await withTransaction(db, async (conn) => {
      const found = await repo.lockUsableToken(conn, store.businessId, hashToken(token), [
        'verify_email',
        'change_email',
      ]);
      if (!found || !(await repo.useToken(conn, found.id))) throw invalidLink();
      const accountId = String(found.account_id);
      const row = await repo.lockAccount(conn, store.businessId, accountId);
      if (!row || row.status !== 'active') throw invalidLink();
      if (found.purpose === 'verify_email') {
        if (!row.email_verified_at) {
          await repo.updateAccount(conn, store.businessId, accountId, {
            email_verified_at: new Date(),
          });
        }
        return { kind: 'verified', accountId };
      }
      await repo.updateAccount(conn, store.businessId, accountId, {
        email: found.new_email,
        email_verified_at: new Date(),
      });
      // Links sent to the old address (verification, recovery) stop working.
      await repo.retireTokens(conn, store.businessId, accountId, [
        'verify_email',
        'reset_password',
        'change_email',
      ]);
      await audit(conn, store, accountId, 'customer.email_changed', requestId);
      const emailId = await queueEmail(conn, store, accountId, 'email_changed', {
        to: row.email,
        newEmail: found.new_email,
      });
      return { kind: 'changed', accountId, emailId };
    });
  } catch (error) {
    if (isDuplicate(error)) throw emailTaken();
    throw error;
  }
  await dispatch(deps, result.emailId);
  return { status: result.kind };
}

/** @param {Deps} deps @param {Store} store */
export async function resendVerification(deps, store, customer) {
  if (customer.account.email_verified_at) return { sent: false };
  await dispatch(deps, await queueEmail(deps.db, store, customer.accountId, 'verify'));
  return { sent: true };
}

/** @param {Deps} deps @param {Store} store */
export async function updateProfile({ db }, store, customer, input) {
  const fields = {};
  if (input.name !== undefined) fields.name = input.name;
  if (input.phone !== undefined) fields.phone = input.phone;
  await repo.updateAccount(db, store.businessId, customer.accountId, fields);
  return publicAccount(await repo.findAccount(db, store.businessId, customer.accountId));
}

/** Which order emails the shopper wants. Sign-in and security emails are always sent. */
export async function updateNotifications({ db }, store, customer, input) {
  await repo.updateAccount(db, store.businessId, customer.accountId, {
    notify_order_updates: input.orderUpdates ? 1 : 0,
    notify_request_updates: input.requestUpdates ? 1 : 0,
  });
  return publicAccount(await repo.findAccount(db, store.businessId, customer.accountId));
}

/**
 * Changes the password after checking the current one. Every session ends, then this browser
 * gets a new one (rotation), so other devices must sign in again.
 * @param {Deps} deps @param {Store} store
 */
export async function changePassword(deps, store, customer, input, { requestId }) {
  const { db, config } = deps;
  const row = await repo.findAccountByEmail(db, store.businessId, customer.account.email);
  const ok = await verifyPassword(
    input.currentPassword,
    row?.password_hash,
    config.auth.bcryptCost,
  );
  if (!row || !ok) {
    throw wrongPassword();
  }
  const passwordHash = await hashPassword(input.newPassword, config.auth.bcryptCost);
  const { session, emailId } = await withTransaction(db, async (conn) => {
    await repo.setPassword(conn, store.businessId, customer.accountId, passwordHash);
    await repo.retireTokens(conn, store.businessId, customer.accountId, [
      'reset_password',
      'change_email',
    ]);
    await repo.revokeAccountSessions(
      conn,
      store.businessId,
      customer.accountId,
      'password_changed',
    );
    await audit(conn, store, customer.accountId, 'customer.password_changed', requestId);
    return {
      session: await createSession(conn, config, store, customer.accountId),
      emailId: await queueEmail(conn, store, customer.accountId, 'password_changed'),
    };
  });
  await dispatch(deps, emailId);
  return session;
}

/**
 * Asks to move the account to a new email. Nothing changes until the link sent to the new
 * address is opened; the current address is told about the request.
 * @param {Deps} deps @param {Store} store
 */
export async function requestEmailChange(deps, store, customer, input) {
  const { db, config } = deps;
  const row = await repo.findAccountByEmail(db, store.businessId, customer.account.email);
  const ok = await verifyPassword(
    input.currentPassword,
    row?.password_hash,
    config.auth.bcryptCost,
  );
  if (!row || !ok) {
    throw wrongPassword();
  }
  if (input.email === row.email) {
    throw new AppError(400, 'SAME_EMAIL', 'This is already your account email.');
  }
  if (await repo.emailTaken(db, store.businessId, input.email, customer.accountId)) {
    throw emailTaken();
  }
  const { newEmail, notice } = await withTransaction(db, async (conn) => {
    // Links for an address asked for earlier stop working now, not when the next email goes out.
    await repo.retireTokens(conn, store.businessId, customer.accountId, ['change_email']);
    const payload = { newEmail: input.email };
    return {
      newEmail: await queueEmail(conn, store, customer.accountId, 'change_email', payload),
      notice: await queueEmail(conn, store, customer.accountId, 'email_requested', {
        to: row.email,
        ...payload,
      }),
    };
  });
  await dispatch(deps, newEmail);
  await dispatch(deps, notice);
}

/**
 * Deletes the signed-in shopper's account: sessions, links, addresses, cart, wishlist and saved
 * chats go with it. Orders stay in the store's records without the link to the account, and the
 * store owner can erase the delivery details on them (operations: eraseCustomer). Orders on their
 * way are not affected, so an open order never traps someone in an account.
 * @param {Deps} deps @param {Store} store
 */
export async function deleteAccount(deps, store, customer, input, { requestId }) {
  const { db, config } = deps;
  const row = await repo.findAccountByEmail(db, store.businessId, customer.account.email);
  const ok = await verifyPassword(
    input.currentPassword,
    row?.password_hash,
    config.auth.bcryptCost,
  );
  if (!row || !ok) throw wrongPassword();
  // An order placed at the same moment can deadlock with this; the repeat then finds it committed.
  const emailId = await retryDeadlock(() =>
    withTransaction(db, async (conn) => {
      const { orders } = await repo.closeAccount(conn, store.businessId, customer.accountId);
      await audit(conn, store, customer.accountId, 'customer.account_deleted', requestId, {
        orders,
      });
      return queueEmail(conn, store, customer.accountId, 'deleted', { to: row.email });
    }),
  );
  await dispatch(deps, emailId);
}

// --- Addresses ------------------------------------------------------------------------------

/** @param {Deps} deps @param {Store} store */
export async function listAddresses({ db }, store, customer) {
  const rows = await repo.listAddresses(db, store.businessId, customer.accountId);
  return rows.map(publicAddress);
}

const addressNotFound = () => new AppError(404, 'NOT_FOUND', 'Address not found.');

/** @param {Deps} deps @param {Store} store */
export async function createAddress({ db }, store, customer, input) {
  return withTransaction(db, async (conn) => {
    // The account row lock serialises concurrent adds, so the limit and the default hold.
    await repo.lockAccount(conn, store.businessId, customer.accountId);
    const count = await repo.countAddresses(conn, store.businessId, customer.accountId);
    if (count >= MAX_ADDRESSES) {
      throw new AppError(
        409,
        'ADDRESS_LIMIT',
        `You can save up to ${MAX_ADDRESSES} addresses. Delete one first.`,
      );
    }
    const id = await repo.insertAddress(conn, store.businessId, customer.accountId, input);
    if (count === 0 || input.isDefault) {
      await repo.setDefaultAddress(conn, store.businessId, customer.accountId, id);
    }
    return publicAddress(await repo.findAddress(conn, store.businessId, customer.accountId, id));
  });
}

/** @param {Deps} deps @param {Store} store */
export async function updateAddress({ db }, store, customer, addressId, patch) {
  return withTransaction(db, async (conn) => {
    const found = await repo.findAddress(conn, store.businessId, customer.accountId, addressId);
    if (!found) throw addressNotFound();
    await repo.updateAddress(conn, store.businessId, customer.accountId, addressId, patch);
    return publicAddress(
      await repo.findAddress(conn, store.businessId, customer.accountId, addressId),
    );
  });
}

/** @param {Deps} deps @param {Store} store */
export async function setDefaultAddress({ db }, store, customer, addressId) {
  return withTransaction(db, async (conn) => {
    await repo.lockAccount(conn, store.businessId, customer.accountId);
    const found = await repo.findAddress(conn, store.businessId, customer.accountId, addressId);
    if (!found) throw addressNotFound();
    await repo.setDefaultAddress(conn, store.businessId, customer.accountId, addressId);
    const rows = await repo.listAddresses(conn, store.businessId, customer.accountId);
    return rows.map(publicAddress);
  });
}

/** Deletes an address; when it was the default, the newest remaining one becomes the default. */
export async function deleteAddress({ db }, store, customer, addressId) {
  return withTransaction(db, async (conn) => {
    await repo.lockAccount(conn, store.businessId, customer.accountId);
    const found = await repo.findAddress(conn, store.businessId, customer.accountId, addressId);
    if (!found) throw addressNotFound();
    await repo.deleteAddress(conn, store.businessId, customer.accountId, addressId);
    if (found.is_default) {
      const next = await repo.newestAddressId(conn, store.businessId, customer.accountId);
      if (next) await repo.setDefaultAddress(conn, store.businessId, customer.accountId, next);
    }
    const rows = await repo.listAddresses(conn, store.businessId, customer.accountId);
    return rows.map(publicAddress);
  });
}
