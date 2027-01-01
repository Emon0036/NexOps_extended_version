import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { encryptPageToken } from '../messenger/messenger.crypto.js';
import { insertOrderEvent, findOrder } from '../operations/operations.repository.js';
import {
  COURIER_PROVIDERS,
  dispatchConsignment,
  estimateDeliveryCharge,
} from './courier.adapters.js';

const accountDto = (r) => ({
  id: String(r.id),
  provider: r.provider,
  displayName: r.display_name,
  mode: r.mode,
  enabled: Boolean(r.enabled),
  pickupAddress: r.pickup_address,
  pickupPhone: r.pickup_phone,
  defaultDeliveryCharge: r.default_delivery_charge,
  hasCredentials: Boolean(r.credentials_ciphertext),
  updatedAt: r.updated_at.toISOString(),
});

const consignmentDto = (r) => ({
  id: String(r.id),
  orderId: String(r.order_id),
  orderNumber: r.order_number ?? null,
  courierAccountId: String(r.courier_account_id),
  provider: r.provider,
  isSimulation: Boolean(r.is_simulation),
  consignmentId: r.consignment_id,
  trackingCode: r.tracking_code,
  deliveryArea: r.delivery_area,
  deliveryCharge: r.delivery_charge,
  codAmount: r.cod_amount,
  codSettled: Boolean(r.cod_settled),
  codSettledAt: r.cod_settled_at ? r.cod_settled_at.toISOString() : null,
  status: r.status,
  failureReason: r.failure_reason,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

export async function listAccounts(db, membership) {
  const [rows] = await db.execute(
    'SELECT * FROM courier_accounts WHERE business_id = ? ORDER BY id ASC',
    [membership.businessId],
  );
  return {
    providers: Object.values(COURIER_PROVIDERS),
    accounts: rows.map(accountDto),
  };
}

export async function saveAccount(db, config, membership, actor, input) {
  const { businessId } = membership;
  const encKey = config.commerce?.encryptionKey ?? config.messenger?.tokenEncryptionKey;
  let enc = null;
  if (input.credentials && Object.keys(input.credentials).length > 0) {
    if (!encKey) {
      throw new AppError(
        503,
        'ENCRYPTION_NOT_CONFIGURED',
        'Set COMMERCE_ENCRYPTION_KEY to store courier API credentials.',
      );
    }
    enc = encryptPageToken(
      JSON.stringify(input.credentials),
      encKey,
      `courier:${businessId}:${input.provider}`,
    );
  }

  await withTransaction(db, async (conn) => {
    const [existing] = await conn.execute(
      'SELECT id FROM courier_accounts WHERE business_id = ? AND provider = ? LIMIT 1',
      [businessId, input.provider],
    );
    if (existing.length) {
      const sets = [
        'display_name = ?',
        'mode = ?',
        'enabled = ?',
        'pickup_address = ?',
        'pickup_phone = ?',
        'default_delivery_charge = ?',
        'updated_by_user_id = ?',
      ];
      const params = [
        input.displayName,
        input.mode,
        input.enabled,
        input.pickupAddress ?? null,
        input.pickupPhone ?? null,
        input.defaultDeliveryCharge ?? '80.00',
        actor.userId,
      ];
      if (enc) {
        sets.push(
          'credentials_ciphertext = ?',
          'credentials_nonce = ?',
          'credentials_auth_tag = ?',
        );
        params.push(enc.ciphertext, enc.nonce, enc.authTag);
      }
      await conn.execute(
        `UPDATE courier_accounts SET ${sets.join(', ')} WHERE business_id = ? AND id = ?`,
        [...params, businessId, existing[0].id],
      );
    } else {
      await conn.execute(
        `INSERT INTO courier_accounts
         (business_id, provider, display_name, mode, enabled, pickup_address, pickup_phone,
          default_delivery_charge, credentials_ciphertext, credentials_nonce, credentials_auth_tag, updated_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          businessId,
          input.provider,
          input.displayName,
          input.mode,
          input.enabled,
          input.pickupAddress ?? null,
          input.pickupPhone ?? null,
          input.defaultDeliveryCharge ?? '80.00',
          enc?.ciphertext ?? null,
          enc?.nonce ?? null,
          enc?.authTag ?? null,
          actor.userId,
        ],
      );
    }
    await insertAuditLog(conn, {
      action: 'courier.account_saved',
      resourceType: 'courier_account',
      resourceId: input.provider,
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { provider: input.provider, mode: input.mode, enabled: input.enabled },
    });
  });

  const [rows] = await db.execute(
    'SELECT * FROM courier_accounts WHERE business_id = ? AND provider = ?',
    [businessId, input.provider],
  );
  return { account: accountDto(rows[0]) };
}

export async function createConsignment(db, membership, actor, input) {
  const { businessId } = membership;
  const order = await findOrder(db, businessId, input.orderId);
  if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  if (['cancelled', 'returned'].includes(order.status)) {
    throw new AppError(409, 'ORDER_CLOSED', 'Cannot book a courier for a closed order.');
  }

  const [[account]] = await db.execute(
    'SELECT * FROM courier_accounts WHERE business_id = ? AND id = ? AND enabled = TRUE',
    [businessId, input.courierAccountId],
  );
  if (!account) {
    throw new AppError(404, 'COURIER_ACCOUNT_NOT_FOUND', 'Enabled courier account not found.');
  }

  const deliveryArea =
    input.deliveryArea ||
    [order.shipping_area, order.shipping_city].filter(Boolean).join(', ') ||
    null;
  const deliveryCharge =
    input.deliveryCharge ??
    estimateDeliveryCharge(account.provider, deliveryArea, account.default_delivery_charge);
  const codAmount =
    input.codAmount ?? (order.payment_status === 'paid' ? '0.00' : String(order.total));

  const dispatched = await dispatchConsignment({
    account,
    order,
    deliveryArea,
    manualTrackingCode: input.manualTrackingCode,
  });

  const id = await withTransaction(db, async (conn) => {
    try {
      const [res] = await conn.execute(
        `INSERT INTO courier_consignments
         (business_id, order_id, courier_account_id, provider, is_simulation, consignment_id,
          tracking_code, delivery_area, delivery_charge, cod_amount, status, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          businessId,
          order.id,
          account.id,
          account.provider,
          dispatched.isSimulation,
          dispatched.consignmentId,
          dispatched.trackingCode,
          deliveryArea,
          deliveryCharge,
          codAmount,
          dispatched.status,
          actor.userId,
        ],
      );
      const cId = String(res.insertId);
      await conn.execute(
        'INSERT INTO courier_events (business_id, consignment_id, status, note) VALUES (?, ?, ?, ?)',
        [businessId, cId, dispatched.status, dispatched.note],
      );
      await conn.execute(
        'UPDATE orders SET courier_name = ?, tracking_code = ? WHERE business_id = ? AND id = ?',
        [account.display_name, dispatched.trackingCode, businessId, order.id],
      );
      await insertOrderEvent(conn, {
        businessId,
        orderId: order.id,
        kind: 'delivery',
        fromValue: null,
        toValue: dispatched.trackingCode,
        note: `${account.display_name} (${dispatched.trackingCode})${dispatched.isSimulation ? ' [Simulation]' : ''}`,
        actorUserId: actor.userId,
      });
      await insertAuditLog(conn, {
        action: 'courier.consignment_created',
        resourceType: 'courier_consignment',
        resourceId: cId,
        businessId,
        actorUserId: actor.userId,
        requestId: actor.requestId,
        metadata: {
          orderId: String(order.id),
          provider: account.provider,
          isSimulation: dispatched.isSimulation,
        },
      });
      return cId;
    } catch (err) {
      if (err?.code === 'ER_DUP_ENTRY') {
        throw new AppError(
          409,
          'CONSIGNMENT_EXISTS',
          'This order already has an active courier consignment.',
        );
      }
      throw err;
    }
  });

  const [[row]] = await db.execute(
    `SELECT c.*, o.order_number FROM courier_consignments c
     JOIN orders o ON o.business_id = c.business_id AND o.id = c.order_id
     WHERE c.business_id = ? AND c.id = ?`,
    [businessId, id],
  );
  return { consignment: consignmentDto(row) };
}

export async function listConsignments(db, membership) {
  const [rows] = await db.execute(
    `SELECT c.*, o.order_number
     FROM courier_consignments c
     JOIN orders o ON o.business_id = c.business_id AND o.id = c.order_id
     WHERE c.business_id = ?
     ORDER BY c.created_at DESC
     LIMIT 100`,
    [membership.businessId],
  );
  return { items: rows.map(consignmentDto) };
}

export async function updateConsignmentStatus(db, membership, actor, id, input) {
  const { businessId } = membership;
  await withTransaction(db, async (conn) => {
    const [[row]] = await conn.execute(
      'SELECT * FROM courier_consignments WHERE business_id = ? AND id = ? FOR UPDATE',
      [businessId, id],
    );
    if (!row) throw new AppError(404, 'NOT_FOUND', 'Consignment not found.');

    const sets = [];
    const params = [];
    if (input.status) {
      sets.push('status = ?');
      params.push(input.status);
    }
    if (input.failureReason !== undefined) {
      sets.push('failure_reason = ?');
      params.push(input.failureReason || null);
    }
    if (input.codSettled !== undefined) {
      sets.push('cod_settled = ?', 'cod_settled_at = ?');
      params.push(input.codSettled, input.codSettled ? new Date() : null);
    }
    if (sets.length) {
      await conn.execute(
        `UPDATE courier_consignments SET ${sets.join(', ')} WHERE business_id = ? AND id = ?`,
        [...params, businessId, id],
      );
    }
    if (input.status) {
      await conn.execute(
        'INSERT INTO courier_events (business_id, consignment_id, status, note) VALUES (?, ?, ?, ?)',
        [businessId, id, input.status, input.note ?? input.failureReason ?? null],
      );
    }
    await insertAuditLog(conn, {
      action: 'courier.consignment_updated',
      resourceType: 'courier_consignment',
      resourceId: String(id),
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: {
        status: input.status ?? row.status,
        codSettled: input.codSettled ?? Boolean(row.cod_settled),
      },
    });
  });

  const [[updated]] = await db.execute(
    `SELECT c.*, o.order_number FROM courier_consignments c
     JOIN orders o ON o.business_id = c.business_id AND o.id = c.order_id
     WHERE c.business_id = ? AND c.id = ?`,
    [businessId, id],
  );
  return { consignment: consignmentDto(updated) };
}
