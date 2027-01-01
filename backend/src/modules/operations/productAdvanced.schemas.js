import { z } from 'zod';
import { idSchema } from './operations.schemas.js';

const money = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/, 'Use a valid non-negative amount.'));

export const variantMatrixBody = z.strictObject({
  familyName: z.string().trim().min(1).max(160),
  skuPrefix: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, 'Use letters, numbers, hyphens or underscores.'),
  category: z.string().trim().max(80).nullable().optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(2000).nullable().optional(),
  sizeGuide: z.string().trim().max(4000).nullable().optional(),
  price: money,
  cost: money.nullable().optional(),
  stockQty: z.coerce.number().int().min(0).max(100000).default(0),
  lowStockAt: z.coerce.number().int().min(0).max(100000).default(5),
  status: z.enum(['active', 'draft']).default('active'),
  generateBarcodes: z.boolean().default(true),
  options: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(40),
        values: z.array(z.string().trim().min(1).max(40)).min(1).max(12),
      }),
    )
    .min(1)
    .max(3),
});

export const bulkEditBody = z
  .strictObject({
    productIds: z.array(idSchema).min(1).max(100),
    status: z.enum(['active', 'draft', 'archived']).optional(),
    category: z.string().trim().max(80).nullable().optional(),
    lowStockAt: z.coerce.number().int().min(0).max(100000).optional(),
    priceDeltaPercent: z.number().min(-90).max(500).optional(),
  })
  .refine(
    (v) =>
      v.status !== undefined ||
      v.category !== undefined ||
      v.lowStockAt !== undefined ||
      v.priceDeltaPercent !== undefined,
    { message: 'Choose at least one field to update.' },
  );

export const csvImportBody = z.strictObject({
  csv: z.string().min(1).max(500_000),
});

export const bundleBody = z.strictObject({
  items: z
    .array(
      z.strictObject({
        componentProductId: idSchema,
        quantity: z.coerce.number().int().min(1).max(1000),
      }),
    )
    .min(1)
    .max(20)
    .refine(
      (items) => new Set(items.map((i) => i.componentProductId)).size === items.length,
      'Each component product can appear once.',
    ),
});

export const restockAlertBody = z.strictObject({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(254),
});
