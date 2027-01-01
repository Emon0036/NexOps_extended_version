import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { renderInvoicePdf } from '../../shared/pdf.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { cents, decimal } from './orderPlacement.js';
import * as repo from './operations.repository.js';

export function computeInvoiceAmounts(orderRow) {
  const totalCents = cents(orderRow.total);
  const refundedCents = cents(orderRow.refunded_amount ?? '0');
  const paidCents = orderRow.payment_status === 'paid' ? totalCents - refundedCents : 0n;
  const safePaid = paidCents < 0n ? 0n : paidCents;
  const outstandingCents =
    orderRow.status === 'cancelled' || orderRow.status === 'returned' ? 0n : totalCents - safePaid;
  return {
    amountPaid: decimal(safePaid),
    outstandingBalance: decimal(outstandingCents < 0n ? 0n : outstandingCents),
  };
}

export async function getInvoiceData(db, membership, orderId) {
  const { businessId } = membership;
  const data = await withTransaction(db, async (conn) => {
    const order = await repo.findOrder(conn, businessId, orderId);
    if (!order) throw new AppError(404, 'NOT_FOUND', 'Order not found.');

    let invoiceNumber = order.invoice_number;
    if (!invoiceNumber) {
      const year = order.created_at.getUTCFullYear();
      invoiceNumber = `INV-${year}-${String(order.id).padStart(6, '0')}`;
      await conn.execute(
        'UPDATE orders SET invoice_number = ? WHERE business_id = ? AND id = ? AND invoice_number IS NULL',
        [invoiceNumber, businessId, order.id],
      );
    }

    const [[biz]] = await conn.execute('SELECT name, currency FROM businesses WHERE id = ?', [
      businessId,
    ]);
    const [[store]] = await conn.execute(
      'SELECT contact_phone, contact_email FROM storefronts WHERE business_id = ?',
      [businessId],
    );
    const items = await repo.listOrderItems(conn, businessId, orderId);
    const amounts = computeInvoiceAmounts(order);

    const shippingParts = [order.shipping_address, order.shipping_area, order.shipping_city].filter(
      Boolean,
    );
    const contactParts = [store?.contact_phone, store?.contact_email].filter(Boolean);

    return {
      orderId: String(order.id),
      invoiceNumber,
      orderNumber: order.order_number,
      issuedAt: order.created_at.toISOString().slice(0, 10),
      businessName: biz?.name ?? 'NexOps Store',
      businessContact: contactParts.join(' · ') || null,
      customerName: order.shipping_name || order.customer_name || 'Customer',
      customerPhone: order.shipping_phone || null,
      customerEmail: order.shipping_email || null,
      shippingAddress: shippingParts.join(', ') || null,
      status: order.status,
      paymentMethod: order.payment_method,
      paymentStatus: order.payment_status,
      currency: order.currency || biz?.currency || 'BDT',
      subtotal: order.subtotal,
      discount: order.discount,
      deliveryFee: order.delivery_fee,
      taxAmount: order.tax_amount ?? '0.00',
      total: order.total,
      refundedAmount: order.refunded_amount ?? '0.00',
      ...amounts,
      items: items.map((r) => {
        const opts =
          typeof r.variant_options === 'string'
            ? JSON.parse(r.variant_options)
            : (r.variant_options ?? null);
        return {
          id: String(r.id),
          productName: r.product_name,
          productSku: r.product_sku ?? null,
          variantLabel: opts ? Object.values(opts).join(' / ') : null,
          quantity: Number(r.quantity),
          unitPrice: r.unit_price,
          lineTotal: r.line_total,
        };
      }),
    };
  });
  return data;
}

export async function downloadInvoicePdf(db, membership, orderId, format = 'a4') {
  const data = await getInvoiceData(db, membership, orderId);
  const buffer = renderInvoicePdf(data, format);
  return {
    filename: `${data.invoiceNumber}-${format}.pdf`,
    buffer,
    invoice: data,
  };
}

export async function recordInvoiceEmailed(db, membership, actor, orderId) {
  const data = await getInvoiceData(db, membership, orderId);
  await withTransaction(db, async (conn) => {
    await repo.insertOrderEvent(conn, {
      businessId: membership.businessId,
      orderId,
      kind: 'note',
      fromValue: null,
      toValue: data.invoiceNumber,
      note: `Invoice ${data.invoiceNumber} prepared for customer email`,
      actorUserId: actor.userId,
    });
    await insertAuditLog(conn, {
      action: 'order.invoice_emailed',
      resourceType: 'order',
      resourceId: String(orderId),
      businessId: membership.businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { invoiceNumber: data.invoiceNumber },
    });
  });
  return { sent: true, invoiceNumber: data.invoiceNumber };
}
