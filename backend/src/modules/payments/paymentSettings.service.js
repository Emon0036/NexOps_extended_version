import { randomBytes } from 'node:crypto';
import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { findStorefront } from '../storefront/storefront.repository.js';
import * as repo from './payments.repository.js';
import { DEMO_ACCOUNT, PROVIDERS, isWalletNumber } from './providers.js';

/**
 * Which payment methods a store offers. Everything here is manual: the owner types their own
 * receiving account and later checks each payment in the provider's app.
 */

const iso = (value) => (value ? new Date(value).toISOString() : null);

function methodShape(row) {
  return {
    code: row.code,
    name: row.name,
    enabled: Boolean(row.enabled),
    demo: Boolean(row.demo),
    accountName: row.account_name,
    accountNumber: row.account_number,
    accountType: row.account_type,
    instructions: row.instructions,
    position: Number(row.position),
    updatedAt: iso(row.updated_at),
  };
}

/** What a shopper may see. In demo mode the real account is never shown. */
export function publicMethod(row) {
  const demo = Boolean(row.demo);
  return {
    code: row.code,
    name: row.name,
    demo,
    ...(demo
      ? DEMO_ACCOUNT
      : {
          accountName: row.account_name,
          accountNumber: row.account_number,
          accountType: row.account_type,
        }),
    instructions: row.instructions,
    position: Number(row.position),
  };
}

/** Wallets are in taka, so a store in another currency offers none. */
export async function publicMethods(db, businessId, currency) {
  if (currency !== 'BDT') return [];
  return (await repo.listMethods(db, businessId)).filter((r) => r.enabled).map(publicMethod);
}

export async function getSettings(db, m) {
  const [store, rows, [[business]]] = await Promise.all([
    findStorefront(db, m.businessId),
    repo.listMethods(db, m.businessId),
    db.execute('SELECT currency FROM businesses WHERE id = ?', [m.businessId]),
  ]);
  return {
    configured: Boolean(store),
    currency: business.currency,
    walletsAvailable: business.currency === 'BDT',
    cod: {
      enabled: store ? Boolean(store.cod_enabled) : true,
      note: store?.cod_note ?? null,
      position: Number(store?.cod_position ?? 0),
    },
    methods: rows.map(methodShape),
    providers: Object.entries(PROVIDERS).map(([code, p]) => ({
      code,
      name: p.name,
      service: p.service,
      note: p.note ?? null,
    })),
    demoAccount: DEMO_ACCOUNT,
  };
}

function checkMethod(method, i) {
  const known = PROVIDERS[method.code];
  const issue = (path, message) => ({ location: 'body', path: `methods.${i}.${path}`, message });
  const issues = [];
  if (method.accountNumber && !isWalletNumber(method.code, method.accountNumber))
    issues.push(issue('accountNumber', 'Enter an 11-digit wallet number, such as 01712345678.'));
  if (method.enabled && !method.demo) {
    if (known?.service === 'closed')
      issues.push(issue('enabled', known.note ?? 'This service has ended.'));
    if (!method.accountName) issues.push(issue('accountName', 'Enter the account holder’s name.'));
    if (!method.accountNumber)
      issues.push(issue('accountNumber', 'Enter the wallet number customers pay to.'));
  }
  return issues;
}

/** Replaces the store's payment methods in one step, so an order never sees half a change. */
export async function saveSettings(db, m, actor, input) {
  const methods = input.methods.map((method) => {
    const code = method.code ?? `custom-${randomBytes(4).toString('hex')}`;
    return { ...method, code, name: PROVIDERS[code]?.name ?? method.name };
  });
  const issues = methods.flatMap(checkMethod);
  const names = methods.map((method) => method.name.toLowerCase());
  names.forEach((name, i) => {
    if (names.indexOf(name) !== i)
      issues.push({
        location: 'body',
        path: `methods.${i}.name`,
        message: 'Another method already has this name.',
      });
  });
  if (issues.length)
    throw new AppError(400, 'VALIDATION_FAILED', 'Some fields are invalid.', { issues });

  await withTransaction(db, async (conn) => {
    const store = await findStorefront(conn, m.businessId, { forUpdate: true });
    if (!store)
      throw new AppError(409, 'STOREFRONT_NOT_CONFIGURED', 'Save the store settings first.');
    const [[business]] = await conn.execute('SELECT currency FROM businesses WHERE id = ?', [
      m.businessId,
    ]);
    if (business.currency !== 'BDT' && methods.some((method) => method.enabled))
      throw new AppError(
        409,
        'WALLETS_NEED_BDT',
        'Mobile wallets work only for a business that sells in Bangladeshi taka.',
      );
    const before = new Map(
      (await repo.listMethods(conn, m.businessId)).map((row) => [row.code, methodShape(row)]),
    );
    const unknown = methods.find(
      (method, i) => input.methods[i].code && !PROVIDERS[method.code] && !before.has(method.code),
    );
    if (unknown) throw new AppError(404, 'NOT_FOUND', 'The requested resource was not found.');
    const kept = new Set(methods.map((method) => method.code));
    await repo.removeMethods(
      conn,
      m.businessId,
      [...before.keys()].filter((code) => !kept.has(code)),
    );
    for (const method of methods) await repo.saveMethod(conn, m.businessId, actor.userId, method);
    await repo.saveCod(conn, m.businessId, input.cod);
    await insertAuditLog(conn, {
      action: 'storefront.payments_updated',
      resourceType: 'storefront',
      resourceId: m.businessId,
      businessId: m.businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      // A changed receiving account is what a takeover would look like, so it is named here. The
      // number itself stays out of the log.
      metadata: {
        cod: input.cod.enabled,
        enabled: methods
          .filter((method) => method.enabled)
          .map((method) => `${method.code}${method.demo ? ' (demo)' : ''}`)
          .join(','),
        accountChanged: methods
          .filter(
            (method) => (before.get(method.code)?.accountNumber ?? null) !== method.accountNumber,
          )
          .map((method) => method.code)
          .join(','),
      },
    });
  });
  return getSettings(db, m);
}
