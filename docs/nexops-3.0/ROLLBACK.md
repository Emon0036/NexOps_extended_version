# NexOps AI 3.0 — Migration & Release Rollback Procedures

All NexOps 3.0 migrations (`0037`–`0046`) are **strictly additive** and preserve all existing tables, rows, and application behavior.

## Application Rollback (Render)

1. In Render → **Events**, click **Rollback** on the previous release.
2. `render.yaml` runs `migrate.js --allow-remote --allow-newer`, allowing an earlier app build to boot safely against a newer additive schema.

## Database Rollback (If Required on a Non-Production / Scratch DB)

Always take a backup first (`npm run cloud:backup` or `mysqldump`). Each migration file (`database/migrations/0037_*.sql` through `0046_*.sql`) documents its exact reverse DDL in its header comment. Roll back in strictly reverse numerical order (`0046` → `0037`), deleting each corresponding row from `schema_migrations`.
