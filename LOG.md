# Development Log (`LOG.md`)

Tracks phase-by-phase engineering work, encountered blockers, fixes applied, and upcoming phase gates for **PWA Feedback Hub**.

---

## 2026-12-02 — Phase 0 (Planning & Architecture Alignment)

### What We Did
- Reviewed the complete master specification (`PROJECT_SPEC.md`) and aligned on all core v1 architectural decisions:
  - Native branded feedback form & native scanner-safe unsubscribe page built into this app (independent of local n8n).
  - Supabase Free (PostgreSQL + Auth + Storage) for Phase 2+ persistence and 4-tier RBAC.
  - Identifiable opaque-token attribution (zero PII in URLs) so customer issues can be resolved personally.
  - Local Docker n8n Community Edition for Phase 6 dev/testing with portable workflows.
  - Strict ₹0 initial development budget and free-first deployment architecture (Cloudflare Pages frontend + Render Free backend + Supabase Free + GitHub monorepo).
- Incorporated all 14 additional workspace requirements (in-dashboard Team RBAC, lean zero-bloat architecture, strict TS/lint discipline, dashboard Gemini model switching & safe internal n8n token rotation, full in-dashboard mail/typography/media studio, unified `Customer ↔ Campaign ↔ Message ↔ Gmail Thread ↔ Response` ID mapping, rate limiting, future opt-in Feature Newsletters, Dry Run & Test Campaigns, swappable Sender Profiles, strict AI + UI anti-slop guardrails, and v1 manual Gmail reply logging + v2 thread-scoped sync roadmap).
- Added mandatory Native Customer Opt-Out & Suppression Management and Settings → Backup & Recovery specifications.

### Blockers & Fixes
- **Blocker / Governance Guard:** Requested in-dashboard API key rotation vs. browser secret security.
  - **Fix:** Separated external third-party provider secrets (`GEMINI_API_KEY`, Supabase service key, Gmail OAuth) into server-side Secrets / n8n credential store (masked health + rotation checklist in Settings), while providing full zero-downtime in-dashboard rotation (dual-key grace window + SHA-256 hashing) for internal n8n ↔ Backend service tokens and full in-dashboard Gemini model switching.
- **Blocker / Hosting Policy:** Vercel Hobby non-commercial restriction for a Wix App Market product.
  - **Fix:** Selected **Cloudflare Pages** as preferred free commercial-compatible frontend static host, paired with **Render Free** for the stateless Express backend and clean separate `/frontend`, `/backend`, and `/shared` folders with dedicated `.env.example`, `render.yaml`, `backend/Dockerfile`, `frontend/vercel.json`, and `frontend/public/_redirects`.

---

## 2026-12-02 — Phase 1 (Interactive Demo Build)

### What We Built
- **Monorepo Structure:** Cleanly separated `/shared` (pure TS domain types, deterministic greeting resolver, anti-slop validator, CSV formula sanitizer, suppression engine, reconciled metrics), `/backend` (standalone Express server with strict CORS allowlist, sliding-window rate limiter, cold-start `/api/health`, fail-closed `/api/v1/*` Phase 1 guard, Dockerfile, `backend/.env.example`), and `/frontend` (all 11 admin console views + isolated public Feedback & Unsubscribe pages + persistent `localStorage` demo store + Reset Demo Data + `frontend/.env.example`).
- **Governance Docs:** Maintained `PROJECT_SPEC.md`, `DECISIONS.md`, `README.md`, and `LOG.md`.
- **Interactive Workflows:** Realistic 14-customer fictional dataset covering every edge case (blank Owner, ambiguous `"admin"` Owner, duplicate/shared email across two Wix sites, removed app, unknown authorization, HTTP 503 failed research fallback, `DELIVERY_UNKNOWN` timeout hold, native opt-out, native form submission, and direct Gmail reply).
- **Verification & Fixes:**
  - Verified deterministic greeting resolution (`Hi John,`, `Hi Urban Fitness Team,`, `Hi Crumb & Hearth Bakery Team,`, `Hi there,`), Anti-Slop rejection of hype & push-notification claims, CSV formula-injection neutralization, and reconciled dashboard metrics via automated assertions.
  - **Fix:** Narrowed `OptOutScope` literal union in `confirmPublicOptOut` state transition to satisfy strict TypeScript (`tsc --noEmit`).

### Active Phase 2+ Blockers (Intentionally Deferred Until User Approval)
1. **Supabase Free Project Provisioning (Phase 2):** Requires owner to create a free Supabase project, choose cloud region, and supply `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`, and `SUPABASE_DATABASE_URL` via environment secrets.
2. **Sanitized Google Sheet Access (Phase 2):** Requires owner to prepare the separate allowlisted 14-column copy (never the original token-containing sheet), confirm Service Account vs. OAuth, and confirm sample values for `PWA LIVE`, `App Installed`, and `App Removed`.
3. **Wix Contact Authorization & Privacy Notice (Phase 2 / Phase 4–5):** Requires owner confirmation of contact-permission criteria, final customer-facing brand (`Convert to App (PWA)` vs. `Mobile App (PWA)`), email copy, form questions, and privacy policy URL.
4. **Local Docker n8n CE & Personal Gmail OAuth (Phase 6):** Requires Docker setup on owner's machine and send-only Gmail OAuth configuration before any real test email is sent to the admin test mailbox.

---

## 2026-12-02 — Supabase New Publishable/Secret Keys & JWKS Auth Migration

### What We Did
- Installed latest `@supabase/supabase-js` and `jose` for Supabase client support and asymmetric remote JWKS JWT verification.
- Updated `/.env.example`, `/frontend/.env.example`, `/backend/.env.example`, and `/render.yaml` to prefer:
  - `VITE_SUPABASE_URL` (Frontend-safe + Backend)
  - `VITE_SUPABASE_PUBLISHABLE_KEY` (Frontend-safe opaque `sb_publishable_...` key)
  - `SUPABASE_SECRET_KEY` (Strictly server-side opaque `sb_secret_...` key)
  - `SUPABASE_JWKS_URL` (Server-side asymmetric JWKS verification endpoint)
  - `SUPABASE_DATABASE_URL` (Strictly server-side PostgreSQL URI)
  - Retained commented legacy fallbacks (`VITE_SUPABASE_ANON_KEY`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) for backward compatibility.
- Added `/backend/src/config/env.ts` to validate URLs, classify opaque keys without parsing them as JWTs, prefer new keys over legacy fallbacks, block swapped keys (`sb_secret_*` in publishable slot or `sb_publishable_*` in secret slot), reject forbidden `VITE_SUPABASE_SECRET_KEY` / `VITE_SUPABASE_DATABASE_URL` exposure, and derive default `${url}/auth/v1/.well-known/jwks.json` when `SUPABASE_JWKS_URL` is omitted.
- Added `/backend/src/auth/supabase.ts` with server-only admin client initialization (`SUPABASE_SECRET_KEY`), asymmetric user Auth JWT verification against `SUPABASE_JWKS_URL` via `jose` (with server-side `admin.auth.getUser(token)` fallback only for legacy HS256 tokens), and `requireAdminAuth()` middleware enforcing `ADMIN_ALLOWLIST_EMAILS`.
- Added `/frontend/src/lib/supabaseClient.ts` reading strictly public `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (blocking accidental `sb_secret_*` values) and updated `SettingsView` (`Service Tokens & Secrets` and `Free-Tier & Hosting`) to reflect all 5 required fields and live public configuration status with zero browser secret inputs.

### Blockers & Fixes
- None encountered during implementation; Phase 1 Demo continues running cleanly with zero credentials configured.

