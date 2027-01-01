import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTestPool,
  freshMigratedDatabase,
  resetTestDatabase,
  uniqueEmail,
} from './testDatabase.js';
import { browser, buildDbApp, STRONG_PASSWORD } from './authClient.js';

let pool;
let app;

beforeAll(async () => {
  pool = createTestPool();
  await freshMigratedDatabase(pool);
  ({ app } = buildDbApp(pool));
});

afterAll(async () => {
  if (!pool) return;
  await resetTestDatabase(pool);
  await pool.end();
});

async function setupBusiness() {
  const owner = await browser(app);
  const reg = await owner.post('/api/v1/auth/register', {
    name: 'Owner 30',
    email: uniqueEmail(),
    password: STRONG_PASSWORD,
  });
  expect(reg.status).toBe(201);
  const bizRes = await owner.post('/api/v1/businesses', { name: 'NexOps Atelier' });
  expect(bizRes.status).toBe(201);
  const businessId = bizRes.body.business.id;
  return { owner, businessId };
}

describe('NexOps AI 3.0 DB integration (Phases 02–15)', () => {
  it('runs variant matrix, bundles, CSV import, PDF invoice, couriers, CRM, automations, POs, loyalty, and entitlements', async () => {
    const { owner, businessId } = await setupBusiness();

    // 1. Variant matrix (Phase 02)
    const mat = await owner.post(`/api/v1/businesses/${businessId}/products/variants/generate`, {
      familyName: 'Cotton Tee',
      skuPrefix: 'TEE',
      price: '850.00',
      cost: '400.00',
      stockQty: 10,
      options: [
        { name: 'Size', values: ['M', 'XL'] },
        { name: 'Color', values: ['Black'] },
      ],
    });
    expect(mat.status).toBe(201);
    expect(mat.body.variants).toHaveLength(2);
    const firstProductId = mat.body.variants[0].id;
    const secondProductId = mat.body.variants[1].id;

    // 2. Duplicate + Bundle derived stock (Phase 02)
    const dup = await owner.post(
      `/api/v1/businesses/${businessId}/products/${firstProductId}/duplicate`,
      {},
    );
    expect(dup.status).toBe(201);
    const bundleProdId = dup.body.product.id;

    const bun = await owner.put(
      `/api/v1/businesses/${businessId}/products/${bundleProdId}/bundle`,
      {
        items: [{ componentProductId: firstProductId, quantity: 3 }],
      },
    );
    expect(bun.status).toBe(200);
    expect(bun.body.availableQty).toBe(3); // floor(10 / 3)

    // 3. Barcode label (Phase 02)
    const lbl = await owner.get(
      `/api/v1/businesses/${businessId}/products/${firstProductId}/label`,
    );
    expect(lbl.status).toBe(200);
    expect(lbl.body.barcode).toMatch(/^200/);
    expect(lbl.body.barcodeSvg).toContain('<svg');

    // 4. Customer + Order + Packed status + PDF invoice (Phase 03)
    const cust = await owner.post(`/api/v1/businesses/${businessId}/customers`, {
      name: 'Rahim',
      phone: '01712345678',
      city: 'Dhaka',
    });
    const customerId = cust.body.customer.id;

    const ord = await owner.post(`/api/v1/businesses/${businessId}/orders`, {
      customerId,
      items: [{ productId: firstProductId, quantity: 2 }],
      deliveryFee: '80.00',
    });
    expect(ord.status).toBe(201);
    const orderId = ord.body.order.id;

    const conf = await owner.patch(`/api/v1/businesses/${businessId}/orders/${orderId}/status`, {
      status: 'confirmed',
    });
    expect(conf.status).toBe(200);
    const packed = await owner.patch(`/api/v1/businesses/${businessId}/orders/${orderId}/status`, {
      status: 'packed',
    });
    expect(packed.status).toBe(200);
    expect(packed.body.order.status).toBe('packed');

    const inv = await owner.get(`/api/v1/businesses/${businessId}/orders/${orderId}/invoice`);
    expect(inv.status).toBe(200);
    expect(inv.body.invoice.invoiceNumber).toMatch(/^INV-\d{4}-/);

    // 5. Courier simulation booking + duplicate consignment protection (Phase 04)
    const acc = await owner.put(`/api/v1/businesses/${businessId}/couriers/accounts`, {
      provider: 'pathao',
      displayName: 'Pathao Demo',
      mode: 'simulation',
      enabled: true,
    });
    expect(acc.status).toBe(200);
    const c1 = await owner.post(`/api/v1/businesses/${businessId}/couriers/consignments`, {
      orderId,
      courierAccountId: acc.body.account.id,
      deliveryArea: 'Mirpur 10, Dhaka',
    });
    expect(c1.status).toBe(201);
    expect(c1.body.consignment.isSimulation).toBe(true);
    const cDup = await owner.post(`/api/v1/businesses/${businessId}/couriers/consignments`, {
      orderId,
      courierAccountId: acc.body.account.id,
    });
    expect(cDup.status).toBe(409);

    // 6. CRM 360 profile + Risk review (Phase 05)
    const prof = await owner.get(
      `/api/v1/businesses/${businessId}/customers/${customerId}/profile`,
    );
    expect(prof.status).toBe(200);
    expect(prof.body.metrics.eligibleOrders).toBe(1);
    const risk = await owner.get(`/api/v1/businesses/${businessId}/orders/${orderId}/risk-review`);
    expect(risk.status).toBe(200);

    // 7. Copilot 3.0 tool + conversation history (Phase 07)
    const cop = await owner.post(`/api/v1/businesses/${businessId}/ai/copilot/tool`, {
      tool: 'getSalesSummary',
      question: 'Sales summary',
    });
    expect(cop.status).toBe(200);
    expect(cop.body.conversationId).toBeTruthy();

    // 8. Automation rule + idempotent trigger (Phase 09)
    const rule = await owner.post(`/api/v1/businesses/${businessId}/automations`, {
      name: 'Low stock alert',
      triggerEvent: 'inventory.low_stock',
      conditions: [{ field: 'stockQty', op: 'lt', value: 5 }],
      actions: [{ type: 'notify_owner', title: 'Restock item' }],
      cooldownMinutes: 0,
    });
    expect(rule.status).toBe(201);
    const t1 = await owner.post(`/api/v1/businesses/${businessId}/automations/trigger`, {
      triggerEvent: 'inventory.low_stock',
      eventKey: 'evt-unique-1',
      context: { stockQty: 2 },
    });
    expect(t1.body.results[0].status).toBe('executed');
    const t2 = await owner.post(`/api/v1/businesses/${businessId}/automations/trigger`, {
      triggerEvent: 'inventory.low_stock',
      eventKey: 'evt-unique-1',
      context: { stockQty: 2 },
    });
    expect(t2.body.results[0].reason).toBe('duplicate_event');

    // 9. Supplier + Purchase Order + Stock Receiving (Phase 10)
    const sup = await owner.post(`/api/v1/businesses/${businessId}/suppliers`, {
      name: 'Dhaka Fabrics',
      leadTimeDays: 5,
    });
    expect(sup.status).toBe(201);
    const po = await owner.post(`/api/v1/businesses/${businessId}/purchase-orders`, {
      supplierId: sup.body.supplier.id,
      items: [{ productId: secondProductId, quantityOrdered: 15, unitCost: '380.00' }],
    });
    expect(po.status).toBe(201);
    const recv = await owner.post(
      `/api/v1/businesses/${businessId}/purchase-orders/${po.body.purchaseOrder.id}/receive`,
      {},
    );
    expect(recv.status).toBe(200);
    expect(recv.body.received).toBe(true);

    // 10. Loyalty points & SaaS Entitlements (Phases 12 & 15)
    const pts = await owner.post(`/api/v1/businesses/${businessId}/loyalty/adjust`, {
      customerId,
      kind: 'earn',
      points: 100,
    });
    expect(pts.status).toBe(201);
    expect(pts.body.balance).toBe(100);

    const ent = await owner.get(`/api/v1/businesses/${businessId}/entitlements`);
    expect(ent.status).toBe(200);
    expect(ent.body.enforcementEnabled).toBe(false);
    expect(ent.body.billingActive).toBe(false);
  });
});
