# PWA Feedback Hub

Internal customer feedback outreach, human-reviewed email drafting, native feedback collection, opt-out suppression, and product-insights console for **Convert to App (PWA)** on the Wix App Market.

## Current Status: Phases 1–8 Implemented (Production Sending Safely Locked OFF)

- **Mode:** Runs immediately in **Demo Mode** with zero credentials required; automatically activates live Supabase, Google Sheets, Gemini, and local Docker n8n CE routes as soon as you add your keys in Secrets / Render Environment.
- **Safety Lock:** `PRODUCTION_SENDING_ENABLED=false` and `TEST_MODE_DEFAULT=true` by default so zero real customer emails can be sent until you run the Phase 6 test email and explicitly sign off for Phase 8 pilot.
- **Budget:** ₹0 initial development budget.

## Implemented Phase Artifacts

- **Phase 1 — Interactive Demo UI:** `/frontend` (11 admin views, Demo persistence + Reset, Anti-Slop, RBAC persona switcher).
- **Phase 2 — Supabase Schema, RLS & Sanitized Sheet Sync:** `/backend/supabase/migrations/0001_initial_schema.sql`, `/backend/src/config/env.ts`, `/backend/src/auth/supabase.ts` (new publishable/secret keys + `SUPABASE_JWKS_URL` asymmetric verification), `/backend/src/services/googleSheets.ts` (14-column allowlist via lightweight `jose` RS256 OAuth).
- **Phase 3 — Safe Public Website Fetcher & Free-Tier Gemini:** `/backend/src/services/websiteFetcher.ts` (private-IP/redirect/size guard) & `/backend/src/services/geminiResearch.ts` (`gemini-4-hydrogen` / `gemini-3.1-flash-lite` free-tier allowlist, zero PII sent).
- **Phase 4 — Immutable Approval Locks, Campaigns & Backups:** `/backend/src/services/outreachEngine.ts` & `/backend/src/routes/adminRoutes.ts` (SHA-256 approval hash, edit invalidation trigger, dry-run validation, dual-key n8n token rotation, secret-free backup/restore).
- **Phase 5 — Production Public Feedback & Unsubscribe Routes:** `/backend/src/routes/publicRoutes.ts` + direct `/feedback/:token` & `/unsubscribe/:token` SPA routes (independent of local n8n, scanner-safe read-only GET, explicit POST opt-out confirmation).
- **Phase 6 & 8 — Local Docker n8n CE Workflows & Pilot Runbook:** `/workflows/docker-compose.yml`, portable Community Edition JSON workflows (`01`–`04`), `/backend/src/routes/n8nRoutes.ts`, and `/workflows/README_N8N_DOCKER_SETUP.md`.
- **Phase 7 — Automated Security & QA Suite:** `/backend/src/tests/phaseAcceptance.ts` (`npm run test:qa`).

## Commands

```bash
npm install
npm run dev          # Starts Vite frontend dev server on port 3000
npm run dev:backend  # Starts standalone Express backend API (port 4000)
npm run test:qa      # Runs Phase 2–8 automated QA & security acceptance suite
npm run lint         # Strict TypeScript type-check (tsc --noEmit)
npm run build        # Production frontend bundle build
```

