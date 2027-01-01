import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { E2E_MAIL_DIR } from '../../playwright.config.js';
import {
  E2E_PASSWORD,
  GUEST,
  audit,
  createBusinessViaApi,
  fillShipping,
  guardConsole,
  mailSubject,
  registerViaApi,
  uniqueEmail,
  waitForApiBudget,
} from './helpers.js';

// The whole manual-payment story: a shopper on Elora pays with bKash in demo mode, the owner
// verifies the payment and the order is confirmed, emails go out, the shopper tracks the order,
// writes to the store and resets a password. Demo payment, synthetic people, local outbox only.

const APP_ORIGIN = `http://localhost:${process.env.E2E_WEB_PORT ?? '5174'}`;
const SHOTS = 'screenshots/payments-email';
const SLUG = 'elora-pay';
const NEW_PASSWORD = 'a fresh e2e phrase';

test.use({ storageState: GUEST, reducedMotion: 'reduce', actionTimeout: 10_000 });
test.beforeEach(waitForApiBudget);

async function api(request, method, path, data, expected = 200) {
  const { csrfToken } = await (await request.get('/api/v1/auth/csrf')).json();
  const res = await request.fetch(`/api/v1${path}`, {
    method,
    headers: { Origin: APP_ORIGIN, 'X-CSRF-Token': csrfToken },
    data,
  });
  expect(res.status(), await res.text()).toBe(expected);
  return res.status() === 204 ? null : res.json();
}

/** Waits for one email in the local outbox (the worker runs every five seconds). */
async function mailTo(address, subject) {
  let found;
  await expect
    .poll(
      async () => {
        for (const file of await readdir(E2E_MAIL_DIR).catch(() => [])) {
          const raw = await readFile(join(E2E_MAIL_DIR, file), 'utf8');
          const title = mailSubject(raw);
          if (raw.includes(`\r\nTo: ${address}\r\n`) && subject.test(title)) found = raw;
        }
        return Boolean(found);
      },
      { message: `email ${subject}`, timeout: 30_000 },
    )
    .toBe(true);
  return found;
}
/** The path of the first link to this site in an email. */
const linkIn = (raw, part) => new RegExp(`${APP_ORIGIN}(/[^\\s"<]*${part}[^\\s"<]*)`).exec(raw)[1];

async function capture(page, name, widths = [390, 1440]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
    await audit(page, `${name} at ${width}px`);
  }
}

