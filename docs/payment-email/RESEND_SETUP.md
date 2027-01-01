# Set up Resend

NexOps sends email through [Resend](https://resend.com). Until you finish these steps the site works
normally, but sends nothing. Never put the API key in chat, in a file on GitHub, or in a screenshot.

## Two ways to start

|                    | Without your own domain                     | With your own domain                |
| ------------------ | ------------------------------------------- | ----------------------------------- |
| `MAIL_FROM`        | `onboarding@resend.dev`                     | for example `orders@yourdomain.com` |
| Who receives email | **Only** the address of your Resend account | Everyone                            |
| Good for           | Trying it and showing a demo                | Real customers                      |

A `…onrender.com` address is not your domain, so it cannot be verified.

## Steps

1. Create an account at resend.com with an email address you can open.
2. **Domains › Add Domain**: enter your domain. Resend shows some DNS records. Copy each one exactly
   into the DNS page of the company where you bought the domain, then press **Verify**. It usually
   takes under 15 minutes and can take up to 72 hours. Skip this step for the demo way.
3. **API Keys › Create API Key**: choose **Sending access**. If you have a domain, limit the key to
   it. Resend shows the key only once.
4. Enter the settings. On your computer they go in `backend/.env`, and on the live site in
   **Render › your service › Environment**:

   ```
   MAIL_TRANSPORT=resend
   RESEND_API_KEY=            (your key)
   MAIL_FROM=                 (see the table above)
   MAIL_FROM_NAME=NexOps AI
   SUPPORT_EMAIL=             (your help address, optional)
   ```

5. Restart. If a setting is missing or wrong, the server refuses to start and names the setting.
6. Sign in and open **Storefront › Email notifications**. It should say **Connected**. Press **Send a
   test to my email**. Without a domain, your NexOps account must use the same address as your Resend
   account.
7. Open **Settings › Your account** and confirm your own address, so you receive store alerts.

## Limits

The free plan allows **100 emails a day and 3,000 a month**, with up to 3 domains. Each wallet order
uses about three: receipt, alert to you, confirmation. At the daily limit NexOps waits until the next day
(midnight UTC, 6 a.m. in Bangladesh), then sends the most important emails first. Shoppers still see
everything on their order page. If orders grow, choose a paid plan or turn some emails off.

Limits were read on 1 January 2027 from Resend's
[quotas page](https://resend.com/docs/knowledge-base/account-quotas-and-limits).

## When something fails

| Shown in Email notifications             | What to do                                                      |
| ---------------------------------------- | --------------------------------------------------------------- |
| Off                                      | `MAIL_TRANSPORT` is not `resend`                                |
| The sending domain is not verified       | Finish step 2, and make sure `MAIL_FROM` uses that domain       |
| The email service did not accept the key | Make a new key in Resend, replace `RESEND_API_KEY`, restart     |
| No sending credit left                   | The daily or monthly limit is used up. Wait, or change the plan |
| The email service refused it             | The customer's address is probably wrong                        |
| Sent, but it did not arrive              | Check the spam folder, then **Emails** in Resend                |
