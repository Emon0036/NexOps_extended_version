# Payments and email: progress

Updated 1 January 2027.

| Phase                          | Status | Notes                                             |
| ------------------------------ | ------ | ------------------------------------------------- |
| 00 Audit                       | Done   | [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md)  |
| 01 Payment database            | Done   | Migration 0036                                    |
| 02 Owner payment settings      | Done   | Storefront › Payments                             |
| 03 Checkout                    | Done   | Wallets, copy button, demo mode, new details      |
| 04 Owner verification          | Done   | Verify, reject, ask again, filters, activity log  |
| 05 Email service               | Done   | Resend, chosen instead of Brevo by the owner      |
| 06 Automatic notifications     | Done   | Queue with retries                                |
| 07 Sign-in emails              | Done   | Customers and team, kept apart                    |
| 08 Contact and support         | Done   | Email to the store, receipt, reply from the inbox |
| 09 Email templates             | Done   | English and Bangla                                |
| 10 Owner notification settings | Done   | Storefront › Email notifications                  |
| 11 Testing and security        | Done   | [TESTING.md](TESTING.md)                          |
| 12 Deployment and docs         | Done   | This folder                                       |

## Where things stand

- **Implemented and tested locally:** everything above.
- **Verified live:** nothing yet.
- **Waiting for credentials:** a Resend API key, and your own domain to email customers.
- **Future:** an official gateway such as bKash Merchant. It needs a merchant agreement.

## Known limits

- Answers to your replies arrive in your own mailbox. NexOps does not read incoming email.
- Wallet logos are replaced by letters, because the providers' logos need their permission.
- Resend accepting an email does not prove that it reached the inbox. Bounces show only in Resend.
- On Render's free plan, email waits while the service sleeps.
- Public sign-up for new store owners stays closed on the live site.
- Notices that tap and MYCash still run were not found. The settings page warns about both.
