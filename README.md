# PWA Feedback Hub

Internal customer outreach, human-reviewed 1-to-1 email drafting, native branded feedback collection, opt-out suppression, and product insights console for **Convert to App (PWA)** on the Wix App Market.

Built to operate on a **₹0 initial infrastructure budget** with production sending safely locked off until pilot approval.

- **Live App (Vercel):** `https://pwa-feedback-hub.vercel.app`
- **Backend API (Render Free):** `https://pwa-feedback-hub.onrender.com/api/health`
- **Standalone Documentation (`/docs`):** Deploy `/docs` as an isolated static project on Vercel or Cloudflare Pages (`Root Directory: docs`) so it never collides with personal GitHub Pages domains.
- **Engineering Logs & Specs:** [`PROJECT_SPEC.md`](./PROJECT_SPEC.md) · [`DECISIONS.md`](./DECISIONS.md) · [`LOG.md`](./LOG.md)

---

## Key Capabilities

- **Human-in-the-Loop Outreach:** Safe public website research (`websiteFetcher.ts` blocks private/loopback/metadata IPs), free-tier Gemini drafting (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`), Anti-Slop copy checks, in-dashboard mail/typography editing, and SHA-256 immutable draft approval hashes.
- **Standalone Public Customer Surfaces:** Native `/feedback/:token` form and scanner-safe `/unsubscribe/:token` opt-out confirmation page that run 24/7 independently of local Docker n8n.
- **Suppression & Opt-Out Governance:** Immediate opt-out enforcement across queued and future campaigns, hard-delete SQL protection, pre-send revalidation, and documented consent-only restoration.
- **Live Supabase Auth & Team RBAC:** Asymmetric JWKS token verification (`SUPABASE_JWKS_URL`), new publishable/secret API key support (`sb_publishable_*` / `sb_secret_*`), and 4-tier in-dashboard role management (`OWNER`, `ADMIN`, `REVIEWER`, `ANALYST`).
- **Backup, Recovery & Safe Dispatch:** Secret-free JSON/CSV backups with checksums, `DELIVERY_UNKNOWN` anti-duplicate holds, dry-run validation, and portable Docker n8n Community Edition workflows.

---

## Repository Structure

```text
.
├── frontend/                   # React + TypeScript + Tailwind SPA (11 admin views + 2 public pages)
├── backend/                    # Express API, Supabase JWKS auth, Gemini research, Sheets & n8n routes
│   ├── supabase/migrations/    # 0001_initial_schema.sql + 0002_rls_and_integrity_hardening.sql
│   └── Dockerfile              # Portable Node 22 standalone backend image
├── shared/                     # Shared TypeScript types, greeting resolver, Anti-Slop & metrics engine
├── workflows/                  # Local Docker n8n CE compose file, portable JSON workflows & setup guide
├── docs/                       # Standalone static HTML docs + docs/vercel.json for isolated deployment
├── server.ts                   # Full-stack local dev server (Express API + Vite middleware on port 3000)
├── vercel.json                 # Main app Vercel SPA rewrite & security headers config (repo root)
└── render.yaml                 # Render Free Node web service blueprint (repo root)
```

---

## Local Development

```bash
npm install
npm run dev          # Full-stack dev server (frontend + /api/* on http://localhost:3000)
npm run dev:backend  # Standalone Express API (port 4000)
npm run dev:frontend # Standalone Vite frontend (port 3000)
npm run lint         # Strict TypeScript check (tsc --noEmit)
npm run build        # Production frontend bundle -> dist/
npm run test:qa      # Automated QA & security acceptance suite
```

Configure `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_API_BASE_URL` (plus backend secrets in `.env`) to run against your live Supabase workspace.

---

## Deployment Configuration (₹0 Free Tier)

Because `package.json`, `index.html`, and `/shared` live at the repository root, keep **Root Directory = `.`** for the main app on Vercel and Render, and deploy `/docs` as its own **separate project** (`Root Directory = docs`).

### 1. Database & Auth (Supabase Free)
1. Open **Supabase → SQL Editor** and run [`backend/supabase/migrations/0001_initial_schema.sql`](./backend/supabase/migrations/0001_initial_schema.sql) followed by [`backend/supabase/migrations/0002_rls_and_integrity_hardening.sql`](./backend/supabase/migrations/0002_rls_and_integrity_hardening.sql).
2. Open **Supabase → Authentication → URL Configuration**, set **Site URL** to your deployed frontend URL, and add it to **Redirect URLs**.
3. Create accounts in **Authentication → Users** for authorized org emails (`pratyooshbhatia@gmail.com` as `OWNER`, `aleaditya2008@gmail.com` as `ADMIN`), then manage additional teammates inside **Settings → Team & RBAC**.

### 2. Main App Frontend (Vercel or Cloudflare Pages)

| Setting | Value |
| :--- | :--- |
| Root Directory | `.` *(repository root)* |
| Framework Preset | `Vite` |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Environment Variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_API_BASE_URL` |

> Never expose `SUPABASE_SECRET_KEY`, `SUPABASE_DATABASE_URL`, or `GEMINI_API_KEY` in frontend hosting variables.

### 3. Backend API (Render Free)

| Setting | Value |
| :--- | :--- |
| Root Directory | `.` *(repository root)* |
| Runtime | `Node` *(or import `render.yaml`)* |
| Build Command | `npm install` |
| Start Command | `npx tsx backend/src/server.ts` |
| Health Check Path | `/api/health` |

Required server-side environment variables (no trailing `/` on URLs):
- `NODE_ENV=production`, `PRODUCTION_SENDING_ENABLED=false`, `TEST_MODE_DEFAULT=false`, `BLOCK_PAID_MODEL_FALLBACK=true`
- `CORS_ALLOWED_ORIGINS=<your-frontend-url>`, `PUBLIC_APP_URL=<your-frontend-url>`
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`, `SUPABASE_DATABASE_URL`
- `GEMINI_API_KEY`, `ADMIN_ALLOWLIST_EMAILS=pratyooshbhatia@gmail.com,aleaditya2008@gmail.com`

### 4. Standalone Documentation Deployment (`/docs`)
To keep documentation completely isolated from any existing GitHub Pages custom domain (e.g., `pratyoosh.site`), deploy `/docs` as its own separate static project using [`docs/vercel.json`](./docs/vercel.json):

| Setting | Value |
| :--- | :--- |
| Provider | Vercel *(New Project)* or Cloudflare Pages *(New Project)* |
| Git Repository | Same repo (`pratyooshbhatia/PWA-feedback-hub`) |
| Root Directory | `docs` |
| Framework Preset | `Other` *(Static HTML — no build step)* |
| Build Command | *(leave empty / override off)* |
| Output Directory | `.` *(default)* |

> **Tip:** Disable **GitHub → Settings → Pages → Source: None** on this repository so GitHub stops trying to mount `/docs` under your personal GitHub Pages domain (`pratyoosh.site/PWA-feedback-hub/`).

### 5. Local Automation (Docker n8n Community Edition)
Follow [`workflows/README_N8N_DOCKER_SETUP.md`](./workflows/README_N8N_DOCKER_SETUP.md) to run local Gmail dispatch and scheduled backups.

---

## Safety Defaults

- `PRODUCTION_SENDING_ENABLED=false` remains locked off until explicit pilot sign-off.
- All secrets stay server-side and are excluded from browser bundles, CSV exports, and backups.
- Suppressed recipients are revalidated immediately before every send attempt and cannot be auto-resubscribed.
