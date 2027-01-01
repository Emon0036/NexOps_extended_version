# Payments and email: testing

No automated test sends a real email or touches a wallet. Tests use the separate `_test` database and
keep email in memory or in local files.

| Command                              | Covers                                                        |
| ------------------------------------ | ------------------------------------------------------------- |
| `npm test`                           | Rules, templates, the Resend connection (simulated), screens  |
| `npm run test:db`                    | Payments, email queue, sign-in links, contact form, migration |
| `npx playwright test payments-email` | The whole story in a browser, with a demo payment             |
| `npm run mail:preview`               | Writes every email, in English and Bangla, to look at         |

Main files: `backend/tests/db/payments.test.js`, `backend/tests/db/email.test.js`,
`backend/tests/mailer.test.js`, `tests/e2e/payments-email.spec.js`.

## Results, 1 January 2027

**Passed:** backend 253, database 413, screens 230, production build, lint. Browser: every one of the
111 tests passed. The full run had 107 passes; three older tests expected wording that had changed, and
one met the limit of 10 sign-ups an hour. They were updated where needed and passed when run again.

**Failed:** none open.

**Blocked, needs your accounts:** real delivery through Resend, how the emails look in Gmail and
Outlook, and the migration on the live database.

## Try it yourself

1. `npm run db:migrate` (back up first), then `npm run dev`.
2. **Storefront › Payments**: turn on bKash and its demo mode, and save.
3. Open your store, buy something, choose bKash and press **Generate sample payment**.
4. **Orders**: open the order and press **Verify payment & confirm order**.
5. With `MAIL_TRANSPORT=outbox`, the emails are files in `backend/storage/mail-outbox`.
