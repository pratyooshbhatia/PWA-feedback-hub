# PWA Feedback Hub — Master Project Specification

**Version:** 1.2 (Approved V1 Scope + Phase 1 Active)  
**Product:** Convert to App (PWA) for Wix (`https://www.wix.com/app-market/pwa`)  
**Budget Policy:** ₹0 Initial Development Budget (Free-first architecture; no paid services or auto-converting trials without explicit owner approval).

---

## 1. Confirmed Architecture & Stack

- **Frontend:** React + TypeScript + Vite — deployable to **Cloudflare Pages** (preferred for free commercial-compatible static hosting), Render Static Sites, or Vercel.
- **Backend (Phase 2+):** Node.js + Express — deployable to **Render Free** during development/testing (cold-start aware, stateless, never reliant on ephemeral local filesystem).
- **Database, Auth & Storage (Phase 2+):** **Supabase Free** (PostgreSQL + RLS + Supabase Auth with 4-tier RBAC + Storage for bounded media assets).
- **AI (Phase 3+):** Google Gemini via `@google/genai` server-side SDK using free-tier eligible Flash models (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`); never silently falls back to paid models; zero PII, credentials, or unredacted private feedback transmitted to unpaid Gemini endpoints; manual research/editing preserved if quota is exhausted.
- **Automation & Sending (Phase 6):** Free self-hosted **n8n Community Edition** running via local Docker for development/testing, with portable workflows compatible with n8n Cloud or self-hosted VPS later. Sole production Gmail sender using minimum send-only OAuth scope for v1.
- **Customer Source Data (Phase 2+):** Read-only **sanitized copy** of Google Sheet (<10,000 rows, strict 14-column allowlist). Never connect the original token-containing operational sheet.
- **Public Customer Routes:** Native Branded Feedback Form (`/feedback/:token`) and Native Unsubscribe Page (`/unsubscribe/:token`) operate independently of local n8n (availability depends on hosted web app; no 24/7 claim until production hosting is verified).

---

## 2. Core Functional Requirements (V1)

1. **Sanitized Import & Eligibility:** Strict 14-column allowlist (`ID`, `SiteURL`, `siteOwnerEmail`, `Owner`, `title`, `planName`, `plan`, `PWA LIVE`, `App Installed`, `App Removed`, `appInstallsCount`, `Appopenscount`, `Created Date`, `expiresOn`). Exclude all token, credential, device, and purchase columns. Separate `ContactAuthorization` record required; missing authorization or unknown status blocks sending. Non-destructive re-imports preserve feedback, campaign history, and suppressions.
2. **Deterministic Greeting Resolution:** Credible human `Owner` → `Hi <Name>,`; else verified researched business name → `Hi <Business> Team,`; else plausible `title`/domain → `Hi <Brand> Team,`; else `Hi there,` flagged for human review. Never overwrite source `Owner`.
3. **Safe Research & Strict Anti-Slop Guardrails:** Public homepage + max 2 same-site pages, SSRF/redirect/private-IP protection, untrusted-data framing. Automated anti-slop validator enforces 30–60 words, valid evidence references, zero hype/buzzwords/emojis/flattery, and zero unverified claims (never promise temporarily unavailable push notifications or offline mode).
4. **In-Dashboard Mail, Typography & Media Studio:** Full in-dashboard email body editor (plain-text default + optional styled HTML), font family/size/spacing/tone controls passed to composer & AI stage, bounded media/attachment manager (≤2 MB, allowlisted MIME types, deliverability advisory).
5. **Mandatory Human Review & Exact Draft Locking:** 3-panel Review Queue with `Approve`, `Approve & Next`, `Disapprove (with reason)`, `Skip`, and live editing. Every edit increments draft version and invalidates prior approval via content hash. Never send from approval.
6. **Campaigns, Dry Runs, Unified ID Mapping & Future Newsletters:** Complete relational mapping `Customer ID ↔ Campaign ID ↔ Invitation ID ↔ Draft Version ID ↔ Send Attempt ID ↔ Gmail Message/Thread ID ↔ Feedback Response ID`. Pre-launch Dry Run, Admin Test Campaign mode, Start/Pause/Resume/Cancel, swappable `SenderProfile`, and opt-in-gated `PRODUCT_UPDATE_NEWSLETTER` type.
7. **Identifiable Native Feedback Form & Triage:** High-entropy opaque token links (zero PII in URL), read-only GET, POST-only idempotent submit, customer linkage for personal follow-up, explicit follow-up yes/no consent, triage workflow, Product Backlog grouping (counting distinct responses), 1-click manual Gmail reply logging (v1), optional v2 thread-scoped Gmail reply sync (off by default), and formula-safe CSV export.
8. **Native Customer Opt-Out & Suppression Management:** Unique opaque unsubscribe link in every outreach email, branded public unsubscribe page requiring explicit POST confirmation (scanner-safe GET), granular scopes (`Feedback Outreach`, `Product Newsletters`, `All Communications`), immediate enforcement blocking even previously approved/queued emails, preserved across re-imports and restores, documented consent required to restore eligibility, dedicated Suppression dashboard section, and campaign opt-out rate analytics.
9. **Database Backup, Export & Recovery (`Settings → Backup & Recovery`):** Manual on-demand backups with SHA-256 checksums, scheduled local n8n backup tracking (flagging missed backups when n8n is offline), individual category CSV/JSON exports, separate Storage media manifest, configurable retention (30 days default), zero secrets in exports, restore preview with integrity validation, Owner-only confirmation, automatic pre-restore safety snapshot, guaranteed opt-out preservation, forced campaign pause on restore, and Supabase-unavailable recovery runbook.
10. **In-Dashboard Team RBAC, Rate Limiting & Safe Key Rotation:** 4-tier hierarchy (`Owner`, `Admin`, `Reviewer`, `Analyst`), sliding-window rate limits, dynamic free-tier Gemini model switcher, and in-dashboard rotation for internal n8n service tokens (hashed in DB) while third-party provider secrets stay strictly server-side.

---

## 3. Phased Implementation Checklist

- [x] **Phase 0 — Plan:** Confirmed architecture, ₹0 budget, 14 additions, native opt-out, backup/recovery, deployment strategy.
- [x] **Phase 1 — Interactive Demo:** Complete 11-view dashboard, isolated Native Feedback & Unsubscribe previews, persistent demo state + Reset, RBAC persona switcher, anti-slop validator, backup/restore simulation, governance docs.
- [ ] **Phase 2 — Supabase & Sanitized Sheet:** Live Supabase Free DB/Auth/Storage + RLS + read-only 14-column Google Sheet sync.
- [ ] **Phase 3 — Website Research & Gemini:** Safe server-side public fetcher + `gemini-4-hydrogen` structured JSON research & intro.
- [ ] **Phase 4 — Approvals, Campaigns & Newsletters:** Server-enforced SHA-256 draft locks, Dry Run, swappable Sender Profiles, opt-in gated newsletters.
- [ ] **Phase 5 — Production Native Form & Opt-Out:** Rate-limited token-hashed public endpoints + scanner-safe GET/POST flows.
- [ ] **Phase 6 — Local Docker n8n CE & Gmail Test:** Step-by-step Docker/n8n guide, portable workflow JSONs (Sync, Research, Send Worker, Scheduled Backup), 1 fictional test send to admin mailbox.
- [ ] **Phase 7 — Security, Backup & QA Audit:** Automated acceptance suite, restore test in separate environment, free-tier & Render cold-start audit.
- [ ] **Phase 8 — Controlled Live Pilot & Optional v2 Sync:** Approved 10–20 eligible customer pilot; optional v2 thread-scoped Gmail reply sync upon separate approval.
