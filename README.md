# PWA Feedback Hub

Internal customer feedback outreach, human-reviewed email drafting, native feedback collection, opt-out suppression, and product-insights console for **Convert to App (PWA)** on the Wix App Market.

## Current Status: Phase 1 — Interactive Demo

- **Mode:** Demo Mode (Fictional Data · Test Mode ON · Zero live integrations or emails sent).
- **Persistence:** All Phase 1 demo actions persist in browser `localStorage`. Use **Settings → Free-Tier & Hosting → Reset Demo Data** (or the top-bar Reset button) to restore the clean fictional seed dataset at any time.
- **Budget:** ₹0 initial development budget.

## Target Deployment Architecture (Phase 2+)

| Layer | Target Provider (₹0 Dev/Test) | Notes |
|---|---|---|
| **Frontend** | Cloudflare Pages (preferred for commercial use), Render Static Sites, or Vercel | Static Vite SPA; custom domains supported without code changes. |
| **Backend** | Render Free (Node.js + Express) | Stateless API with cold-start loading/retry UX; zero reliance on ephemeral local disk. |
| **Database, Auth & Storage** | Supabase Free | PostgreSQL + RLS + Supabase Auth (4-tier RBAC) + Storage (bounded media ≤2 MB). Monitor 500 MB DB & 7-day inactivity pause. |
| **Automation & Gmail** | Local Docker n8n Community Edition | Portable Community Edition workflows (`workflows/` in Phase 6). Public feedback & unsubscribe pages remain independent of local n8n. |

## What You Can Test in Phase 1 Demo

1. **Overview:** Filter by campaign, inspect reconciled KPIs (`Unique Response Rate` with denominator, `Avg Satisfaction` excluding unrated, `Opt-out Rate`), outreach funnel, satisfaction distribution, and honest integration health.
2. **Customers:** Search, filter by plan/status/permission/duplicates, explicitly select customers, verify Contact Authorization, and run the **Simulated Sanitized Sheet Re-Import** (proving token columns are ignored and history/suppressions are preserved).
3. **Research:** Inspect extracted website evidence, deterministic greeting resolution (`Owner` → verified website + `Team` → `title`/domain + `Team` → `Hi there,`), and manual research editing fallback.
4. **3-Panel Review Queue:** Edit Subject, Greeting, Intro, or Body directly in the dashboard; observe live **Anti-Slop Validation**; verify that editing an approved draft increments version and invalidates approval; test `Approve`, `Approve & Next`, `Disapprove (with reason)`, `Skip`, and `J`/`K` keyboard navigation.
5. **Campaigns & Unified History:** Search previous campaigns, trace `Customer ID ↔ Campaign ID ↔ Message ID ↔ Gmail Thread ID ↔ Response ID`, create a Feedback Outreach or opt-in-gated Feature Newsletter draft, run **Dry Run** validation and **Test Campaign** simulation, and toggle Start/Pause/Resume.
6. **Templates, Typography & Media:** Edit master versioned templates, customize email/form font family, text size, spacing, and writing tone, and manage bounded media/attachments (≤2 MB MIME-validated).
7. **Public Native Feedback Form & Native Unsubscribe Page:** Launch either isolated public page from the sidebar or Templates view for any invited customer (or test invalid/expired tokens). Verify scanner-safe read-only GET on Unsubscribe, explicit POST confirmation immediately blocking approved/queued drafts, and live feedback submission updating Overview & Feedback Insights instantly.
8. **Feedback & Insights + Direct Replies:** Triage responses, tag categories, link to Product Backlog (counting distinct responses), log a manual Gmail Reply linked to a `gmailThreadId`, and export formula-sanitized CSV.
9. **Suppression & Opt-outs:** Search/filter suppressions by scope, inspect audit history, test documented-consent restoration gate, and export safe CSV.
10. **Settings (Team RBAC, Models, Sender Profiles, Token Rotation, Backup & Recovery):** Switch active demo persona (`Owner`, `Admin`, `Reviewer`, `Analyst`) to test permission gates, switch free-tier Gemini models, add/swap Sender Profiles, rotate internal n8n service tokens, create SHA-256 verified backups, export category CSV/JSON, and test verified Restore Preview (with pre-restore backup, opt-out preservation, and forced campaign pause).

## Commands

```bash
npm install
npm run dev      # Starts Vite dev server on port 3000
npm run lint     # Strict TypeScript type-check (tsc --noEmit)
npm run build    # Production bundle build
```
