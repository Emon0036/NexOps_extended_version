/** Store payment methods and customer payment submissions. Every query is scoped by business. */

export async function listMethods(db, businessId) {
  const [rows] = await db.execute(
    'SELECT * FROM store_payment_methods WHERE business_id = ? ORDER BY position, id',
    [businessId],
  );
  return rows;
}

/** The method as it is now, kept from changing until the order is written. */
export async function lockMethod(conn, businessId, code) {
  const [rows] = await conn.execute(
    'SELECT * FROM store_payment_methods WHERE business_id = ? AND code = ? FOR SHARE',
    [businessId, code],
  );
  return rows[0] ?? null;
}

export async function saveMethod(conn, businessId, userId, m) {
  await conn.execute(
    `INSERT INTO store_payment_methods
       (business_id, code, name, enabled, demo, account_name, account_number, account_type,
        instructions, position, updated_by_user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) AS n
     ON DUPLICATE KEY UPDATE name = n.name, enabled = n.enabled, demo = n.demo,
       account_name = n.account_name, account_number = n.account_number,
       account_type = n.account_type, instructions = n.instructions, position = n.position,
       updated_by_user_id = n.updated_by_user_id`,
    [
      businessId,
      m.code,
      m.name,
      m.enabled ? 1 : 0,
      m.demo ? 1 : 0,
      m.accountName,
      m.accountNumber,
      m.accountType,
      m.instructions,
      String(m.position),
      userId,
    ],
  );
}

export async function removeMethods(conn, businessId, codes) {
  if (codes.length)
    await conn.query('DELETE FROM store_payment_methods WHERE business_id = ? AND code IN (?)', [
      businessId,
      codes,
    ]);
}

export async function saveCod(conn, businessId, { enabled, note, position }) {
  await conn.execute(
    'UPDATE storefronts SET cod_enabled = ?, cod_note = ?, cod_position = ? WHERE business_id = ?',
    [enabled ? 1 : 0, note, String(position), businessId],
  );
}

// --- Submissions ------------------------------------------------------------------------------

export async function insertPayment(conn, p) {
  const [result] = await conn.execute(
    `INSERT INTO order_payments
       (business_id, order_id, provider, provider_name, is_demo, receiver_number, sender_number,
        transaction_id, amount, currency)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      p.businessId,
      p.orderId,
      p.provider,
      p.providerName,
      p.demo ? 1 : 0,
      p.receiverNumber,
      p.senderNumber,
      p.transactionId,
      p.amount,
      p.currency,
    ],
  );
  return String(result.insertId);
}

/** All attempts for one order, newest first, with the reviewer's name. */
export async function listPayments(db, businessId, orderId) {
  const [rows] = await db.execute(
    `SELECT p.*, u.name AS reviewer_name FROM order_payments p
       LEFT JOIN users u ON u.id = p.reviewed_by_user_id
      WHERE p.business_id = ? AND p.order_id = ? ORDER BY p.id DESC`,
    [businessId, orderId],
  );
  return rows;
}

/** The newest attempt, locked. The caller already holds the order lock. */
export async function lockLatest(conn, businessId, orderId) {
  const [rows] = await conn.execute(
    `SELECT * FROM order_payments WHERE business_id = ? AND order_id = ?
      ORDER BY id DESC LIMIT 1 FOR UPDATE`,
    [businessId, orderId],
  );
  return rows[0] ?? null;
}

export async function countPayments(conn, businessId, orderId) {
  const [[row]] = await conn.execute(
    'SELECT COUNT(*) AS n FROM order_payments WHERE business_id = ? AND order_id = ?',
    [businessId, orderId],
  );
  return Number(row.n);
}

export async function setReviewed(
  conn,
  id,
  { status, userId, reason = null, canResubmit = false },
) {
  await conn.execute(
    `UPDATE order_payments SET status = ?, reviewed_by_user_id = ?, rejection_reason = ?,
            can_resubmit = ?, reviewed_at = CURRENT_TIMESTAMP(3)
      WHERE id = ? AND status = 'under_review'`,
    [status, userId, reason, canResubmit ? 1 : 0, id],
  );
}

export async function setRefunded(conn, businessId, orderId) {
  await conn.execute(
    `UPDATE order_payments SET status = 'refunded'
      WHERE business_id = ? AND order_id = ? AND status = 'verified'`,
    [businessId, orderId],
  );
}

export async function countAwaiting(db, businessId) {
  const [[row]] = await db.execute(
    "SELECT COUNT(*) AS n FROM order_payments WHERE business_id = ? AND status = 'under_review'",
    [businessId],
  );
  return Number(row.n);
}
