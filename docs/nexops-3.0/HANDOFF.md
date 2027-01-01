# NexOps AI 3.0 — Session Handoff

## Current State

- **Branch**: `main`
- **Database Head**: `0046_security_2fa_entitlements.sql` (46 additive migrations; MySQL 8)
- **All 17 Phases**: Implemented, locally tested, and documented in `docs/nexops-3.0/`.
- **Git**: Local commits only — NOT pushed to GitHub and NOT deployed to production (awaiting explicit owner authorization).

## Recommended Next Steps for Owner / Next Session

1. Run `npm run db:migrate` against your local `nexops_dev` database (after taking a backup) when ready to apply migrations `0037`–`0046` to your dev dataset.
2. Provide live credentials in Render (`RESEND_API_KEY`, verified `MAIL_FROM`, `GROQ_API_KEY`, `AI_MODEL`, and optional courier merchant keys) when ready to move from simulation/outbox to live production.
3. Authorize `git push` to GitHub (`main`) to trigger GitHub Actions CI and Render auto-deploy.
