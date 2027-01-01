# NexOps AI

NexOps AI is a multi-tenant business management system for small businesses. One account can run more than one business, invite team members, manage products and stock, take orders, publish an online storefront, and answer customer messages with help from AI.

It was built for real day to day shop work, not only as a demo. The live storefront for Soft Horizon, a T-shirt business, runs on it.

## Live links

- App: https://nexops-extended-version.onrender.com/
- Example live store: https://nexops-extended-version.onrender.com/store/soft-horizon

Note: the live site runs on a free hosting plan, so the first load after a quiet period can be slow, and background work pauses while it sleeps.

## Who it is for

- Small shop owners who sell through Facebook Messenger and their own online store.
- Small teams that need products, inventory, orders, customers and finance in one place.
- Owners who want AI help for replying to customers, but still want a human to stay in control.

## The problem

A small business often keeps stock in a notebook, orders in Messenger chats, and customer questions in another app. Things get lost, stock counts go wrong, and replies are slow. NexOps puts these jobs in one workspace, per business, with team roles so each person only sees what they should.

## Features in the code

- Accounts with secure sessions, multiple businesses per account, team invitations and roles.
- Products, inventory with stock alerts, customers, orders, finance and analytics pages.
- A published online storefront per business, with guest checkout, order tracking links, promotions, customer accounts and store content pages.
- A Facebook Messenger unified inbox with live updates, automatic scanning (or manual sync), and message delivery review.
- AI reply suggestions, an optional AI auto-pilot that the owner turns on per business, an inventory assistant, and an AI chat on the storefront. AI is off unless a provider key is configured.
- Payments and email modules, media uploads for storefront images, and support for connecting external stores.
- Audit logs, rate limiting, and security headers.

## Tech stack

- Frontend: React 19, Vite, React Router, Tailwind CSS 4, Recharts, Socket.IO client, Lucide icons.
- Backend: Node.js (24 or newer), Express 5, MySQL through mysql2, Zod validation, Pino logging, Helmet, bcrypt, Jose for tokens, Socket.IO for live updates.
- Tests: Vitest, Supertest, Testing Library, and Playwright for end to end tests.
- Deployment: Render for the web service, with a MySQL database. See `render.yaml` and `docs/DEPLOY.md`.

## How it works

This is a modular monolith in one npm workspaces repository. The React app talks to the Express API. The API is split into feature modules such as auth, businesses, messenger, ai, storefront, payments and webchat. Data lives in MySQL and the schema is built by numbered SQL migrations in `database/migrations`. In production, one service serves both the API and the built frontend.

## Project structure

```text
backend/            Express API
  src/modules/      Feature modules (auth, businesses, messenger, ai, storefront, ...)
  src/config/       Environment validation
  src/middleware/   Security and error handling
  tests/            Backend tests
frontend/           React and Vite app
  src/features/     One folder per page area (orders, inventory, inbox, store, ...)
  src/layouts/      Auth layout and business shell
database/
  migrations/       Numbered SQL migrations
tests/e2e/          Playwright end to end tests
docs/               Deployment and other project docs
render.yaml         Render deployment blueprint
```

## Setup

Requirements: Node.js 24 LTS or newer, npm 10 or newer, and a MySQL database.

```bash
npm install
cp backend/.env.example backend/.env
```

Then edit `backend/.env` and fill in your own values. Never commit real secrets.

Main environment variable names (see `backend/.env.example` for the full list):

- App: `NODE_ENV`, `PORT`, `APP_ORIGIN`, `LOG_LEVEL`, `TRUST_PROXY_HOPS`
- Database: `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL_MODE`, `DB_CONNECTION_LIMIT`
- Test database: `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_NAME`, `TEST_DB_USER`, `TEST_DB_PASSWORD`, `TEST_DB_SSL_MODE`
- Auth: `JWT_ACCESS_SECRET`, `CSRF_SECRET`, `REGISTRATION_MODE`
- Commerce: `COMMERCE_ENCRYPTION_KEY`, `WOO_ALLOWED_ORIGINS`
- Messenger (optional): `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `TOKEN_ENCRYPTION_KEY`, `META_OAUTH_REDIRECT_URI`
- AI (optional): `AI_PROVIDER`, `AI_MODEL`, `GROQ_API_KEY`
- Store and email (optional): `MEDIA_STORAGE_DRIVER`, `WEB_DIST_DIR`, `MAIL_TRANSPORT`, `RESEND_API_KEY`, `MAIL_FROM`

Then create the tables and start the app:

```bash
npm run db:migrate
npm run dev
```

The frontend runs at http://localhost:5173 and the backend at http://localhost:4000.

## Commands

| Command                | What it does                                        |
| ---------------------- | --------------------------------------------------- |
| `npm run dev`          | Starts backend and frontend together                |
| `npm run dev:backend`  | Backend only                                        |
| `npm run dev:frontend` | Frontend only                                       |
| `npm run build`        | Production build of the frontend                    |
| `npm test`             | Backend and frontend unit tests                     |
| `npm run test:db`      | SQL integration tests on the isolated test database |
| `npm run test:e2e`     | Playwright end to end tests                         |
| `npm run lint`         | ESLint plus a Prettier check                        |
| `npm run db:migrate`   | Applies pending database migrations                 |

## Status and honest limitations

- This is an actively developed project and it is deployed and in real use for one business. It is not a finished commercial product with paying customers.
- Registration is closed in production, so new accounts are created for people, not by public sign-up.
- The free hosting plan sleeps when idle, which pauses Messenger scanning and other background work.
- AI features need a configured provider key. Without it, AI stays off and the rest of the system still works.
- Some operational areas may still show labelled sample data while they are being completed.
- The realtime and rate limit design assumes a single server instance.