test('demo payment, owner verification, emails, tracking, contact and password reset', async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const { request } = page;
  const ownerEmail = uniqueEmail('pay.owner');
  const buyerEmail = uniqueEmail('pay.buyer');
  await registerViaApi(request, { name: 'Elora Owner', email: ownerEmail });
  const business = await createBusinessViaApi(request, 'Elora');
  const own = (path) => `/businesses/${business.id}${path}`;

  // The owner confirms their address from the email, so alerts may reach it.
  const verify = linkIn(await mailTo(ownerEmail, /confirm/i), 'verify-email#');
  await page.goto(verify);
  await expect(page.getByRole('heading', { name: 'Your email is confirmed' })).toBeVisible();
  expect(page.url()).not.toContain('token');

  await api(request, 'PUT', own('/storefront'), {
    slug: SLUG,
    accentColor: '#603547',
    contactEmail: 'help@elora.example.test',
    deliveryOptions: [{ label: 'Inside Dhaka', fee: '80' }],
    aiChatEnabled: false,
  });
  await api(request, 'PATCH', own('/storefront/status'), { status: 'published' });
  const { product } = await api(
    request,
    'POST',
    own('/products'),
    { name: 'Rose Oud Perfume', sku: 'ELR-ROSE', price: '1500', stockQty: 5 },
    201,
  );
  const listed = await api(request, 'PATCH', own(`/storefront/products/${product.id}`), {
    visible: true,
  });

  // Store settings, Payments: bKash in demo mode.
  await page.goto(`/app/${business.id}/storefront`);
  await page.getByRole('tab', { name: 'Payments' }).click();
  await page.getByRole('switch', { name: 'Accept bKash' }).click();
  await page.getByRole('switch', { name: 'Demo mode for bKash' }).click();
  await page.getByRole('button', { name: 'Save payment settings' }).click();
  await expect(page.getByText('Payment settings saved')).toBeVisible();
  await capture(page, 'owner-payments');
  await page.getByRole('tab', { name: 'Email notifications' }).click();
  await expect(page.locator('iframe[title^="Email preview"]')).toBeVisible();
  // The owner writes their own confirmation; the shopper gets it further down.
  await page.getByLabel('Email', { exact: true }).selectOption('confirmed');
  await page.getByLabel('Heading').fill('Thank you from Elora, {name}');
  await page.getByRole('button', { name: 'Save email text' }).click();
  await expect(page.getByText('Email text saved')).toBeVisible();
  await expect(
    page
      .frameLocator('iframe[title^="Email preview"]')
      .getByRole('heading', { name: 'Thank you from Elora, Nusrat Jahan' }),
  ).toBeVisible();
  await capture(page, 'owner-email');

  // The shopper: a separate, signed-out browser on a phone.
  const context = await browser.newContext({
    storageState: GUEST,
    reducedMotion: 'reduce',
    viewport: { width: 390, height: 844 },
  });
  const shop = await context.newPage();
  const checkConsole = guardConsole(shop);
  await shop.goto(`/store/${SLUG}/products/${listed.product.slug}`);
  await shop.getByRole('button', { name: 'Add to cart', exact: true }).first().click();
  await shop
    .getByRole('dialog', { name: 'Your cart' })
    .getByRole('link', { name: 'Check out' })
    .click();
  await fillShipping(shop, {
    name: 'Nusrat Jahan',
    phone: '01711-000111',
    line: 'House 12, Road 5, Dhanmondi',
  });
  await shop.getByRole('button', { name: 'Continue to delivery' }).click();
  await shop.getByRole('button', { name: 'Continue to payment' }).click();
  await shop.getByRole('radio', { name: /bKash/ }).check();
  await expect(shop.getByText('Demo Payment: do not send real money')).toBeVisible();
  const wallet = shop.getByRole('region', { name: 'bKash payment details' });
  await expect(wallet.getByText('৳1,580')).toBeVisible();
  await shop.getByRole('button', { name: 'Generate sample payment' }).click();
  await wallet.getByLabel('Email').fill(buyerEmail);
  await capture(shop, 'checkout-demo', [360, 390, 768, 1440]);
  await shop.getByRole('button', { name: 'Review order' }).click();
  await shop.getByRole('button', { name: /^Confirm order/ }).click();
  await expect(
    shop.getByText('Your order has been placed successfully. Payment verification is pending.', {
      exact: false,
    }),
  ).toBeVisible();
  const orderNumber = (await shop.getByText(/^NX-[0-9A-F]{16}$/).textContent()).trim();
  await capture(shop, 'order-placed');
  await mailTo(buyerEmail, /We received your order/);
  await mailTo(ownerEmail, new RegExp(`Check a payment for order ${orderNumber}`));

  // The owner verifies, which also confirms the order.
  await page.goto(`/app/${business.id}/orders`);
  await page
    .getByRole('button', { name: `View order ${orderNumber}` })
    .first()
    .click();
  const dialog = page.getByRole('dialog', { name: `Order ${orderNumber}` });
  await expect(dialog.getByText('Demo payment', { exact: true })).toBeVisible();
  await capture(page, 'owner-review');
  await dialog.getByRole('button', { name: 'Verify payment & confirm order' }).click();
  await expect(dialog.getByText('Confirmed', { exact: true })).toBeVisible();
  const { items } = await api(request, 'GET', own('/inventory'));
  expect(items.find((i) => i.product.id === product.id).stockQty).toBe(4);

  // The confirmation email opens the order without an account.
  const confirmation = await mailTo(buyerEmail, /Your order has been confirmed/);
  expect(confirmation).toContain('Thank you from Elora, Nusrat Jahan');
  await shop.goto(linkIn(confirmation, 'orders/track#'));
  await expect(shop.getByText(orderNumber)).toBeVisible();
  await expect(shop.getByText(/Payment verified/i).first()).toBeVisible();
  await expect(shop.getByText('A practice payment. No real money was sent.')).toBeVisible();
  await capture(shop, 'order-confirmed');

  // The shopper writes to the store; the owner's copy answers straight to the shopper.
  await shop.goto(`/store/${SLUG}/contact`);
  await shop.getByLabel('Your name').fill('Nusrat Jahan');
  await shop.getByLabel('Email address').fill(buyerEmail);
  await shop.getByLabel('Message', { exact: true }).fill('When will my perfume arrive?');
  await shop.getByRole('button', { name: 'Send message' }).click();
  await expect(shop.getByText('Enter a subject.')).toBeVisible();
  await shop.getByLabel('Subject').fill('Delivery time');
  await shop.getByLabel('Order number (optional)').fill(orderNumber);
  await capture(shop, 'contact');
  await shop.getByRole('button', { name: 'Send message' }).click();
  await expect(shop.getByText('Your message has reached Elora.')).toBeVisible();
  const enquiry = await mailTo(ownerEmail, /New message from Nusrat Jahan: Delivery time/);
  expect(enquiry).toContain(`\r\nReply-To: ${buyerEmail}\r\n`);
  await page.goto(`/app/${business.id}/inbox?channel=contact`);
  await page.getByRole('button', { name: 'Reply' }).click();
  await page.getByLabel('Reply to Nusrat Jahan').fill('It arrives tomorrow.');
  await page.getByRole('button', { name: 'Send reply' }).click();
  await expect(page.getByText('It arrives tomorrow.')).toBeVisible();
  await capture(page, 'owner-inbox');
  expect(await mailTo(buyerEmail, /^Re: Delivery time/)).toContain('It arrives tomorrow.');

  // A store account with a forgotten password.
  await api(
    context.request,
    'POST',
    `/storefronts/${SLUG}/account/register`,
    { name: 'Nusrat Jahan', email: buyerEmail, password: E2E_PASSWORD },
    201,
  );
  await context.clearCookies();
  await shop.goto(`/store/${SLUG}/account/forgot-password`);
  await shop.getByLabel('Email').fill(buyerEmail);
  await shop.getByRole('button', { name: /send|reset/i }).click();
  await shop.goto(linkIn(await mailTo(buyerEmail, /Reset your/), 'account/reset#'));
  await shop.getByLabel('New password').fill(NEW_PASSWORD);
  await shop.getByRole('button', { name: 'Save new password' }).click();
  await expect(shop.getByText(/Your password is changed/)).toBeVisible();
  const signIn = (password, expected) =>
    api(
      context.request,
      'POST',
      `/storefronts/${SLUG}/account/login`,
      { email: buyerEmail, password },
      expected,
    );
  await signIn(E2E_PASSWORD, 401);
  await signIn(NEW_PASSWORD, 200);

  // The owner does the same for the dashboard, from the sign-in page.
  await page.context().clearCookies();
  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(ownerEmail);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText(/If a NexOps account uses/)).toBeVisible();
  await capture(page, 'staff-forgot');
  await page.goto(linkIn(await mailTo(ownerEmail, /Reset your/), 'reset-password#'));
  await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('Confirm new password').fill(NEW_PASSWORD);
  await capture(page, 'staff-reset');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Email').fill(ownerEmail);
  await page.getByLabel('Password', { exact: true }).fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/businesses/);
  checkConsole();
  await context.close();
});
