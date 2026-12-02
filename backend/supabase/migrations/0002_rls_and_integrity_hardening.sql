-- ============================================================================
-- PWA Feedback Hub — Migration 0002: RLS & Database Integrity Hardening
-- Fully idempotent & safely rerunnable in Supabase SQL Editor.
-- Addresses:
--   1. Private-schema SECURITY DEFINER role lookup (search_path = '', auth_user_id first)
--   2. Case-insensitive unique emails on workspace_members
--   3. Owner-only privilege escalation guards (Admins cannot promote to or edit OWNER)
--   4. Suppression downgrade/deactivation guard (consent note required, Reviewers cannot weaken)
--   5. Draft approval integrity & single in-flight live send attempt partial unique index
--   6. Restricted workspace_members direct read policy & PostgREST schema reload
-- ============================================================================

-- 1. Non-exposed schema for privileged RLS helper functions (never exposed by PostgREST)
create schema if not exists app_private;
revoke all on schema app_private from public;
grant usage on schema app_private to authenticated;

-- 2. Normalize workspace_members emails to lowercase & enforce case-insensitive uniqueness
update public.workspace_members
set email = lower(trim(email))
where email <> lower(trim(email));

create unique index if not exists idx_workspace_members_email_lower
  on public.workspace_members (lower(email));

create or replace function app_private.normalize_member_email()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.email := lower(trim(new.email));
  return new;
end;
$$;

drop trigger if exists trg_normalize_member_email on public.workspace_members;
create trigger trg_normalize_member_email
  before insert or update on public.workspace_members
  for each row execute function app_private.normalize_member_email();

