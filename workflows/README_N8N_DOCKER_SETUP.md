# Local Docker n8n Community Edition & Transport-Agnostic Send Worker Runbook

This guide runs **100% free (₹0)** using **n8n Community Edition** in local Docker, while keeping your public Feedback Form (`/feedback/:token`) and Unsubscribe Page (`/unsubscribe/:token`) hosted independently on Vercel + Render + Supabase.

---

## Google Workspace API / MCP Policy Compliance (Feb 1, 2027 Ready)

Google’s Workspace AI Agent policy requires **AI agents** to access Gmail, Drive, and Calendar through Google’s official **Workspace MCP servers** or **Workspace CLI** (and caps AI-derived Workspace memory/profiles at 30 days with zero model training). **Deterministic non-agent applications** are not blocked.

**PWA Feedback Hub is already compliant and future-proof by design:**
1. **Strict AI-to-Gmail Isolation:** Gemini only reads public customer websites for research and opening drafts saved in Supabase. Gemini **never** calls Gmail, Drive, Calendar, or Google Sheets APIs, never reads inbox messages, and never trains on Workspace data.
2. **Mandatory Human-in-the-Loop (HITL) Approval + SHA-256 Lock:** Every single outgoing email requires explicit human approval and is verified against an immutable SHA-256 hash before dispatch.
3. **Transport-Agnostic Send Worker Contract:** Both `POST /api/v1/n8n/send-worker/lease` and `POST /api/v1/n8n/send-worker/report` work with **any** sending transport without changing backend or frontend code:
   - **Option A — Gmail SMTP + App Password (`02b_approved_smtp_send_worker.json` — Recommended):** Zero Google Cloud OAuth setup, zero 7-day OAuth token expiration, completely unaffected by Gmail REST API or Workspace MCP changes, and works with Gmail or any custom business domain mailbox.
   - **Option B — Deterministic Gmail Send-Only OAuth2 (`02_approved_gmail_send_worker.json`):** Uses only `https://www.googleapis.com/auth/gmail.send` (never reads your mailbox) inside a fixed deterministic workflow.
   - **Option C — Google Workspace MCP Server / Workspace CLI:** If you ever decide to route sends through Google’s official Gmail MCP Server later, simply swap the middle send node in n8n and pass `transport: "google_workspace_mcp"` to `/api/v1/n8n/send-worker/report`.

---

## Step 1 — Start Free Local Docker n8n Community Edition

1. Install Docker Desktop (or Docker Engine + Compose).
2. Start n8n from the `/workflows` folder:
   ```bash
   cd workflows
   FEEDBACK_HUB_BACKEND_URL=https://pwa-feedback-hub.onrender.com docker compose up -d
   ```
3. Open `http://localhost:5678` and create your local n8n owner account.

---

## Step 2 — Configure Scoped Credentials Inside n8n

1. **Backend Header Auth Credentials** (generate one per scope in **Settings → Service Tokens & Secrets**):
   - Credential Name: `Feedback Hub n8n_send_worker` → Header `Authorization`: `Bearer n8n_...`
   - Credential Name: `Feedback Hub n8n_sync` → Header `Authorization`: `Bearer n8n_...`
   - Credential Name: `Feedback Hub n8n_backup` → Header `Authorization`: `Bearer n8n_...`
2. **Choose Your Email Sending Credential:**
   - **Option A (Recommended — Zero OAuth / Policy-Proof):** Create a standard **SMTP** credential in n8n:
     - Host: `smtp.gmail.com` · Port: `465` · SSL/TLS: **Enabled**
     - User: your Gmail address · Password: a 16-character **Google App Password** (from Google Account → Security → 2-Step Verification → App passwords)
   - **Option B (Gmail Send-Only OAuth2):** In Google Cloud Console, enable Gmail API and grant **only** `https://www.googleapis.com/auth/gmail.send` (never grant `gmail.readonly` or full mailbox read scopes).

---

## Step 3 — Import Portable Workflows

1. Import:
   - `01_sanitized_sheet_sync.json`
   - **Either** `02b_approved_smtp_send_worker.json` *(recommended zero-OAuth SMTP)* **or** `02_approved_gmail_send_worker.json` *(Gmail Send-Only OAuth2)*
   - `03_scheduled_backup.json`
2. **Keep `04_v2_optional_gmail_thread_reply_sync.json` inactive.** Your primary customer feedback channel is the native `/feedback/:token` web page (zero Gmail inbox access required). If you ever enable thread-scoped reply sync in the future, do not pipe Gmail content into AI agent memory or retain derived AI profiles past 30 days.

---

## Step 4 — Production Pre-Flight Checklist

Before turning on scheduled sending:
- [ ] Run `npm run test:qa` and confirm all automated security & integrity assertions pass.
- [ ] Confirm `global_daily_send_cap` is set to **10–20/day** in **Settings → Sending Identity & Limits**.
- [ ] Review and approve every draft in **Review Queue** (0 Anti-Slop errors).
- [ ] Confirm `PRODUCTION_SENDING_ENABLED=true` and `TEST_MODE_DEFAULT=false` on Render when ready for live sending.
- [ ] Monitor **Sent / Errors** for any `DELIVERY_UNKNOWN` holds (never auto-retry without checking your Sent folder first).

---

## Portability

Because all workflows use standard n8n Community Edition nodes and `$env.FEEDBACK_HUB_BACKEND_URL`, you can move them to another workstation, a self-hosted VPS, or n8n Cloud without rewriting any application code.
