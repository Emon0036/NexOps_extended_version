import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { cents, decimal } from '../operations/orderPlacement.js';

export async function listSuppliers(db, membership) {
  const [rows] = await db.execute(
    'SELECT * FROM suppliers WHERE business_id = ? ORDER BY name ASC',
    [membership.businessId],
  );
  return {
    items: rows.map((r) => ({
      id: String(r.id),
      name: r.name,
      contactName: r.contact_name,
      phone: r.phone,
      email: r.email,
      address: r.address,
      leadTimeDays: Number(r.lead_time_days),
      notes: r.notes,
      status: r.status,
      createdAt: r.created_at.toISOString(),
    })),
  };
}

export async function createSupplier(db, membership, actor, input) {
  const { businessId } = membership;
  const [res] = await db.execute(
    `INSERT INTO suppliers (business_id, name, contact_name, phone, email, address, lead_time_days, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      businessId,
      input.name,
      input.contactName ?? null,
      input.phone ?? null,
      input.email ?? null,
      input.address ?? null,
      input.leadTimeDays ?? 7,
      input.notes ?? null,
    ],
  );
  await insertAuditLog(db, {
    action: 'supplier.created',
    resourceType: 'supplier',
    resourceId: String(res.insertId),
    businessId,
    actorUserId: actor.userId,
    requestId: actor.requestId,
    metadata: { name: input.name },
  });
  return { supplier: { id: String(res.insertId), ...input } };
}

export async function createPurchaseOrder(db, membership, actor, input) {
  const { businessId } = membership;
  return withTransaction(db, async (conn) => {
    const [[sup]] = await conn.execute(
      'SELECT id FROM suppliers WHERE business_id = ? AND id = ?',
      [businessId, input.supplierId],
    );
    if (!sup) throw new AppError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');

    let totalCents = 0n;
    for (const item of input.items) {
      totalCents += cents(item.unitCost) * BigInt(item.quantityOrdered);
    }

    const poNumber = `PO-${Date.now().toString().slice(-6)}`;
    const [poRes] = await conn.execute(
      `INSERT INTO purchase_orders
       (business_id, supplier_id, po_number, status, total_cost, expected_date, notes, created_by_user_id)
       VALUES (?, ?, ?, 'ordered', ?, ?, ?, ?)`,
      [
        businessId,
        input.supplierId,
        poNumber,
        decimal(totalCents),
        input.expectedDate ?? null,
        input.notes ?? null,
        actor.userId,
      ],
    );
    const poId = String(poRes.insertId);
    for (const item of input.items) {
      await conn.execute(
        `INSERT INTO purchase_order_items (business_id, purchase_order_id, product_id, quantity_ordered, unit_cost)
         VALUES (?, ?, ?, ?, ?)`,
        [businessId, poId, item.productId, item.quantityOrdered, item.unitCost],
      );
    }
    await insertAuditLog(conn, {
      action: 'purchase_order.created',
      resourceType: 'purchase_order',
      resourceId: poId,
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { poNumber, totalCost: decimal(totalCents) },
    });
    return {
      purchaseOrder: { id: poId, poNumber, totalCost: decimal(totalCents), status: 'ordered' },
    };
  });
}

export async function receivePurchaseOrder(db, membership, actor, poId) {
  const { businessId } = membership;
  return withTransaction(db, async (conn) => {
    const [[po]] = await conn.execute(
      'SELECT * FROM purchase_orders WHERE business_id = ? AND id = ? FOR UPDATE',
      [businessId, poId],
    );
    if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found.');
    if (po.status === 'received') return { received: true, alreadyReceived: true };

    const [items] = await conn.execute(
      'SELECT * FROM purchase_order_items WHERE business_id = ? AND purchase_order_id = ? ORDER BY product_id ASC',
      [businessId, poId],
    );
    for (const item of items) {
      const delta = Number(item.quantity_ordered) - Number(item.quantity_received);
      if (delta <= 0) continue;
      await conn.execute(
        'UPDATE products SET stock_qty = stock_qty + ?, cost = ? WHERE business_id = ? AND id = ?',
        [delta, item.unit_cost, businessId, item.product_id],
      );
      await conn.execute(
        `INSERT INTO inventory_movements (business_id, product_id, delta_qty, reason, actor_user_id)
         VALUES (?, ?, ?, ?, ?)`,
        [businessId, item.product_id, delta, `PO received (${po.po_number})`, actor.userId],
      );
      await conn.execute(
        'UPDATE purchase_order_items SET quantity_received = quantity_ordered WHERE business_id = ? AND id = ?',
        [businessId, item.id],
      );
    }
    await conn.execute(
      "UPDATE purchase_orders SET status = 'received' WHERE business_id = ? AND id = ?",
      [businessId, poId],
    );
    await insertAuditLog(conn, {
      action: 'purchase_order.received',
      resourceType: 'purchase_order',
      resourceId: String(poId),
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { poNumber: po.po_number },
    });
    return { received: true, alreadyReceived: false };
  });
}

export async function getFinanceOverview(db, membership, { from, to }) {
  const { businessId } = membership;
  const [[orders]] = await db.execute(
    `SELECT
       COUNT(*) AS total_orders,
       SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_orders,
       SUM(CASE WHEN status = 'returned' THEN 1 ELSE 0 END) AS returned_orders,
       COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','returned') THEN subtotal ELSE 0 END), 0) AS gross_sales,
       COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','returned') THEN discount ELSE 0 END), 0) AS total_discounts,
       COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','returned') AND payment_status = 'paid' THEN total - refunded_amount ELSE 0 END), 0) AS collected_payments,
       COALESCE(SUM(CASE WHEN status NOT IN ('cancelled','returned') AND payment_status IN ('pending','cod') THEN total ELSE 0 END), 0) AS outstanding_payments,
       COALESCE(SUM(refunded_amount), 0) AS total_refunds
     FROM orders
     WHERE business_id = ? AND is_demo = FALSE
       AND created_at >= CONVERT_TZ(CONCAT(?, ' 00:00:00'), '+06:00', '+00:00')
       AND created_at < CONVERT_TZ(CONCAT(?, ' 00:00:00'), '+06:00', '+00:00') + INTERVAL 1 DAY`,
    [businessId, from, to],
  );

  const [[cogs]] = await db.execute(
    `SELECT COALESCE(SUM((oi.quantity - oi.returned_quantity) * COALESCE(oi.unit_cost, 0)), 0) AS total_cogs
     FROM order_items oi
     JOIN orders o ON o.business_id = oi.business_id AND o.id = oi.order_id
     WHERE oi.business_id = ? AND o.is_demo = FALSE
       AND o.status NOT IN ('cancelled','returned') AND o.payment_status = 'paid'
       AND o.created_at >= CONVERT_TZ(CONCAT(?, ' 00:00:00'), '+06:00', '+00:00')
       AND o.created_at < CONVERT_TZ(CONCAT(?, ' 00:00:00'), '+06:00', '+00:00') + INTERVAL 1 DAY`,
    [businessId, from, to],
  );

  const [expRows] = await db.execute(
    `SELECT category, COALESCE(SUM(amount), 0) AS total
     FROM expenses
     WHERE business_id = ? AND expense_date >= ? AND expense_date <= ?
     GROUP BY category`,
    [businessId, from, to],
  );

  const [[invVal]] = await db.execute(
    `SELECT
       COALESCE(SUM(stock_qty), 0) AS total_units,
       COALESCE(SUM(stock_qty * COALESCE(cost, 0)), 0) AS cost_valuation,
       COALESCE(SUM(stock_qty * price), 0) AS retail_valuation
     FROM products
     WHERE business_id = ? AND status = 'active'`,
    [businessId],
  );

  const totalOrders = Number(orders?.total_orders ?? 0);
  const collectedCents = cents(orders?.collected_payments ?? '0');
  const cogsCents = cents(cogs?.total_cogs ?? '0');
  const totalExpCents = expRows.reduce((s, r) => s + cents(r.total), 0n);
  const grossProfitCents = collectedCents - cogsCents;
  const netProfitCents = grossProfitCents - totalExpCents;

  return {
    range: { from, to, timezone: 'Asia/Dhaka' },
    metrics: {
      grossSales: decimal(cents(orders?.gross_sales ?? '0')),
      discounts: decimal(cents(orders?.total_discounts ?? '0')),
      refunds: decimal(cents(orders?.total_refunds ?? '0')),
      collectedPayments: decimal(collectedCents),
      outstandingPayments: decimal(cents(orders?.outstanding_payments ?? '0')),
      cogs: decimal(cogsCents),
      grossProfit: decimal(grossProfitCents),
      operatingExpenses: decimal(totalExpCents),
      netOperatingProfit: decimal(netProfitCents),
      returnRatePercent:
        totalOrders > 0
          ? Number(((Number(orders.returned_orders) / totalOrders) * 100).toFixed(2))
          : 0,
      cancellationRatePercent:
        totalOrders > 0
          ? Number(((Number(orders.cancelled_orders) / totalOrders) * 100).toFixed(2))
          : 0,
    },
    expenseBreakdown: expRows.map((r) => ({ category: r.category, total: String(r.total) })),
    inventoryValuation: {
      totalUnits: Number(invVal?.total_units ?? 0),
      costValuation: decimal(cents(invVal?.cost_valuation ?? '0')),
      retailValuation: decimal(cents(invVal?.retail_valuation ?? '0')),
    },
    formulas: {
      collectedPayments: 'Paid non-demo orders minus recorded refunds (unpaid COD excluded)',
      grossProfit: 'Collected payments - Historical COGS of paid items',
      netOperatingProfit: 'Gross profit - Operating expenses in period',
    },
  };
}
