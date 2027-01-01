# Payments and email: API

All paths start with `/api/v1`. Changes need the CSRF header, as everywhere else. `:id` is the
business unless noted. A business you do not belong to answers 404.

## Store team

| Method and path                                             | Who                     | Purpose                                                             |
| ----------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------- |
| `GET /businesses/:id/storefront/payments`                   | Owner, manager          | Payment methods and the list of providers                           |
| `PUT /businesses/:id/storefront/payments`                   | Owner                   | Save all methods: `{ cod, methods }`                                |
| `POST /businesses/:id/orders/:order/payments/:pay/review`   | Owner                   | `{ decision: "verified" }` or `{ decision: "rejected", reason, … }` |
| `GET /businesses/:id/email-settings`                        | Team                    | Switches, status, usage, failed emails                              |
| `PUT /businesses/:id/email-settings`                        | Owner                   | `{ language, footerNote, choices, senderName, replyTo }`            |
| `PUT /businesses/:id/email-settings/texts`                  | Owner                   | `{ template, language, subject, heading, message }`; `null` resets  |
| `POST /businesses/:id/email-settings/address`               | Owner                   | `{ email }`, or `null` to use the owner's address                   |
| `GET /businesses/:id/email-settings/preview`                | Team                    | `?template=confirmed&language=bn`                                   |
| `POST /businesses/:id/email-settings/test`                  | Owner                   | Sends one test to the person who asked                              |
| `POST /businesses/:id/email-settings/messages/:m/retry`     | Owner                   | Tries a failed email again                                          |
| `POST /businesses/:id/storefront/contact-messages/:m/reply` | Team with inbox replies | `{ reply }`                                                         |

## Shoppers

| Method and path                                          | Purpose                                                                                           |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `POST /storefronts/:slug/orders`                         | Gains `payment: { method, senderNumber, transactionId }`. Without it: cash on delivery, as before |
| `POST /storefronts/:slug/orders/payment`                 | New details after a rejection, with the order link's token                                        |
| `POST /storefronts/:slug/account/orders/:number/payment` | The same for a signed-in shopper                                                                  |
| `POST /storefronts/:slug/contact`                        | Gains `phone`, `subject`, `orderNumber`                                                           |

## Team sign-in

| Method and path               | Purpose                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/password/forgot`  | Always 202, whether or not the account exists                                                                                      |
| `POST /auth/password/reset`   | `{ token, password }`. Works once, 30 minutes; ends all sessions                                                                   |
| `POST /auth/email/verify`     | `{ token }`. Works once, 48 hours                                                                                                  |
| `PATCH /auth/me`              | `{ name?, email?, currentPassword? }`. A new email needs the password and must be confirmed again; a confirmed old address is told |
| `GET /auth/email`             | Is my address confirmed, and can this server send email                                                                            |
| `POST /auth/email/resend`     | New confirmation link                                                                                                              |
| `POST /email-address/confirm` | Confirms a store's alert address                                                                                                   |

Common error codes: `PAYMENT_ALREADY_REVIEWED`, `INVALID_TOKEN`, `MAIL_UNAVAILABLE`.
