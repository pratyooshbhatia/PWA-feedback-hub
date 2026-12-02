# PWA Feedback Hub

Internal customer outreach, human-reviewed 1-to-1 email drafting, native branded feedback collection, opt-out suppression, and product insights console for **Convert to App (PWA)** on the Wix App Market.

Built to operate on a **₹0 initial infrastructure budget** with production sending safely locked off until pilot approval.

- **Documentation (GitHub Pages):** `https://pratyooshbhatia.github.io/PWA-feedback-hub/` *(source in [`/docs`](./docs))*
- **Backend API (Render Free):** `https://pwa-feedback-hub.onrender.com/api/health`
- **Engineering Logs & Specs:** [`PROJECT_SPEC.md`](./PROJECT_SPEC.md) · [`DECISIONS.md`](./DECISIONS.md) · [`LOG.md`](./LOG.md)

---

## Key Capabilities

- **Human-in-the-Loop Outreach:** Safe public website research (`websiteFetcher.ts` blocks private/loopback/metadata IPs), free-tier Gemini drafting (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`), Anti-Slop copy checks, in-dashboard mail/typography editing, and SHA-256 immutable draft approval hashes.
- **Standalone Public Customer Surfaces:** Native `/feedback/:token` form and scanner-safe `/unsubscribe/:token` opt-out confirmation page that run 24/7 independently of local Docker n8n.
- **Suppression & Opt-Out Governance:** Immediate opt-out enforcement across queued and future campaigns, hard-delete SQL protection, pre-send revalidation, and documented consent-only restoration.
- **Live Supabase Auth & Team RBAC:** Asymmetric JWKS token verification (`SUPABASE_JWKS_URL`), new publishable/secret API key support (`sb_publishable_*` / `sb_secret_*`), and 4-tier in-dashboard role management (`OWNER`, `ADMIN`, `REVIEWER`, `VIEWER`).
- **Backup, Recovery & Safe Dispatch:** Secret-free JSON/CSV backups with checksums, `DELIVERY_UNKNOWN` anti-duplicate holds, dry-run validation, and portable Docker n8n Community Edition workflows.

---

## Repository Structure

```text
.
├── frontend/                   # React + TypeScript + Tailwind SPA (11 admin views + 2 public pages)
├── backend/                    # Express API, Supabase JWKS auth, Gemini research, Sheets & n8n routes
│   ├── supabase/migrations/    # 0001_initial_schema.sql (schema, RLS, triggers, initial org seed)
│   └── Dockerfile              # Portable Node 22 standalone backend image
├── shared/                     # Shared TypeScript types, greeting resolver, Anti-Slop & metrics engine
├── workflows/                  # Local Docker n8n CE compose file, portable JSON workflows & setup guide
├── docs/                       # Static HTML documentation, illustrations, live HTML snapshots & runbook
├── server.ts                   # Full-stack local dev server (Express API + Vite middleware on port 3000)
├── vercel.json                 # Vercel SPA rewrite & security headers config (deploy from repo root)
└── render.yaml                 # Render Free Node web service blueprint (deploy from repo root)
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
npm run test:qa      # Automated Phase 2–8 QA & security acceptance suite
```

Without Supabase keys configured, the app runs locally in **Demo Mode** with fictional sample data and a one-click reset. As soon as `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are provided, it boots directly into **Live Supabase Mode**.

---

## Deployment Configuration (₹0 Free Tier)

Because `package.json`, `index.html`, and `/shared` live at the repository root, keep **Root Directory = `.`** on both Vercel and Render.

### 1. Database & Auth (Supabase Free)
1. Open **Supabase → SQL Editor**, paste [`backend/supabase/migrations/0001_initial_schema.sql`](./backend/supabase/migrations/0001_initial_schema.sql), and click **Run** (`Success. No rows returned` is expected).
2. Open **Supabase → Authentication → URL Configuration**, set **Site URL** to your deployed frontend URL, and add it to **Redirect URLs**.
3. Sign up or create accounts in **Authentication → Users** for authorized org emails (`pratyooshbhatia@gmail.com` as `OWNER`, `aleaditya2008@gmail.com` as `ADMIN`), then manage additional teammates inside **Settings → Team & RBAC**.

### 2. Frontend (Vercel or Cloudflare Pages)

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
- `NODE_ENV=production`, `PRODUCTION_SENDING_ENABLED=false`, `TEST_MODE_DEFAULT=true`, `BLOCK_PAID_MODEL_FALLBACK=true`
- `CORS_ALLOWED_ORIGINS=<your-frontend-url>`, `PUBLIC_APP_URL=<your-frontend-url>`
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `SUPABASE_JWKS_URL`, `SUPABASE_DATABASE_URL`
- `GEMINI_API_KEY`, `ADMIN_ALLOWLIST_EMAILS=pratyooshbhatia@gmail.com,aleaditya2008@gmail.com`

### 4. Documentation (GitHub Pages)
GitHub Pages serves the static HTML documentation directly from `/docs`:
1. Ensure the repository is **Public** (GitHub Free requires public repos for Pages) or on a plan that supports Private Pages.
2. Go to **GitHub → Settings → Pages**:
   - **Option A (Recommended):** Set **Source** to **GitHub Actions** (uses [`.github/workflows/deploy-docs.yml`](./.github/workflows/deploy-docs.yml) automatically on every push to `main`).
   - **Option B (Branch folder):** Set **Source** to **Deploy from a branch** → Branch **`main`** → Folder **`/docs`** → **Save**.
3. Open `https://pratyooshbhatia.github.io/PWA-feedback-hub/` (do **not** append `/docs/` to the URL).

### 5. Local Automation (Docker n8n Community Edition)
Follow [`workflows/README_N8N_DOCKER_SETUP.md`](./workflows/README_N8N_DOCKER_SETUP.md) when you are ready to run local Gmail dispatch and scheduled backups.

---

## Safety Defaults

- `PRODUCTION_SENDING_ENABLED=false` and `TEST_MODE_DEFAULT=true` remain locked off by default.
- All secrets stay server-side and are excluded from browser bundles, CSV exports, and backups.
- Suppressed recipients are revalidated immediately before every send attempt and cannot be auto-resubscribed.
