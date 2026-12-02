-- ============================================================================
-- PWA Feedback Hub — Initial Production Schema & Row Level Security (Phase 2+)
-- Target: Supabase Free (PostgreSQL 15+)
-- Strictly zero third-party provider secrets stored in database tables.
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Workspace Team & 4-Tier RBAC
-- ----------------------------------------------------------------------------
create table if not exists public.workspace_members (
  id text primary key,
  auth_user_id uuid unique,
  name text not null,
  email text not null unique,
  role text not null check (role in ('OWNER', 'ADMIN', 'REVIEWER', 'ANALYST')),
  permission_overrides jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workspace_settings (
  id integer primary key default 1 check (id = 1),
  customer_facing_brand text not null default 'Convert to App (PWA)',
  active_gemini_model text not null default 'gemini-4-hydrogen',
  daily_gemini_token_budget integer not null default 250000 check (daily_gemini_token_budget >= 10000),
  block_paid_model_fallback boolean not null default true,
  manual_fallback_enabled boolean not null default true,
  admin_test_email text not null default '',
  global_daily_send_cap integer not null default 15 check (global_daily_send_cap between 1 and 200),
  production_sending_enabled boolean not null default false,
  v2_gmail_reply_sync_enabled boolean not null default false,
  backup_retention_days integer not null default 30 check (backup_retention_days between 7 and 365),
  next_scheduled_backup_at timestamptz,
  last_scheduled_backup_missed boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into public.workspace_settings (id, admin_test_email)
values (1, 'pratyooshbhatia@gmail.com')
on conflict (id) do nothing;

insert into public.workspace_members (id, name, email, role, active)
values
  ('MEM-01', 'Pratyoosh Bhatia', 'pratyooshbhatia@gmail.com', 'OWNER', true),
  ('MEM-02', 'Aditya', 'aleaditya2008@gmail.com', 'ADMIN', true)
on conflict (email) do nothing;

create table if not exists public.sender_profiles (
  id text primary key,
  label text not null,
  display_name text not null,
  from_email text not null,
  reply_to_email text not null,
  signature text not null,
  provider_type text not null check (provider_type in ('personal_gmail', 'business_mailbox')),
  n8n_credential_name text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_sender_profiles_single_default
  on public.sender_profiles (is_default) where is_default = true;

-- Internal n8n <-> Backend scoped service tokens (SHA-256 hash only; zero plaintext stored)
create table if not exists public.service_tokens (
  id text primary key,
  label text not null,
  scope text not null check (scope in ('n8n_sync', 'n8n_send_worker', 'n8n_backup', 'n8n_v2_reply_sync')),
  token_prefix text not null,
  token_hash_sha256 text not null unique,
  status text not null check (status in ('active', 'grace_period', 'revoked')),
  grace_expires_at timestamptz,
  last_used_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

-- ----------------------------------------------------------------------------
-- 2. Customers (Strictly 14 Allowlisted Sanitized Columns — Zero Wix Tokens)
-- ----------------------------------------------------------------------------
create table if not exists public.customers (
  id text primary key,
  source_customer_id text not null unique,
  website_url text,
  email text,
  normalized_email text,
  invalid_email_reason text,
  owner_name text,
  website_title text,
  subscription_plan text,
  plan_code text,
  pwa_live_raw text,
  app_installed_raw text,
  app_removed_raw text,
  installation_status text not null default 'UNKNOWN' check (installation_status in ('LIVE', 'INSTALLED', 'REMOVED', 'UNKNOWN')),
  removal_status text not null default 'UNKNOWN' check (removal_status in ('ACTIVE', 'REMOVED', 'UNKNOWN')),
  installs_count integer,
  opens_count integer,
  created_date_raw text,
  expires_on_raw text,
  duplicate_email_group text,
  source_deleted boolean not null default false,
  permission_state text not null default 'UNKNOWN' check (permission_state in ('VERIFIED_ALLOWED', 'UNKNOWN', 'DENIED')),
  newsletter_opt_in boolean not null default false,
  authorization_basis text,
  authorization_verified_by text,
  authorization_verified_at timestamptz,
  last_synced_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_normalized_email on public.customers (normalized_email);
create index if not exists idx_customers_status on public.customers (installation_status, permission_state);

-- ----------------------------------------------------------------------------
-- 3. Website Research Results
-- ----------------------------------------------------------------------------
create table if not exists public.customer_research (
  id text primary key,
  customer_id text not null references public.customers(id) on delete cascade,
  fetched_url text,
  final_url text,
  http_status integer,
  research_status text not null check (research_status in ('PENDING', 'RESEARCHED', 'FAILED', 'MANUAL_OVERRIDE')),
  failure_reason text,
  business_name text,
  business_type text,
  observations jsonb not null default '[]'::jsonb,
  confidence text not null default 'LOW' check (confidence in ('HIGH', 'MEDIUM', 'LOW')),
  model_used text,
  used_fallback boolean not null default false,
  human_edited boolean not null default false,
  fetched_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (customer_id)
);

-- ----------------------------------------------------------------------------
-- 4. Templates, Typography/Tone, Form Versions & Bounded Media Assets
-- ----------------------------------------------------------------------------
create table if not exists public.templates (
  id text primary key,
  name text not null,
  campaign_type text not null check (campaign_type in ('FEEDBACK_OUTREACH', 'PRODUCT_UPDATE_NEWSLETTER')),
  version integer not null default 1,
  subject_template text not null,
  fixed_body text not null,
  include_opt_out_url boolean not null default true,
  typography jsonb not null default '{}'::jsonb,
  attachment_ids jsonb not null default '[]'::jsonb,
  updated_by text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.form_versions (
  id text primary key,
  version integer not null,
  title text not null,
  intro_copy text not null,
  privacy_notice_text text not null,
  privacy_policy_url text not null,
  improvement_options jsonb not null default '[]'::jsonb,
  typography jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.media_assets (
  id text primary key,
  name text not null,
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 2097152),
  storage_bucket text not null default 'workspace-media',
  storage_path text not null,
  checksum_sha256 text not null,
  uploaded_by text not null,
  uploaded_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 5. Campaigns, Invitations (Hashed Opaque Tokens), Drafts & Immutable Approvals
-- ----------------------------------------------------------------------------
create table if not exists public.campaigns (
  id text primary key,
  name text not null,
  campaign_type text not null check (campaign_type in ('FEEDBACK_OUTREACH', 'PRODUCT_UPDATE_NEWSLETTER')),
  status text not null check (status in ('DRAFT', 'DRY_RUN_READY', 'ACTIVE', 'PAUSED', 'COMPLETED')),
  template_version_id text not null references public.templates(id),
  form_version_id text not null references public.form_versions(id),
  sender_profile_id text not null references public.sender_profiles(id),
  daily_send_cap integer not null default 15 check (daily_send_cap between 1 and 200),
  test_mode boolean not null default true,
  dry_run_passed_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.campaign_invitations (
  id text primary key,
  campaign_id text not null references public.campaigns(id) on delete cascade,
  customer_id text not null references public.customers(id) on delete cascade,
  -- Store ONLY SHA-256 hashes of opaque tokens; raw tokens exist only in rendered email links
  feedback_token_hash text not null unique,
  unsubscribe_token_hash text not null unique,
  feedback_submitted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_id, customer_id)
);

create table if not exists public.email_drafts (
  id text primary key,
  invitation_id text not null references public.campaign_invitations(id) on delete cascade,
  campaign_id text not null references public.campaigns(id) on delete cascade,
  customer_id text not null references public.customers(id) on delete cascade,
  version integer not null default 1,
  status text not null check (status in ('READY_FOR_REVIEW', 'APPROVED', 'DISAPPROVED', 'SKIPPED', 'INVALIDATED', 'QUEUED', 'SENDING', 'SENT', 'BLOCKED_SUPPRESSED')),
  to_email text not null,
  subject text not null,
  greeting text not null,
  greeting_source text not null,
  greeting_warning text,
  personalized_intro text not null,
  rendered_body text not null,
  evidence_refs jsonb not null default '[]'::jsonb,
  content_hash_sha256 text not null,
  anti_slop_report jsonb not null default '{}'::jsonb,
  approved_version integer,
  approved_content_hash text,
  approved_by text,
  approved_at timestamptz,
  disapproved_reason text,
  updated_at timestamptz not null default now(),
  unique (invitation_id)
);

-- Database-level safety trigger: any content change on an APPROVED draft automatically invalidates approval
create or replace function public.invalidate_approval_on_draft_edit()
returns trigger
language plpgsql
as $$
begin
  if old.status in ('APPROVED', 'QUEUED') and (
    new.to_email is distinct from old.to_email or
    new.subject is distinct from old.subject or
    new.greeting is distinct from old.greeting or
    new.personalized_intro is distinct from old.personalized_intro or
    new.rendered_body is distinct from old.rendered_body or
    new.content_hash_sha256 is distinct from old.content_hash_sha256
  ) then
    new.version := old.version + 1;
    new.status := 'INVALIDATED';
    new.approved_version := null;
    new.approved_content_hash := null;
    new.approved_by := null;
    new.approved_at := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_invalidate_approval_on_draft_edit on public.email_drafts;
create trigger trg_invalidate_approval_on_draft_edit
  before update on public.email_drafts
  for each row execute function public.invalidate_approval_on_draft_edit();

-- ----------------------------------------------------------------------------
-- 6. Send Attempts (Atomic Lease Locks, Idempotency & Duplicate Send Prevention)
-- ----------------------------------------------------------------------------
create table if not exists public.send_attempts (
  id text primary key,
  invitation_id text not null references public.campaign_invitations(id) on delete cascade,
  campaign_id text not null references public.campaigns(id) on delete cascade,
  customer_id text not null references public.customers(id) on delete cascade,
  draft_id text not null references public.email_drafts(id) on delete cascade,
  approved_draft_version integer not null,
  approved_content_hash text not null,
  idempotency_key text not null unique,
  is_test_send boolean not null default true,
  recipient_email text not null,
  sender_from_email text not null,
  status text not null check (status in ('QUEUED', 'LEASED', 'SENT', 'FAILED_SAFE', 'DELIVERY_UNKNOWN', 'BLOCKED_SUPPRESSED')),
  lease_owner text,
  lease_expires_at timestamptz,
  gmail_message_id text,
  gmail_thread_id text,
  error_message text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Hard guarantee: at most ONE live SENT email per (campaign_id, customer_id)
create unique index if not exists idx_send_attempts_unique_live_sent
  on public.send_attempts (campaign_id, customer_id)
  where status = 'SENT' and is_test_send = false;

-- ----------------------------------------------------------------------------
-- 7. Native Customer Opt-Out & Suppression List (Protected Across Imports/Restores)
-- ----------------------------------------------------------------------------
create table if not exists public.suppressions (
  id text primary key,
  normalized_email text not null unique,
  customer_id text references public.customers(id) on delete set null,
  campaign_id text references public.campaigns(id) on delete set null,
  scope text not null check (scope in ('feedback', 'newsletter', 'all')),
  source text not null check (source in ('public_unsubscribe_page', 'manual_admin', 'email_reply_opt_out', 'bounce')),
  active boolean not null default true,
  reason text,
  consent_restore_note text,
  audit_history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_suppressions_active_email on public.suppressions (normalized_email) where active = true;

-- Prevent accidental deletion of suppression records; restoration must deactivate with documented consent
create or replace function public.block_suppression_delete()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Suppression records cannot be deleted; deactivate with documented customer consent instead.';
end;
$$;

drop trigger if exists trg_block_suppression_delete on public.suppressions;
create trigger trg_block_suppression_delete
  before delete on public.suppressions
  for each row execute function public.block_suppression_delete();

-- ----------------------------------------------------------------------------
-- 8. Feedback Responses (Native Form + Manual Gmail Reply + v2 Thread Sync) & Backlog
-- ----------------------------------------------------------------------------
create table if not exists public.feedback_responses (
  id text primary key,
  invitation_id text references public.campaign_invitations(id) on delete set null,
  campaign_id text references public.campaigns(id) on delete set null,
  customer_id text references public.customers(id) on delete set null,
  gmail_thread_id text,
  gmail_message_id text unique,
  dedupe_key text unique,
  source text not null check (source in ('native_form', 'gmail_reply_manual', 'gmail_reply_sync_v2')),
  satisfaction_rating integer check (satisfaction_rating between 1 and 5),
  whats_working text not null default '',
  difficulties text not null default '',
  feature_requests text not null default '',
  improvement_areas jsonb not null default '[]'::jsonb,
  follow_up_consent boolean not null default false,
  triage_status text not null default 'NEW' check (triage_status in ('NEW', 'REVIEWED', 'NEEDS_FOLLOW_UP', 'RESOLVED', 'IGNORED')),
  internal_notes text not null default '',
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.backlog_items (
  id text primary key,
  title text not null,
  category text not null,
  priority text not null check (priority in ('HIGH', 'MEDIUM', 'LOW')),
  status text not null check (status in ('OPEN', 'IN_PROGRESS', 'SHIPPED')),
  linked_response_ids jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 9. Backups Metadata & Append-Only Audit Log
-- ----------------------------------------------------------------------------
create table if not exists public.backup_snapshots (
  id text primary key,
  trigger_type text not null check (trigger_type in ('manual', 'scheduled_n8n', 'pre_restore_safety')),
  created_by text not null,
  size_bytes integer not null,
  checksum_sha256 text not null,
  encrypted_policy boolean not null default true,
  record_counts jsonb not null default '{}'::jsonb,
  storage_path text,
  created_at timestamptz not null default now()
);

create table if not exists public.audit_events (
  id text primary key,
  actor_email text not null,
  actor_role text not null,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  details text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_events_created_at on public.audit_events (created_at desc);

-- ----------------------------------------------------------------------------
-- 10. Row Level Security (RLS) — Fail-Closed for Anon/Public, Strict RBAC for Admins
-- ----------------------------------------------------------------------------
create or replace function public.current_workspace_role()
returns text
language sql
stable
security definer
as $$
  select wm.role
  from public.workspace_members wm
  where wm.active = true
    and lower(wm.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
$$;

alter table public.workspace_members enable row level security;
alter table public.workspace_settings enable row level security;
alter table public.sender_profiles enable row level security;
alter table public.service_tokens enable row level security;
alter table public.customers enable row level security;
alter table public.customer_research enable row level security;
alter table public.templates enable row level security;
alter table public.form_versions enable row level security;
alter table public.media_assets enable row level security;
alter table public.campaigns enable row level security;
alter table public.campaign_invitations enable row level security;
alter table public.email_drafts enable row level security;
alter table public.send_attempts enable row level security;
alter table public.suppressions enable row level security;
alter table public.feedback_responses enable row level security;
alter table public.backlog_items enable row level security;
alter table public.backup_snapshots enable row level security;
alter table public.audit_events enable row level security;

-- Authenticated active workspace members can read workspace metadata (PII-bearing tables restricted away from ANALYST)
create policy "workspace_members_read_active" on public.workspace_members
  for select to authenticated using (public.current_workspace_role() is not null);

create policy "workspace_members_owner_admin_write" on public.workspace_members
  for all to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN'))
  with check (public.current_workspace_role() in ('OWNER', 'ADMIN'));

create policy "workspace_settings_read" on public.workspace_settings
  for select to authenticated using (public.current_workspace_role() is not null);

create policy "workspace_settings_write" on public.workspace_settings
  for update to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN'));

create policy "customers_pii_roles_read" on public.customers
  for select to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

create policy "customers_admin_write" on public.customers
  for all to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN'))
  with check (public.current_workspace_role() in ('OWNER', 'ADMIN'));

create policy "drafts_reviewer_read_write" on public.email_drafts
  for all to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'))
  with check (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

create policy "campaigns_read" on public.campaigns
  for select to authenticated using (public.current_workspace_role() is not null);

create policy "campaigns_admin_write" on public.campaigns
  for all to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN'))
  with check (public.current_workspace_role() in ('OWNER', 'ADMIN'));

create policy "suppressions_read" on public.suppressions
  for select to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

create policy "suppressions_write" on public.suppressions
  for all to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'))
  with check (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

create policy "feedback_responses_read" on public.feedback_responses
  for select to authenticated using (public.current_workspace_role() is not null);

create policy "feedback_responses_write" on public.feedback_responses
  for all to authenticated using (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'))
  with check (public.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

create policy "audit_events_read" on public.audit_events
  for select to authenticated using (public.current_workspace_role() is not null);

create policy "backups_owner_only" on public.backup_snapshots
  for all to authenticated using (public.current_workspace_role() = 'OWNER')
  with check (public.current_workspace_role() = 'OWNER');

-- Note: Public Feedback Form & Unsubscribe routes run exclusively through the Express backend
-- using SUPABASE_SECRET_KEY after validating SHA-256 hashed opaque tokens, so anon/public
-- Supabase clients have ZERO direct table access.

-- Ensure Supabase PostgREST reloads its schema cache immediately after migration
notify pgrst, 'reload schema';
