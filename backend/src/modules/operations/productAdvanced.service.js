import { withTransaction } from '../../db/pool.js';
import { AppError } from '../../shared/errors.js';
import { barcodeSvg, encodeCode128B, generateInternalBarcode } from '../../shared/barcode.js';
import { parseCsv, toCsv } from '../../shared/csv.js';
import { insertAuditLog } from '../audit/audit.repository.js';
import { cents, decimal } from './orderPlacement.js';
import * as repo from './operations.repository.js';

const notFound = () => new AppError(404, 'NOT_FOUND', 'The requested product was not found.');

function variantKeyFor(optionNames, optionValues) {
  return optionNames
    .map(
      (n) =>
        `${n.toLowerCase()}=${String(optionValues[n] ?? '')
          .trim()
          .toLowerCase()}`,
    )
    .join('|');
}

function slugPart(value) {
  return String(value)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 12);
}

/** Computes derived available stock for a bundle from its component stock quantities. */
export function computeBundleAvailability(components) {
  if (!components.length) return 0;
  let minAvailable = Infinity;
  for (const item of components) {
    if (item.status !== 'active') return 0;
    const avail = Math.floor(Number(item.stock_qty ?? item.stockQty ?? 0) / Number(item.quantity));
    if (avail < minAvailable) minAvailable = avail;
  }
  return Number.isFinite(minAvailable) ? Math.max(0, minAvailable) : 0;
}

export async function duplicateProduct(db, membership, actor, productId) {
  const { businessId } = membership;
  const newId = await withTransaction(db, async (conn) => {
    const src = await repo.findProduct(conn, businessId, productId);
    if (!src) throw notFound();

    // Find a unique copy SKU
    const baseSku = `${src.sku}-COPY`.slice(0, 72);
    let sku = baseSku;
    for (let i = 2; i <= 50; i += 1) {
      const [exists] = await conn.execute(
        'SELECT 1 FROM products WHERE business_id = ? AND sku = ? LIMIT 1',
        [businessId, sku],
      );
      if (!exists.length) break;
      sku = `${baseSku}-${i}`.slice(0, 80);
    }

    const copyName = `${src.name} (Copy)`.slice(0, 160);
    const [r] = await conn.execute(
      `INSERT INTO products
       (business_id, name, sku, category, brand, description, size_guide, price, cost, stock_qty, low_stock_at, status, product_type)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'draft', 'simple')`,
      [
        businessId,
        copyName,
        sku,
        src.category,
        src.brand ?? null,
        src.description,
        src.size_guide ?? null,
        src.price,
        src.cost,
        src.low_stock_at,
      ],
    );
    const id = String(r.insertId);
    await insertAuditLog(conn, {
      action: 'product.duplicated',
      resourceType: 'product',
      resourceId: id,
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { sourceProductId: String(productId), sku },
    });
    return id;
  });
  return repo.findProduct(db, businessId, newId);
}

