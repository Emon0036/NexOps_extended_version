import { hashToken, randomToken } from '../../shared/security/tokens.js';

/** Single-use links for NexOps accounts. Store accounts keep theirs in customer_tokens, apart. */

const MINUTES = { verify_email: 48 * 60, reset_password: 30 };

/** Makes a link token. Only its hash is stored. `retire` ends the older links of this kind. */
export async function issue(db, userId, purpose, retire) {
  const token = randomToken();
  if (retire) await retireAll(db, userId, [purpose]);
  await db.execute(
    `INSERT INTO user_tokens (user_id, purpose, token_hash, expires_at)
     VALUES (?, ?, ?, CURRENT_TIMESTAMP(3) + INTERVAL ? MINUTE)`,
    [userId, purpose, hashToken(token), String(MINUTES[purpose])],
  );
  return token;
}

export async function retireAll(db, userId, purposes) {
  const [rows] = await db.query(
    'SELECT id FROM user_tokens WHERE user_id = ? AND purpose IN (?) AND used_at IS NULL',
    [userId, purposes],
  );
  // By id, so that an empty range is never locked and parallel sign-ups cannot deadlock.
  if (rows.length)
    await db.query('UPDATE user_tokens SET used_at = CURRENT_TIMESTAMP(3) WHERE id IN (?)', [
      rows.map((r) => r.id),
    ]);
}

/** Uses a link once; parallel uses queue on the row and only the first one gets the user id. */
export async function redeem(conn, token, purpose) {
  const [rows] = await conn.execute(
    `SELECT id, user_id FROM user_tokens
      WHERE token_hash = ? AND purpose = ? AND used_at IS NULL
        AND expires_at > CURRENT_TIMESTAMP(3) FOR UPDATE`,
    [hashToken(token), purpose],
  );
  if (!rows[0]) return null;
  await conn.execute('UPDATE user_tokens SET used_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [
    rows[0].id,
  ]);
  return String(rows[0].user_id);
}
