import { z } from 'zod';
import { idSchema } from '../operations/operations.schemas.js';
import { METHOD_CODE, normalizeMobile, normalizeTransaction } from './providers.js';

// eslint-disable-next-line no-control-regex -- removing control characters is the point
const clean = (value) => value.replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim();
const optionalText = (max) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((value) => (value ? clean(value) : '') || null)
    .pipe(z.union([z.string().max(max, `Use at most ${max} characters.`), z.null()]));

/** Any attempt to add a PIN, OTP or card field is refused, because unknown fields are refused. */
export const walletPayment = z.strictObject({
  method: z.string().regex(METHOD_CODE, 'Choose a payment method.'),
  senderNumber: z
    .string()
    .max(24)
    .transform(normalizeMobile)
    .pipe(z.string().regex(/^[0-9]{11,12}$/, 'Enter an 11-digit mobile number.')),
  transactionId: z
    .string()
    .max(60)
    .transform(normalizeTransaction)
    .pipe(z.string().regex(/^[A-Z0-9-]{6,40}$/, 'Enter the transaction ID from your payment.')),
});

const cashPayment = z.strictObject({ method: z.literal('COD') });

/** How the shopper pays. Leaving it out means cash on delivery, as before. */
export const paymentChoice = z.unknown().transform((value, ctx) => {
  const schema = value?.method === 'COD' ? cashPayment : walletPayment;
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  // Reported field by field, so the form can show each message where it belongs.
  for (const { path, message } of parsed.error.issues)
    ctx.issues.push({ code: 'custom', path, message, input: value });
  return z.NEVER;
});

export const resubmitBody = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid tracking link.'),
  payment: walletPayment,
});
export const accountResubmitBody = z.strictObject({ payment: walletPayment });

export const methodsBody = z.strictObject({
  cod: z.strictObject({
    enabled: z.boolean(),
    note: optionalText(200),
    position: z.number().int().min(0).max(99),
  }),
  methods: z
    .array(
      z.strictObject({
        // A new custom wallet has no code yet; the server gives it one.
        code: z.union([z.string().regex(METHOD_CODE), z.null()]),
        name: z
          .string()
          .transform(clean)
          .pipe(z.string().min(2, 'Enter a name.').max(40, 'Use at most 40 characters.')),
        enabled: z.boolean(),
        demo: z.boolean(),
        accountName: optionalText(100),
        accountNumber: z
          .union([z.string().max(24), z.null()])
          .optional()
          .transform((value) => (value ? normalizeMobile(value) : '') || null),
        accountType: z.enum(['personal', 'agent', 'merchant']),
        instructions: optionalText(500),
        position: z.number().int().min(0).max(99),
      }),
    )
    .max(20, 'Add at most 20 payment methods.')
    .refine((list) => new Set(list.map((m) => m.code ?? m)).size === list.length, {
      message: 'Each payment method can appear once.',
    }),
});

export const reviewParams = z.strictObject({
  businessId: idSchema,
  id: idSchema,
  paymentId: idSchema,
});
export const reviewBody = z
  .strictObject({
    decision: z.enum(['verified', 'rejected']),
    reason: optionalText(300),
    /** Lets the customer send new payment details from their order page. */
    allowResubmit: z.boolean().optional().default(true),
  })
  .refine((v) => v.decision !== 'rejected' || (v.reason && v.reason.length >= 3), {
    path: ['reason'],
    message: 'Tell the customer why.',
  });
