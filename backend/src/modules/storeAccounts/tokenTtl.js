const HOUR = 60 * 60_000;
/** How long each emailed link of a store account works. */
export const TOKEN_TTL_MS = Object.freeze({
  verify_email: 48 * HOUR,
  reset_password: HOUR,
  change_email: 24 * HOUR,
});
