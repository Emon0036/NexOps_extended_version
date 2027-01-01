import { z } from 'zod';
import { newPasswordSchema, presentedPasswordSchema } from '../../shared/security/passwords.js';

// eslint-disable-next-line no-control-regex -- deliberately matches control characters to reject them.
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

/** Normalized email: trimmed and lower-cased before validation and storage. */
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long.')
  .pipe(z.email('Enter a valid email address.'));

const nameSchema = z
  .string()
  .trim()
  .min(1, 'Enter your name.')
  .max(100, 'Use at most 100 characters.')
  .refine((value) => !CONTROL_CHARS.test(value), { message: 'Name contains invalid characters.' });

// Strict objects: unknown fields such as role, user_id or status are rejected (400), never
// silently ignored, so they cannot be mass-assigned.
export const registerBody = z.strictObject({
  name: nameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});

export const loginBody = z.strictObject({
  email: emailSchema,
  password: presentedPasswordSchema,
});

export const changePasswordBody = z.strictObject({
  currentPassword: presentedPasswordSchema,
  newPassword: newPasswordSchema,
});

/** Only what changes is sent. A new email also needs the password (checked in the service). */
export const profileBody = z
  .strictObject({
    name: nameSchema.optional(),
    email: emailSchema.optional(),
    currentPassword: presentedPasswordSchema.optional(),
  })
  .refine((body) => body.name !== undefined || body.email !== undefined, {
    message: 'Nothing to change.',
  });

const linkToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'This link is incomplete.');
export const forgotBody = z.strictObject({ email: emailSchema });
export const resetBody = z.strictObject({ token: linkToken, password: newPasswordSchema });
export const verifyBody = z.strictObject({ token: linkToken });

export const emptyBody = z.strictObject({});