export async function generateVariantMatrix(db, membership, actor, input) {
  const { businessId } = membership;
  const optionNames = input.options.map((o) => o.name);

  // Build Cartesian product of option values
  let combos = [{}];
  for (const opt of input.options) {
    const uniqueVals = [...new Set(opt.values)];
    combos = combos.flatMap((acc) => uniqueVals.map((v) => ({ ...acc, [opt.name]: v })));
  }
  if (combos.length > 60) {
    throw new AppError(400, 'TOO_MANY_VARIANTS', 'Generate at most 60 variants at a time.');
  }

  return withTransaction(db, async (conn) => {
    const [fam] = await conn.execute(
      'INSERT INTO product_families (business_id, name, option_names) VALUES (?, ?, ?)',
      [businessId, input.familyName, JSON.stringify(optionNames)],
    );
    const familyId = String(fam.insertId);

    const created = [];
    for (const combo of combos) {
      const label = optionNames.map((n) => combo[n]).join(' / ');
      const skuSuffix = optionNames.map((n) => slugPart(combo[n])).join('-');
      const sku = `${input.skuPrefix}-${skuSuffix}`.slice(0, 80);
      const vKey = variantKeyFor(optionNames, combo);
      const name = `${input.familyName} — ${label}`.slice(0, 160);

      try {
        const [ins] = await conn.execute(
          `INSERT INTO products
           (business_id, name, sku, category, brand, description, size_guide, price, cost,
            stock_qty, low_stock_at, status, family_id, variant_options, variant_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            businessId,
            name,
            sku,
            input.category ?? null,
            input.brand ?? null,
            input.description ?? null,
            input.sizeGuide ?? null,
            input.price,
            input.cost ?? null,
            input.stockQty,
            input.lowStockAt,
            input.status,
            familyId,
            JSON.stringify(combo),
            vKey,
          ],
        );
        const id = String(ins.insertId);
        let barcode = null;
        if (input.generateBarcodes) {
          barcode = generateInternalBarcode(businessId, id);
          await conn.execute('UPDATE products SET barcode = ? WHERE business_id = ? AND id = ?', [
            barcode,
            businessId,
            id,
          ]);
        }
        created.push({ id, name, sku, barcode, options: combo });
      } catch (err) {
        if (err?.code === 'ER_DUP_ENTRY') {
          throw new AppError(409, 'SKU_EXISTS', `Variant SKU "${sku}" already exists.`);
        }
        throw err;
      }
    }

    await insertAuditLog(conn, {
      action: 'product.variants_generated',
      resourceType: 'product_family',
      resourceId: familyId,
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { familyName: input.familyName, count: created.length },
    });

    return { familyId, familyName: input.familyName, optionNames, variants: created };
  });
}

export async function bulkEditProducts(db, membership, actor, input) {
  const { businessId } = membership;
  const ids = [...new Set(input.productIds)];
  const placeholders = ids.map(() => '?').join(',');

  return withTransaction(db, async (conn) => {
    const [rows] = await conn.execute(
      `SELECT id, price FROM products WHERE business_id = ? AND id IN (${placeholders}) FOR UPDATE`,
      [businessId, ...ids],
    );
    if (!rows.length) throw notFound();

    let updated = 0;
    for (const row of rows) {
      const sets = [];
      const params = [];
      if (input.status !== undefined) {
        sets.push('status = ?');
        params.push(input.status);
      }
      if (input.category !== undefined) {
        sets.push('category = ?');
        params.push(input.category || null);
      }
      if (input.lowStockAt !== undefined) {
        sets.push('low_stock_at = ?');
        params.push(input.lowStockAt);
      }
      if (input.priceDeltaPercent !== undefined) {
        const currentCents = cents(row.price);
        const factor = BigInt(Math.round((100 + input.priceDeltaPercent) * 100));
        const nextCents = (currentCents * factor) / 10000n;
        sets.push('price = ?');
        params.push(decimal(nextCents < 0n ? 0n : nextCents));
      }
      if (sets.length) {
        await conn.execute(
          `UPDATE products SET ${sets.join(', ')} WHERE business_id = ? AND id = ?`,
          [...params, businessId, row.id],
        );
        updated += 1;
      }
    }

    await insertAuditLog(conn, {
      action: 'product.bulk_updated',
      resourceType: 'product',
      resourceId: null,
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { count: updated },
    });

    return { updated };
  });
}

export async function importProductsCsv(db, membership, actor, csvText) {
  const { businessId } = membership;
  const { records, truncated } = parseCsv(csvText, { maxRows: 500 });
  if (!records.length) {
    throw new AppError(
      400,
      'EMPTY_CSV',
      'No product rows found. Include a header row and at least one product.',
    );
  }

  const errors = [];
  const validRows = [];
  const moneyRe = /^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/;

  for (const { rowNumber, values } of records) {
    const name = values.name || values.product_name || '';
    const sku = values.sku || '';
    const price = values.price || '';
    if (!name || name.length > 160) {
      errors.push({ row: rowNumber, message: 'Missing or invalid name.' });
      continue;
    }
    if (!sku || sku.length > 80) {
      errors.push({ row: rowNumber, message: 'Missing or invalid SKU.' });
      continue;
    }
    if (!moneyRe.test(price)) {
      errors.push({ row: rowNumber, message: 'Invalid price.' });
      continue;
    }
    const cost = values.cost && moneyRe.test(values.cost) ? values.cost : null;
    const stockQty =
      values.stock_qty !== '' && values.stock_qty !== undefined ? Number(values.stock_qty) : 0;
    const lowStockAt =
      values.low_stock_at !== '' && values.low_stock_at !== undefined
        ? Number(values.low_stock_at)
        : 5;
    if (
      !Number.isInteger(stockQty) ||
      stockQty < 0 ||
      !Number.isInteger(lowStockAt) ||
      lowStockAt < 0
    ) {
      errors.push({
        row: rowNumber,
        message: 'Stock quantities must be non-negative whole numbers.',
      });
      continue;
    }
    const status = ['active', 'draft', 'archived'].includes(values.status)
      ? values.status
      : 'active';
    validRows.push({
      rowNumber,
      name,
      sku,
      barcode: values.barcode ? values.barcode.slice(0, 64) : null,
      category: values.category ? values.category.slice(0, 80) : null,
      brand: values.brand ? values.brand.slice(0, 80) : null,
      description: values.description ? values.description.slice(0, 2000) : null,
      price,
      cost,
      stockQty,
      lowStockAt,
      status,
    });
  }

  let created = 0;
  let updated = 0;
  await withTransaction(db, async (conn) => {
    for (const item of validRows) {
      const [existing] = await conn.execute(
        'SELECT id FROM products WHERE business_id = ? AND sku = ? LIMIT 1',
        [businessId, item.sku],
      );
      if (existing.length) {
        await conn.execute(
          `UPDATE products
           SET name = ?, category = ?, brand = ?, description = ?, price = ?, cost = ?, low_stock_at = ?, status = ?
           WHERE business_id = ? AND id = ?`,
          [
            item.name,
            item.category,
            item.brand,
            item.description,
            item.price,
            item.cost,
            item.lowStockAt,
            item.status,
            businessId,
            existing[0].id,
          ],
        );
        updated += 1;
      } else {
        await conn.execute(
          `INSERT INTO products
           (business_id, name, sku, barcode, category, brand, description, price, cost, stock_qty, low_stock_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            businessId,
            item.name,
            item.sku,
            item.barcode,
            item.category,
            item.brand,
            item.description,
            item.price,
            item.cost,
            item.stockQty,
            item.lowStockAt,
            item.status,
          ],
        );
        created += 1;
      }
    }

    await insertAuditLog(conn, {
      action: 'product.csv_imported',
      resourceType: 'product',
      resourceId: null,
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { created, updated, errorCount: errors.length },
    });
  });

  return { created, updated, errors, truncated };
}

