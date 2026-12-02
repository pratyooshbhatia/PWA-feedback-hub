# Architecture & Product Decision Log

All major technical, financial, design, privacy, and integration decisions for **PWA Feedback Hub** are recorded here.

| ID | Date | Decision | Chosen Option | Rationale & Constraints | Status |
|---|---|---|---|---|---|
| DEC-001 | 2026-12-02 | Budget Policy | ₹0 initial development budget | No paid subscriptions, auto-converting trials, or paid API tiers without explicit owner approval. Surface free-tier limits in dashboard. | Confirmed |
| DEC-002 | 2026-12-02 | Feedback Collection Provider | Native branded form built into this app | Full UX control, PII-free opaque tokens, direct DB writes independent of local n8n, kept behind an adapter interface. | Confirmed |
| DEC-003 | 2026-12-02 | Database, Auth & Storage | Supabase Free (PostgreSQL + Auth + Storage) | Relational constraints for unique sends, atomic job locks, RLS, 4-tier RBAC, 500 MB DB / 1 GB Storage free. Monitor 7-day inactivity pause. | Confirmed |
| DEC-004 | 2026-12-02 | Respondent Attribution | Identifiable via high-entropy opaque token | Enables personal follow-up to resolve customer issues without putting email/ID in URLs; disclosed transparently with explicit follow-up yes/no consent. | Confirmed |
| DEC-005 | 2026-12-02 | Automation Engine | Local Docker n8n Community Edition (dev/test) | ₹0 cost, full Community Edition compatibility, portable to n8n Cloud or self-hosted VPS later. Public forms/opt-out stay independent of local n8n. | Confirmed |
| DEC-006 | 2026-12-02 | Deployment Architecture | Cloudflare Pages (FE) + Render Free (BE) + Supabase Free + GitHub monorepo | Cloudflare Pages avoids Vercel Hobby non-commercial restriction; Render Free handles Express backend with cold-start UX handling; no local ephemeral disk reliance. | Confirmed |
| DEC-007 | 2026-12-02 | Gemini Model & Privacy | Dynamic free-tier Flash switcher (`gemini-4-hydrogen` / `gemini-3.1-flash-lite`) | Never silently fall back to paid models; zero customer PII/credentials sent to unpaid Gemini; manual research/edit preserved on quota exhaustion. | Confirmed |
| DEC-008 | 2026-12-02 | Key Rotation & Secret Boundaries | Dashboard rotation for internal n8n service tokens; server-side Secrets for third-party API keys | Raw `GEMINI_API_KEY` and Supabase service keys never enter browser forms or client bundles; internal n8n tokens hashed (SHA-256) with dual-key grace period. | Confirmed |
| DEC-009 | 2026-12-02 | Native Opt-Out & Suppression | Opaque token public unsubscribe page with scanner-safe GET + POST confirmation | Granular scopes (`feedback`, `newsletter`, `all`), immediate suppression blocking queued/approved drafts, preserved across imports/restores, consent required to restore. | Confirmed |
| DEC-010 | 2026-12-02 | Backup, Export & Recovery | Manual JSON/CSV exports + local n8n scheduled backups + verified restore flow | 30-day default retention, SHA-256 checksums, pre-restore safety backup, zero secrets exported, preserves opt-outs, forces restored campaigns to `PAUSED`. | Confirmed |
| DEC-011 | 2026-12-02 | Gmail Integration & Replies | Send-only Gmail OAuth in v1 + 1-click manual reply logging; v2 optional thread-scoped sync | Protects personal inbox privacy; never auto-retries `DELIVERY_UNKNOWN` timeouts; v2 sync restricted strictly to known outbound `gmailThreadId` values upon separate approval. | Confirmed |
| DEC-012 | 2026-12-02 | Phase 1 Demo Persistence | Browser `localStorage` with explicit Reset Demo Data button | Enables full interactive testing across refreshes with zero live credentials or external side effects; cleanly isolated behind store adapter for Phase 2 Supabase swap. | Confirmed |
| DEC-013 | 2026-12-02 | Supabase API Keys & Auth Verification | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, server-only `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`, `SUPABASE_DATABASE_URL` | Adopts Supabase's opaque publishable/secret key format (`sb_publishable_*`, `sb_secret_*`) without parsing API keys as JWTs; verifies asymmetric user Auth tokens via `jose` remote JWKS; keeps secret key & DB URI strictly server-side while retaining legacy anon/service_role fallback. | Confirmed |

## Open Phase-Gated Decisions (Pending Before Respective Phases)

- **Gate P2-A (Before Phase 2):** Confirm Supabase project region, initial Owner email, and read-only sanitized Google Sheet access method (Service Account vs. OAuth).
- **Gate P2-B (Before Phase 2):** Inspect 10 sanitized sample rows to confirm exact semantics of `PWA LIVE`, `App Installed`, `App Removed`, and Wix contact-authorization criteria.
- **Gate P4-A (Before Phase 4–5):** Confirm preferred customer-facing brand (`Convert to App (PWA)` vs. `Mobile App (PWA)`), final email copy, form questions, privacy notice URL, and retention period.
- **Gate P6-A (Before Phase 6–8):** Confirm admin test mailbox, pilot daily send cap (recommended 10–20/day), and explicit go-live sign-off before any real customer email is sent.
