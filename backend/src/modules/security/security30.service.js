import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function encodeBase32(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function decodeBase32(str) {
  const clean = String(str)
    .toUpperCase()
    .replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/**
 * RFC 6238 TOTP generator (30s step, 6 digits, SHA-1). Zero external dependencies.
 */
export function generateTotp(secretBase32, nowMs = Date.now(), stepSec = 30) {
  const counter = Math.floor(nowMs / 1000 / stepSec);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', decodeBase32(secretBase32)).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, '0');
}

export function verifyTotp(secretBase32, token, nowMs = Date.now()) {
  const clean = String(token ?? '').trim();
  if (!/^\d{6}$/.test(clean)) return false;
  const candidate = Buffer.from(clean, 'ascii');
  for (const drift of [-1, 0, 1]) {
    const expected = Buffer.from(generateTotp(secretBase32, nowMs + drift * 30_000), 'ascii');
    if (timingSafeEqual(candidate, expected)) return true;
  }
  return false;
}

export function generateBackupCodes(count = 8) {
  return Array.from({ length: count }, () =>
    `${randomBytes(2).toString('hex')}-${randomBytes(2).toString('hex')}`.toUpperCase(),
  );
}

export const hashCode = (code) =>
  createHash('sha256').update(String(code).trim().toUpperCase()).digest();

/** Active session management (Phase 13) */
export async function listActiveSessions(db, userId, currentSessionId) {
  const [rows] = await db.execute(
    `SELECT id, created_at, expires_at, last_used_at
     FROM sessions
     WHERE user_id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(3)
     ORDER BY created_at DESC LIMIT 30`,
    [userId],
  );
  return {
    sessions: rows.map((r) => ({
      id: String(r.id),
      current: String(r.id) === String(currentSessionId),
      createdAt: r.created_at.toISOString(),
      expiresAt: r.expires_at.toISOString(),
      lastUsedAt: r.last_used_at ? r.last_used_at.toISOString() : null,
    })),
  };
}

export async function revokeAllOtherSessions(db, userId, currentSessionId) {
  const [res] = await db.execute(
    `UPDATE sessions
     SET revoked_at = UTC_TIMESTAMP(3), revoked_reason = 'logout'
     WHERE user_id = ? AND revoked_at IS NULL AND id <> ?`,
    [userId, currentSessionId],
  );
  return { revokedCount: res.affectedRows };
}

/** Phase 15: SaaS Commercialization Foundation (enforcement disabled by default) */
export const SAAS_PLANS = Object.freeze({
  free: {
    code: 'free',
    name: 'Free',
    limits: {
      businesses: 1,
      teamMembers: 2,
      facebookPages: 1,
      monthlyAiCalls: 200,
      products: 100,
      automations: 3,
      advancedAnalytics: false,
    },
  },
  starter: {
    code: 'starter',
    name: 'Starter',
    limits: {
      businesses: 2,
      teamMembers: 5,
      facebookPages: 2,
      monthlyAiCalls: 1500,
      products: 1000,
      automations: 15,
      advancedAnalytics: true,
    },
  },
  professional: {
    code: 'professional',
    name: 'Professional',
    limits: {
      businesses: 5,
      teamMembers: 20,
      facebookPages: 10,
      monthlyAiCalls: 10000,
      products: 10000,
      automations: 50,
      advancedAnalytics: true,
    },
  },
  business: {
    code: 'business',
    name: 'Business',
    limits: {
      businesses: 25,
      teamMembers: 100,
      facebookPages: 50,
      monthlyAiCalls: 50000,
      products: 100000,
      automations: 200,
      advancedAnalytics: true,
    },
  },
});

export async function getBusinessEntitlements(db, membership) {
  const { businessId } = membership;
  const [[row]] = await db.execute(
    'SELECT plan, custom_limits FROM business_entitlements WHERE business_id = ?',
    [businessId],
  );
  const planCode = row?.plan ?? 'free';
  const basePlan = SAAS_PLANS[planCode] ?? SAAS_PLANS.free;
  const custom =
    typeof row?.custom_limits === 'string'
      ? JSON.parse(row.custom_limits)
      : (row?.custom_limits ?? {});

  const [[counts]] = await db.execute(
    `SELECT
       (SELECT COUNT(*) FROM products WHERE business_id = ? AND status <> 'archived') AS products,
       (SELECT COUNT(*) FROM business_members WHERE business_id = ? AND status = 'active') AS team_members,
       (SELECT COUNT(*) FROM channels WHERE business_id = ? AND status = 'connected') AS facebook_pages,
       (SELECT COUNT(*) FROM automation_rules WHERE business_id = ?) AS automations`,
    [businessId, businessId, businessId, businessId],
  );

  // Enforcement is strictly OFF by default unless explicitly enabled via env flag.
  const enforcementEnabled = process.env.ENFORCE_SUBSCRIPTION_LIMITS === 'true';

  return {
    plan: planCode,
    planName: basePlan.name,
    enforcementEnabled,
    billingActive: false,
    limits: { ...basePlan.limits, ...custom },
    usage: {
      products: Number(counts?.products ?? 0),
      teamMembers: Number(counts?.team_members ?? 0),
      facebookPages: Number(counts?.facebook_pages ?? 0),
      automations: Number(counts?.automations ?? 0),
    },
    availablePlans: Object.values(SAAS_PLANS),
  };
}

export async function setBusinessPlan(db, membership, planCode) {
  if (!SAAS_PLANS[planCode]) throw new AppError(400, 'INVALID_PLAN', 'Unknown subscription plan.');
  await withTransaction(db, async (conn) => {
    await conn.execute(
      `INSERT INTO business_entitlements (business_id, plan)
       VALUES (?, ?) ON DUPLICATE KEY UPDATE plan = VALUES(plan)`,
      [membership.businessId, planCode],
    );
  });
  return getBusinessEntitlements(db, membership);
}