export async function exportProductsCsv(db, membership) {
  const [rows] = await db.execute(
    `SELECT sku, barcode, name, category, brand, price, cost, stock_qty, low_stock_at, status, product_type, description
     FROM products
     WHERE business_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 10000`,
    [membership.businessId],
  );
  const headers = [
    'sku',
    'barcode',
    'name',
    'category',
    'brand',
    'price',
    'cost',
    'stock_qty',
    'low_stock_at',
    'status',
    'product_type',
    'description',
  ];
  const data = rows.map((r) => [
    r.sku,
    r.barcode ?? '',
    r.name,
    r.category ?? '',
    r.brand ?? '',
    r.price,
    r.cost ?? '',
    r.stock_qty,
    r.low_stock_at,
    r.status,
    r.product_type ?? 'simple',
    r.description ?? '',
  ]);
  return toCsv(headers, data);
}

export async function getBundle(db, membership, productId) {
  const prod = await repo.findProduct(db, membership.businessId, productId);
  if (!prod) throw notFound();
  const [items] = await db.execute(
    `SELECT bi.id, bi.component_product_id, bi.quantity,
            p.name, p.sku, p.price, p.stock_qty, p.status
     FROM product_bundle_items bi
     JOIN products p ON p.business_id = bi.business_id AND p.id = bi.component_product_id
     WHERE bi.business_id = ? AND bi.bundle_product_id = ?
     ORDER BY bi.id ASC`,
    [membership.businessId, productId],
  );
  const availableQty = computeBundleAvailability(items);
  return {
    productId: String(prod.id),
    productType: prod.product_type ?? 'simple',
    availableQty,
    items: items.map((r) => ({
      id: String(r.id),
      componentProductId: String(r.component_product_id),
      name: r.name,
      sku: r.sku,
      price: r.price,
      stockQty: Number(r.stock_qty),
      status: r.status,
      quantity: Number(r.quantity),
    })),
  };
}

