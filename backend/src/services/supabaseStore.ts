import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OptOutScope, WorkspaceRole } from '../../../shared/types';
import { getSupabaseAdminClient } from '../auth/supabase';
import { loadBackendEnv, type BackendEnvConfig } from '../config/env';
import type { SanitizedSheetRow } from './googleSheets';

export function sha256HexServer(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function generateOpaqueToken(prefix: 'fbk' | 'uns' | 'n8n'): string {
  return `${prefix}_${crypto.randomBytes(24).toString('base64url')}`;
}

export function timingSafeHashEquals(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'utf8');
  const bBuf = Buffer.from(bHex, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

export function requireConfiguredSupabase(config: BackendEnvConfig = loadBackendEnv()): SupabaseClient {
  const client = getSupabaseAdminClient(config);
  if (!client) {
    throw new Error(
      'Supabase is not configured yet. Add VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY in environment Secrets.'
    );
  }
  return client;
}

export function redactAuditText(input: string, maxLen = 600): string {
  const cleaned = String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/sb_secret_[A-Za-z0-9_-]+/g, '[REDACTED_SECRET]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/\b(n8n|fbk|uns)_[A-Za-z0-9_-]{12,}\b/g, '$1_[REDACTED]')
    .replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
}

export async function recordAuditEvent(
  client: SupabaseClient,
  event: {
    actorEmail: string;
    actorRole: string;
    action: string;
    entityType: string;
    entityId: string;
    details: string;
  }
): Promise<void> {
  try {
    const safeAction = String(event.action || 'EVENT').trim().slice(0, 80);
    const safeEntityType = String(event.entityType || 'workspace').trim().slice(0, 60);
    const safeEntityId = String(event.entityId || 'workspace').trim().slice(0, 120);
    const safeDetails = redactAuditText(event.details, 600);
    const { error } = await client.from('audit_events').insert({
      id: `aud_${crypto.randomBytes(8).toString('hex')}`,
      actor_email: String(event.actorEmail || 'system').trim().slice(0, 160),
      actor_role: String(event.actorRole || 'SYSTEM').trim().slice(0, 40),
      action: safeAction,
      entity_type: safeEntityType,
      entity_id: safeEntityId,
      details: safeDetails,
    });
    if (error) {
      console.error(`[audit_events] insert error for ${safeAction}:`, error.message);
    }
  } catch (err) {
    console.error('[audit_events] unexpected error:', err instanceof Error ? err.message : String(err));
  }
}

export async function getMemberRoleByEmail(
  client: SupabaseClient,
  email: string
): Promise<{ id: string; role: WorkspaceRole; active: boolean } | null> {
  const { data, error } = await client
    .from('workspace_members')
    .select('id, role, active')
    .ilike('email', email)
    .maybeSingle();

  if (error || !data || !data.active) return null;
  return {
    id: String(data.id),
    role: data.role as WorkspaceRole,
    active: Boolean(data.active),
  };
}

/**
 * Non-destructive customer upsert from the sanitized 14-column Google Sheet.
 * Preserves existing authorization flags, suppressions, drafts, and feedback history.
 */
export async function upsertSanitizedCustomers(
  client: SupabaseClient,
  rows: SanitizedSheetRow[],
  duplicateEmailGroups: Record<string, string[]>
): Promise<{ upserted: number; markedSourceDeleted: number }> {
  const nowIso = new Date().toISOString();
  const seenSourceIds = new Set<string>();

  const payload = rows.map((r) => {
    seenSourceIds.add(r.sourceCustomerId);
    const dupGroup =
      r.normalizedEmail && duplicateEmailGroups[r.normalizedEmail]
        ? `dup_${sha256HexServer(r.normalizedEmail).slice(0, 10)}`
        : null;

    return {
      id: `cust_${sha256HexServer(r.sourceCustomerId).slice(0, 12)}`,
      source_customer_id: r.sourceCustomerId,
      website_url: r.websiteUrl,
      email: r.email,
      normalized_email: r.normalizedEmail,
      invalid_email_reason: r.invalidEmailReason,
      owner_name: r.ownerName,
      website_title: r.websiteTitle,
      subscription_plan: r.subscriptionPlan,
      plan_code: r.planCode,
      pwa_live_raw: r.pwaLiveRaw,
      app_installed_raw: r.appInstalledRaw,
      app_removed_raw: r.appRemovedRaw,
      installation_status: r.installationStatus,
      removal_status: r.removalStatus,
      installs_count: r.installsCount,
      opens_count: r.opensCount,
      created_date_raw: r.createdDateRaw,
      expires_on_raw: r.expiresOnRaw,
      duplicate_email_group: dupGroup,
      source_deleted: false,
      last_synced_at: nowIso,
      updated_at: nowIso,
    };
  });

  if (payload.length > 0) {
    const { error } = await client.from('customers').upsert(payload, {
      onConflict: 'source_customer_id',
      ignoreDuplicates: false,
    });
    if (error) {
      throw new Error(`Customer upsert failed: ${error.message}`);
    }
  }

  // Flag rows missing from the latest sanitized copy without deleting historical records
  const { data: existingRows } = await client
    .from('customers')
    .select('id, source_customer_id')
    .eq('source_deleted', false);

  const missingIds = (existingRows ?? [])
    .filter((row) => !seenSourceIds.has(String(row.source_customer_id)))
    .map((row) => String(row.id));

  if (missingIds.length > 0) {
    await client
      .from('customers')
      .update({ source_deleted: true, updated_at: nowIso })
      .in('id', missingIds);
  }

  return { upserted: payload.length, markedSourceDeleted: missingIds.length };
}

/**
 * Applies an immediate opt-out suppression and blocks any previously APPROVED or QUEUED drafts
 * matching the suppressed email and scope.
 */
export async function applyImmediateSuppression(
  client: SupabaseClient,
  params: {
    normalizedEmail: string;
    customerId: string | null;
    campaignId: string | null;
    scope: OptOutScope;
    source: 'public_unsubscribe_page' | 'manual_admin' | 'email_reply_opt_out' | 'bounce';
    reason: string;
    actorEmail: string;
  }
): Promise<{ suppressionId: string; blockedDraftsCount: number }> {
  const nowIso = new Date().toISOString();
  const { data: existing } = await client
    .from('suppressions')
    .select('*')
    .eq('normalized_email', params.normalizedEmail)
    .maybeSingle();

  const mergedScope: OptOutScope =
    existing && existing.active && existing.scope !== params.scope && existing.scope !== 'all'
      ? 'all'
      : params.scope;

  const historyEntry = {
    at: nowIso,
    actor: params.actorEmail,
    action: existing ? `Updated opt-out scope to ${mergedScope}` : `Opted out (${mergedScope})`,
    note: params.reason,
  };

  const prevHistory = Array.isArray(existing?.audit_history) ? existing.audit_history : [];
  const suppressionId = existing?.id ? String(existing.id) : `sup_${crypto.randomBytes(6).toString('hex')}`;

  const { error } = await client.from('suppressions').upsert(
    {
      id: suppressionId,
      normalized_email: params.normalizedEmail,
      customer_id: params.customerId ?? existing?.customer_id ?? null,
      campaign_id: params.campaignId ?? existing?.campaign_id ?? null,
      scope: mergedScope,
      source: params.source,
      active: true,
      reason: params.reason,
      audit_history: [...prevHistory, historyEntry],
      updated_at: nowIso,
    },
    { onConflict: 'normalized_email' }
  );

  if (error) {
    throw new Error(`Failed to persist suppression: ${error.message}`);
  }

  // Immediately block previously approved or queued drafts matching this recipient & scope
  const { data: pendingDrafts } = await client
    .from('email_drafts')
    .select('id, campaign_id, to_email, status')
    .ilike('to_email', params.normalizedEmail)
    .in('status', ['READY_FOR_REVIEW', 'APPROVED', 'QUEUED']);

  let blockedDraftsCount = 0;
  if (pendingDrafts && pendingDrafts.length > 0) {
    const campaignIds = Array.from(new Set(pendingDrafts.map((d) => String(d.campaign_id))));
    const { data: campaigns } = await client
      .from('campaigns')
      .select('id, campaign_type')
      .in('id', campaignIds);
    const typeByCampaign = new Map((campaigns ?? []).map((c) => [String(c.id), String(c.campaign_type)]));

    const draftIdsToBlock = pendingDrafts
      .filter((d) => {
        if (mergedScope === 'all') return true;
        const cType = typeByCampaign.get(String(d.campaign_id));
        if (mergedScope === 'feedback' && cType === 'FEEDBACK_OUTREACH') return true;
        if (mergedScope === 'newsletter' && cType === 'PRODUCT_UPDATE_NEWSLETTER') return true;
        return false;
      })
      .map((d) => String(d.id));

    if (draftIdsToBlock.length > 0) {
      await client
        .from('email_drafts')
        .update({ status: 'BLOCKED_SUPPRESSED', updated_at: nowIso })
        .in('id', draftIdsToBlock);
      blockedDraftsCount = draftIdsToBlock.length;
    }
  }

  await recordAuditEvent(client, {
    actorEmail: params.actorEmail,
    actorRole: params.source === 'public_unsubscribe_page' ? 'CUSTOMER_PUBLIC' : 'ADMIN',
    action: 'SUPPRESSION_APPLIED',
    entityType: 'suppression',
    entityId: suppressionId,
    details: `Suppressed ${params.normalizedEmail} (${mergedScope}); blocked ${blockedDraftsCount} draft(s).`,
  });

  return { suppressionId, blockedDraftsCount };
}
