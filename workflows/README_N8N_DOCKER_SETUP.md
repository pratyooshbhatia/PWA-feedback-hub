# Phase 6 & 8 Runbook — Local Docker n8n Community Edition, Send-Only Gmail & Controlled Pilot

This guide runs **100% free (₹0)** using **n8n Community Edition** in local Docker, while keeping your public Feedback Form (`/feedback/:token`) and Unsubscribe Page (`/unsubscribe/:token`) independent of your computer.

---

## Step 1 — Apply Supabase Migration (Phase 2)

1. Open your Supabase Free project → **SQL Editor**.
2. Paste and run `/backend/supabase/migrations/0001_initial_schema.sql`.
3. Insert your Owner account into `public.workspace_members`:
   ```sql
   insert into public.workspace_members (id, name, email, role, active)
   values ('mem_owner', 'Your Name', 'your-email@example.com', 'OWNER', true)
   on conflict (email) do nothing;
   ```
4. Add these 5 Supabase environment variables in Render / AI Studio Secrets:
   - `VITE_SUPABASE_URL` *(Frontend + Backend)*
   - `VITE_SUPABASE_PUBLISHABLE_KEY` *(Frontend + Backend — opaque `sb_publishable_...`)*
   - `SUPABASE_SECRET_KEY` *(Backend ONLY — opaque `sb_secret_...`)*
   - `SUPABASE_JWKS_URL` *(Backend — `https://<project>.supabase.co/auth/v1/.well-known/jwks.json`)*
   - `SUPABASE_DATABASE_URL` *(Backend ONLY — Postgres URI)*

---

## Step 2 — Start Free Local Docker n8n Community Edition (Phase 6)

1. Install Docker Desktop (or Docker Engine + Compose).
2. Start n8n from the `/workflows` folder:
   ```bash
   cd workflows
   FEEDBACK_HUB_BACKEND_URL=https://your-render-backend.onrender.com docker compose up -d
   ```
3. Open `http://localhost:5678` and create your local n8n owner account.

---

## Step 3 — Configure Scoped Credentials Inside n8n

1. **Backend Header Auth Credentials** (create one per scope using tokens rotated in **Settings → Service Tokens & Secrets**):
   - Credential Name: `Feedback Hub n8n_sync` → Header `Authorization`: `Bearer n8n_...`
   - Credential Name: `Feedback Hub n8n_send_worker` → Header `Authorization`: `Bearer n8n_...`
   - Credential Name: `Feedback Hub n8n_backup` → Header `Authorization`: `Bearer n8n_...`
2. **Gmail Send-Only OAuth2 Credential** (Minimum Privilege for v1):
   - In Google Cloud Console, enable Gmail API and configure OAuth consent screen (External / Testing with your Gmail as test user — free).
   - Request ONLY the send-only scope: `https://www.googleapis.com/auth/gmail.send`.
   - Never grant `gmail.readonly` or full mailbox read scopes during v1.

---

## Step 4 — Import Portable Workflows & Run Single Admin Test Email

1. Import `01_sanitized_sheet_sync.json`, `02_approved_gmail_send_worker.json`, and `03_scheduled_backup.json` into n8n (**Keep `04_v2_optional_gmail_thread_reply_sync.json` inactive**).
2. Keep `PRODUCTION_SENDING_ENABLED=false` and `TEST_MODE_DEFAULT=true` on the backend.
3. Set your `admin_test_email` in **Settings → Sending Identity & Limits**.
4. Approve 1 fictional test draft in a `test_mode = true` campaign, trigger `02_approved_gmail_send_worker` manually once, and verify:
   - Email arrives at your `admin_test_email` with `[TEST MODE]` prefix.
   - Public `/feedback/:token` link loads cleanly and records a response in Supabase.
   - Public `/unsubscribe/:token` GET does NOT opt out, and explicit POST confirmation immediately blocks queued drafts.

---

## Step 5 — Phase 8 Controlled Pilot Checklist (10–20 Eligible Customers)

Before sending any real customer email:
- [ ] Run `npm run test:qa` and confirm all automated security & integrity assertions pass.
- [ ] Verify backup download + restore preview in a separate staging Supabase project.
- [ ] Confirm `global_daily_send_cap` is set to **10–20/day**.
- [ ] Manually review and approve every single draft in the pilot campaign (0 Anti-Slop errors).
- [ ] Flip `PRODUCTION_SENDING_ENABLED=true` in Render environment and set `workspace_settings.production_sending_enabled = true` only when you give explicit go-live sign-off.
- [ ] Monitor `Sent / Errors` for any `DELIVERY_UNKNOWN` holds (never auto-retry without checking Gmail Sent first).

---

## Migrating Later (Portability)

Because all workflows use standard n8n Community Edition nodes and `$env.FEEDBACK_HUB_BACKEND_URL`, you can export/import the exact same JSON files to a self-hosted VPS or n8n Cloud without rewriting any business logic.