-- 3. Hardened SECURITY DEFINER role lookup inside non-exposed app_private schema
--    Matches auth.uid() -> auth_user_id first; falls back to email ONLY for not-yet-linked rows.
create or replace function app_private.current_workspace_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select wm.role
  from public.workspace_members wm
  where wm.active = true
    and (
      wm.auth_user_id = auth.uid()
      or (
        wm.auth_user_id is null
        and lower(wm.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
    )
  order by (wm.auth_user_id = auth.uid()) desc
  limit 1;
$$;

revoke all on function app_private.current_workspace_role() from public;
grant execute on function app_private.current_workspace_role() to authenticated;

-- 4. Database-level guard: prevent weakening/deactivating suppressions without documented consent
create or replace function app_private.enforce_suppression_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.normalized_email := lower(trim(new.normalized_email));

  -- Block narrowing 'all' scope to a narrower scope unless documented consent note is present
  if old.active = true and old.scope = 'all' and new.scope <> 'all' then
    if coalesce(length(trim(new.consent_restore_note)), 0) < 10 then
      raise exception 'Cannot narrow suppression scope from all without documented customer consent (>= 10 chars).';
    end if;
  end if;

  -- Block deactivating an active suppression without documented customer consent
  if old.active = true and new.active = false then
    if coalesce(length(trim(new.consent_restore_note)), 0) < 10 then
      raise exception 'Cannot restore a suppressed recipient without a documented customer consent note (>= 10 chars).';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_suppression_guard on public.suppressions;
create trigger trg_enforce_suppression_guard
  before update on public.suppressions
  for each row execute function app_private.enforce_suppression_guard();

-- 5. Database-level guard: immutable draft approval integrity & content-change invalidation
create or replace function public.invalidate_approval_on_draft_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Any content/recipient/evidence change on an APPROVED or QUEUED draft invalidates approval
  if tg_op = 'UPDATE' and old.status in ('APPROVED', 'QUEUED') and (
    new.to_email is distinct from old.to_email or
    new.subject is distinct from old.subject or
    new.greeting is distinct from old.greeting or
    new.personalized_intro is distinct from old.personalized_intro or
    new.rendered_body is distinct from old.rendered_body or
    new.content_hash_sha256 is distinct from old.content_hash_sha256 or
    new.evidence_refs is distinct from old.evidence_refs
  ) then
    new.version := old.version + 1;
    new.status := 'INVALIDATED';
    new.approved_version := null;
    new.approved_content_hash := null;
    new.approved_by := null;
    new.approved_at := null;
  end if;

  -- An APPROVED or QUEUED draft must always carry matching immutable approval metadata
  if new.status in ('APPROVED', 'QUEUED') then
    if new.approved_by is null
       or new.approved_at is null
       or new.approved_version is distinct from new.version
       or new.approved_content_hash is distinct from new.content_hash_sha256 then
      raise exception 'Draft approval requires matching approved_version, approved_content_hash, approved_by, and approved_at.';
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_invalidate_approval_on_draft_edit on public.email_drafts;
create trigger trg_invalidate_approval_on_draft_edit
  before insert or update on public.email_drafts
  for each row execute function public.invalidate_approval_on_draft_edit();

-- 6. Prevent concurrent duplicate live QUEUED or LEASED send attempts per (campaign_id, customer_id)
create unique index if not exists idx_send_attempts_single_live_inflight
  on public.send_attempts (campaign_id, customer_id)
  where status in ('QUEUED', 'LEASED') and is_test_send = false;

-- 7. Rebuild all RLS policies idempotently using app_private.current_workspace_role()
--    Note: All normal admin writes also flow through the Express backend with RBAC checks.

-- workspace_members: Owners/Admins see roster; Reviewers/Analysts see ONLY their own row
drop policy if exists "workspace_members_read_active" on public.workspace_members;
drop policy if exists "workspace_members_owner_admin_write" on public.workspace_members;
drop policy if exists "workspace_members_read_scoped" on public.workspace_members;
drop policy if exists "workspace_members_owner_all" on public.workspace_members;
drop policy if exists "workspace_members_admin_manage_non_owners" on public.workspace_members;

create policy "workspace_members_read_scoped" on public.workspace_members
  for select to authenticated using (
    app_private.current_workspace_role() in ('OWNER', 'ADMIN')
    or auth_user_id = auth.uid()
    or (auth_user_id is null and lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  );

create policy "workspace_members_owner_all" on public.workspace_members
  for all to authenticated
  using (app_private.current_workspace_role() = 'OWNER')
  with check (app_private.current_workspace_role() = 'OWNER');

create policy "workspace_members_admin_manage_non_owners" on public.workspace_members
  for update to authenticated
  using (
    app_private.current_workspace_role() = 'ADMIN'
    and role <> 'OWNER'
  )
  with check (
    app_private.current_workspace_role() = 'ADMIN'
    and role in ('ADMIN', 'REVIEWER', 'ANALYST')
  );

-- workspace_settings
drop policy if exists "workspace_settings_read" on public.workspace_settings;
drop policy if exists "workspace_settings_write" on public.workspace_settings;

create policy "workspace_settings_read" on public.workspace_settings
  for select to authenticated using (app_private.current_workspace_role() is not null);

create policy "workspace_settings_write" on public.workspace_settings
  for update to authenticated
  using (app_private.current_workspace_role() in ('OWNER', 'ADMIN'))
  with check (app_private.current_workspace_role() in ('OWNER', 'ADMIN'));

-- customers (stores 14 allowlisted sanitized sheet columns + internal workflow/consent metadata; zero Wix tokens)
drop policy if exists "customers_pii_roles_read" on public.customers;
drop policy if exists "customers_admin_write" on public.customers;

create policy "customers_pii_roles_read" on public.customers
  for select to authenticated using (app_private.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

create policy "customers_admin_write" on public.customers
  for all to authenticated
  using (app_private.current_workspace_role() in ('OWNER', 'ADMIN'))
  with check (app_private.current_workspace_role() in ('OWNER', 'ADMIN'));

-- email_drafts: direct client reads allowed for reviewers/admins; state transitions validated by backend + trigger
drop policy if exists "drafts_reviewer_read_write" on public.email_drafts;
drop policy if exists "drafts_reviewer_read" on public.email_drafts;

create policy "drafts_reviewer_read" on public.email_drafts
  for select to authenticated using (app_private.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

-- campaigns
drop policy if exists "campaigns_read" on public.campaigns;
drop policy if exists "campaigns_admin_write" on public.campaigns;

create policy "campaigns_read" on public.campaigns
  for select to authenticated using (app_private.current_workspace_role() is not null);

create policy "campaigns_admin_write" on public.campaigns
  for all to authenticated
  using (app_private.current_workspace_role() in ('OWNER', 'ADMIN'))
  with check (app_private.current_workspace_role() in ('OWNER', 'ADMIN'));

-- suppressions: Reviewers can read & INSERT active suppressions, ONLY Owner/Admin can update/deactivate with consent
drop policy if exists "suppressions_read" on public.suppressions;
drop policy if exists "suppressions_write" on public.suppressions;
drop policy if exists "suppressions_reviewer_insert_only" on public.suppressions;
drop policy if exists "suppressions_owner_admin_update" on public.suppressions;

create policy "suppressions_read" on public.suppressions
  for select to authenticated using (app_private.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

create policy "suppressions_reviewer_insert_only" on public.suppressions
  for insert to authenticated
  with check (
    app_private.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER')
    and active = true
  );

create policy "suppressions_owner_admin_update" on public.suppressions
  for update to authenticated
  using (app_private.current_workspace_role() in ('OWNER', 'ADMIN'))
  with check (app_private.current_workspace_role() in ('OWNER', 'ADMIN'));

-- feedback_responses
drop policy if exists "feedback_responses_read" on public.feedback_responses;
drop policy if exists "feedback_responses_write" on public.feedback_responses;

create policy "feedback_responses_read" on public.feedback_responses
  for select to authenticated using (app_private.current_workspace_role() is not null);

create policy "feedback_responses_write" on public.feedback_responses
  for all to authenticated
  using (app_private.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'))
  with check (app_private.current_workspace_role() in ('OWNER', 'ADMIN', 'REVIEWER'));

-- audit_events & backup_snapshots
drop policy if exists "audit_events_read" on public.audit_events;
drop policy if exists "backups_owner_only" on public.backup_snapshots;

create policy "audit_events_read" on public.audit_events
  for select to authenticated using (app_private.current_workspace_role() is not null);

create policy "backups_owner_only" on public.backup_snapshots
  for all to authenticated
  using (app_private.current_workspace_role() = 'OWNER')
  with check (app_private.current_workspace_role() = 'OWNER');

-- Drop legacy exposed public helper now that all policies use app_private.current_workspace_role()
drop function if exists public.current_workspace_role();

-- Ensure Supabase backend service_role (SUPABASE_SECRET_KEY) and RLS-gated authenticated roles
-- have table privileges on public tables, while anon stays completely locked out.
grant usage on schema public to service_role, authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select, insert, update on all tables in schema public to authenticated;
revoke all on all tables in schema public from anon;

-- Reload PostgREST schema cache immediately
notify pgrst, 'reload schema';