export async function saveBundle(db, membership, actor, productId, items) {
  const { businessId } = membership;
  await withTransaction(db, async (conn) => {
    const prod = await repo.findProduct(conn, businessId, productId);
    if (!prod) throw notFound();

    const compIds = items.map((i) => i.componentProductId);
    if (compIds.includes(String(productId))) {
      throw new AppError(400, 'INVALID_BUNDLE', 'A bundle cannot include itself as a component.');
    }
    const placeholders = compIds.map(() => '?').join(',');
    const [comps] = await conn.execute(
      `SELECT id, product_type FROM products WHERE business_id = ? AND id IN (${placeholders})`,
      [businessId, ...compIds],
    );
    if (comps.length !== compIds.length) {
      throw new AppError(
        404,
        'COMPONENT_NOT_FOUND',
        'One or more component products do not exist.',
      );
    }
    if (comps.some((c) => c.product_type === 'bundle')) {
      throw new AppError(400, 'NESTED_BUNDLE', 'Bundles cannot contain other bundles.');
    }

    await conn.execute(
      "UPDATE products SET product_type = 'bundle' WHERE business_id = ? AND id = ?",
      [businessId, productId],
    );
    await conn.execute(
      'DELETE FROM product_bundle_items WHERE business_id = ? AND bundle_product_id = ?',
      [businessId, productId],
    );
    for (const item of items) {
      await conn.execute(
        `INSERT INTO product_bundle_items (business_id, bundle_product_id, component_product_id, quantity)
         VALUES (?, ?, ?, ?)`,
        [businessId, productId, item.componentProductId, item.quantity],
      );
    }

    await insertAuditLog(conn, {
      action: 'product.bundle_updated',
      resourceType: 'product',
      resourceId: String(productId),
      businessId,
      actorUserId: actor.userId,
      requestId: actor.requestId,
      metadata: { componentCount: items.length },
    });
  });

  return getBundle(db, membership, productId);
}

export async function getProductLabel(db, config, membership, productId) {
  const { businessId } = membership;
  const prod = await repo.findProduct(db, businessId, productId);
  if (!prod) throw notFound();

  const [[biz]] = await db.execute('SELECT name, currency FROM businesses WHERE id = ?', [
    businessId,
  ]);
  const [[store]] = await db.execute('SELECT slug, status FROM storefronts WHERE business_id = ?', [
    businessId,
  ]);

  const code = prod.barcode || generateInternalBarcode(businessId, prod.id);
  const storeUrl =
    store && store.status === 'published' && prod.slug
      ? `${config.appOrigin}/store/${store.slug}/products/${prod.slug}`
      : null;

  return {
    productId: String(prod.id),
    name: prod.name,
    sku: prod.sku,
    barcode: code,
    barcodeSvg: barcodeSvg(code),
    barcodeData: encodeCode128B(code),
    price: prod.price,
    currency: biz?.currency ?? 'BDT',
    businessName: biz?.name ?? '',
    qrUrl: storeUrl,
  };
}

export async function subscribeRestockAlert(db, slug, productSlug, email) {
  const [[store]] = await db.execute(
    `SELECT s.business_id
     FROM storefronts s
     JOIN businesses b ON b.id = s.business_id
     WHERE s.slug = ? AND s.status = 'published' AND b.status = 'active'`,
    [slug],
  );
  if (!store) throw new AppError(404, 'STORE_NOT_FOUND', 'Store not found.');

  const [[prod]] = await db.execute(
    `SELECT id, stock_qty
     FROM products
     WHERE business_id = ? AND slug = ? AND status = 'active' AND storefront_visible = TRUE`,
    [store.business_id, productSlug],
  );
  if (!prod) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found.');
  if (Number(prod.stock_qty) > 0) {
    throw new AppError(409, 'IN_STOCK', 'This product is currently in stock.');
  }

  await db.execute(
    `INSERT INTO back_in_stock_alerts (business_id, product_id, email, status)
     VALUES (?, ?, ?, 'waiting')
     ON DUPLICATE KEY UPDATE status = 'waiting', notified_at = NULL`,
    [store.business_id, prod.id, email],
  );
  return { subscribed: true };
}

export async function listRestockAlerts(db, membership) {
  const [rows] = await db.execute(
    `SELECT a.id, a.product_id, a.email, a.status, a.created_at, a.notified_at,
            p.name AS product_name, p.sku, p.stock_qty
     FROM back_in_stock_alerts a
     JOIN products p ON p.business_id = a.business_id AND p.id = a.product_id
     WHERE a.business_id = ?
     ORDER BY a.created_at DESC
     LIMIT 200`,
    [membership.businessId],
  );
  return {
    items: rows.map((r) => ({
      id: String(r.id),
      productId: String(r.product_id),
      productName: r.product_name,
      sku: r.sku,
      stockQty: Number(r.stock_qty),
      email: r.email,
      status: r.status,
      createdAt: r.created_at.toISOString(),
      notifiedAt: r.notified_at ? r.notified_at.toISOString() : null,
    })),
  };
}
