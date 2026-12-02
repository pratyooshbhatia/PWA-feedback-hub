import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CampaignType, ServiceTokenScope } from '../../../shared/types';
import {
  generateOpaqueToken,
  recordAuditEvent,
  sha256HexServer,
  timingSafeHashEquals,
} from './supabaseStore';

export interface ImmutableDraftFields {
  toEmail: string;
  subject: string;
  greeting: string;
  personalizedIntro: string;
  renderedBody: string;
  templateVersionId: string;
}

/**
 * Cryptographic SHA-256 content hash used for immutable Phase 4+ draft approval locks.
 */
export function computeServerDraftHash(fields: ImmutableDraftFields): string {
  const canonical = JSON.stringify({
    toEmail: fields.toEmail.trim().toLowerCase(),
    subject: fields.subject.trim(),
    greeting: fields.greeting.trim(),
    personalizedIntro: fields.personalizedIntro.trim(),
    renderedBody: fields.renderedBody.trim(),
    templateVersionId: fields.templateVersionId,
  });
  return sha256HexServer(canonical);
}

export interface VerifiedServiceToken {
  id: string;
  scope: ServiceTokenScope;
  mode: 'db_active' | 'db_grace_period' | 'env_bootstrap';
}

/**
 * Verifies an internal n8n Bearer service token using SHA-256 timing-safe comparison.
 * Supports dual-key zero-downtime rotation (`active` + non-expired `grace_period`).
 */
export function verifyTokenHashMatch(
  presentedToken: string,
  storedTokens: Array<{
    id: string;
    scope: ServiceTokenScope;
    tokenHashSha256: string;
    status: 'active' | 'grace_period' | 'revoked';
    graceExpiresAt?: string | null;
  }>,
  requiredScope: ServiceTokenScope,
  bootstrapSha256?: string
): VerifiedServiceToken | null {
  const trimmed = presentedToken.trim();
  if (!trimmed) return null;
  const presentedHash = sha256HexServer(trimmed);

  // 1. Check DB-managed rotated tokens (preferring active + valid grace_period)
  const now = Date.now();
  for (const row of storedTokens) {
    if (row.scope !== requiredScope) continue;
    if (row.status === 'revoked') continue;
    if (row.status === 'grace_period' && row.graceExpiresAt) {
      if (new Date(row.graceExpiresAt).getTime() < now) continue;
    }
    if (timingSafeHashEquals(presentedHash, row.tokenHashSha256)) {
      return {
        id: row.id,
        scope: row.scope,
        mode: row.status === 'active' ? 'db_active' : 'db_grace_period',
      };
    }
  }

  // 2. Fallback to initial bootstrap hash from server environment
  if (bootstrapSha256 && timingSafeHashEquals(presentedHash, bootstrapSha256.trim().toLowerCase())) {
    return {
      id: 'env_bootstrap',
      scope: requiredScope,
      mode: 'env_bootstrap',
    };
  }

  return null;
}

export async function rotateServiceTokenInDb(
  client: SupabaseClient,
  params: {
    scope: ServiceTokenScope;
    label: string;
    actorEmail: string;
    graceHours?: number;
  }
): Promise<{ tokenId: string; rawTokenOnce: string; prefix: string; graceExpiresAt: string }> {
  const now = new Date();
  const graceHours = params.graceHours ?? 24;
  const graceExpiresAt = new Date(now.getTime() + graceHours * 3600_000).toISOString();

  // Move any currently active token in this scope to temporary dual-key grace period
  await client
    .from('service_tokens')
    .update({ status: 'grace_period', grace_expires_at: graceExpiresAt })
    .eq('scope', params.scope)
    .eq('status', 'active');

  const rawTokenOnce = generateOpaqueToken('n8n');
  const tokenHashSha256 = sha256HexServer(rawTokenOnce);
  const tokenId = `tok_${crypto.randomBytes(6).toString('hex')}`;
  const prefix = rawTokenOnce.slice(0, 10);

  const { error } = await client.from('service_tokens').insert({
    id: tokenId,
    label: params.label,
    scope: params.scope,
    token_prefix: prefix,
    token_hash_sha256: tokenHashSha256,
    status: 'active',
    created_by: params.actorEmail,
    created_at: now.toISOString(),
  });

  if (error) {
    throw new Error(`Failed to rotate service token: ${error.message}`);
  }

  await recordAuditEvent(client, {
    actorEmail: params.actorEmail,
    actorRole: 'OWNER_OR_ADMIN',
    action: 'SERVICE_TOKEN_ROTATED',
    entityType: 'service_token',
    entityId: tokenId,
    details: `Rotated ${params.scope} token (prefix ${prefix}…); previous active key moved to ${graceHours}h grace period.`,
  });

  return { tokenId, rawTokenOnce, prefix, graceExpiresAt };
}

export interface BackupExportPayload {
  schemaVersion: string;
  exportedAt: string;
  trigger: 'manual' | 'scheduled_n8n' | 'pre_restore_safety';
  secretsExcluded: true;
  tables: Record<string, unknown[]>;
}

const BACKUP_TABLES = [
  'workspace_members',
  'workspace_settings',
  'sender_profiles',
  'customers',
  'customer_research',
  'templates',
  'form_versions',
  'media_assets',
  'campaigns',
  'campaign_invitations',
  'email_drafts',
  'send_attempts',
  'suppressions',
  'feedback_responses',
  'backlog_items',
  'audit_events',
] as const;

// Explicitly exclude service_tokens hashes & provider secrets from every backup export
export const EXCLUDED_BACKUP_TABLES = ['service_tokens'] as const;

export function serializeAndVerifyBackupPayload(payload: BackupExportPayload): {
  json: string;
  checksumSha256: string;
  sizeBytes: number;
  recordCounts: Record<string, number>;
} {
  // Defensive strip in case any secret table sneaks in
  const cleanTables: Record<string, unknown[]> = {};
  const recordCounts: Record<string, number> = {};
  for (const [table, rows] of Object.entries(payload.tables)) {
    if ((EXCLUDED_BACKUP_TABLES as readonly string[]).includes(table)) continue;
    const arr = Array.isArray(rows) ? rows : [];
    cleanTables[table] = arr;
    recordCounts[table] = arr.length;
  }

  const sanitized: BackupExportPayload = {
    schemaVersion: payload.schemaVersion,
    exportedAt: payload.exportedAt,
    trigger: payload.trigger,
    secretsExcluded: true,
    tables: cleanTables,
  };

  const json = JSON.stringify(sanitized, null, 2);
  const checksumSha256 = sha256HexServer(json);
  const sizeBytes = Buffer.byteLength(json, 'utf8');
  return { json, checksumSha256, sizeBytes, recordCounts };
}

export async function createLiveBackupSnapshot(
  client: SupabaseClient,
  params: {
    trigger: 'manual' | 'scheduled_n8n' | 'pre_restore_safety';
    actorEmail: string;
  }
): Promise<{
  id: string;
  checksumSha256: string;
  sizeBytes: number;
  recordCounts: Record<string, number>;
  json: string;
}> {
  const tables: Record<string, unknown[]> = {};
  for (const table of BACKUP_TABLES) {
    const { data, error } = await client.from(table).select('*');
    if (error) {
      throw new Error(`Backup read failed on table "${table}": ${error.message}`);
    }
    tables[table] = data ?? [];
  }

  const serialized = serializeAndVerifyBackupPayload({
    schemaVersion: '1.0.0',
    exportedAt: new Date().toISOString(),
    trigger: params.trigger,
    secretsExcluded: true,
    tables,
  });

  const snapshotId = `bkp_${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${crypto.randomBytes(3).toString('hex')}`;

  await client.from('backup_snapshots').insert({
    id: snapshotId,
    trigger_type: params.trigger,
    created_by: params.actorEmail,
    size_bytes: serialized.sizeBytes,
    checksum_sha256: serialized.checksumSha256,
    encrypted_policy: true,
    record_counts: serialized.recordCounts,
  });

  await recordAuditEvent(client, {
    actorEmail: params.actorEmail,
    actorRole: params.trigger === 'scheduled_n8n' ? 'N8N_WORKER' : 'OWNER',
    action: 'BACKUP_CREATED',
    entityType: 'backup_snapshot',
    entityId: snapshotId,
    details: `Created ${params.trigger} backup (${serialized.sizeBytes} bytes, sha256:${serialized.checksumSha256.slice(0, 12)}…).`,
  });

  return { id: snapshotId, ...serialized };
}

/**
 * Pure restore integrity & safety validator:
 * - Verifies SHA-256 checksum matches the backup payload.
 * - Forces all restored campaigns into `PAUSED` so outreach never auto-resumes.
 * - Preserves all existing active suppressions so opted-out customers are never re-contacted.
 */
export function prepareSafeRestorePlan(params: {
  backupJson: string;
  expectedChecksumSha256: string;
  currentActiveSuppressions: Array<{ normalized_email: string; scope: string }>;
}): {
  valid: boolean;
  error?: string;
  restoredCampaignsPaused: number;
  preservedNewerSuppressions: number;
  sanitizedCampaigns: Array<Record<string, unknown>>;
} {
  const actualChecksum = sha256HexServer(params.backupJson);
  if (!timingSafeHashEquals(actualChecksum, params.expectedChecksumSha256.trim().toLowerCase())) {
    return {
      valid: false,
      error: 'SHA-256 checksum mismatch. Restore aborted for integrity protection.',
      restoredCampaignsPaused: 0,
      preservedNewerSuppressions: 0,
      sanitizedCampaigns: [],
    };
  }

  let parsed: BackupExportPayload;
  try {
    parsed = JSON.parse(params.backupJson) as BackupExportPayload;
  } catch {
    return {
      valid: false,
      error: 'Backup payload is not valid JSON.',
      restoredCampaignsPaused: 0,
      preservedNewerSuppressions: 0,
      sanitizedCampaigns: [],
    };
  }

  const rawCampaigns = Array.isArray(parsed.tables?.campaigns)
    ? (parsed.tables.campaigns as Array<Record<string, unknown>>)
    : [];
  const sanitizedCampaigns = rawCampaigns.map((c) => ({
    ...c,
    status: c.status === 'COMPLETED' ? 'COMPLETED' : 'PAUSED',
    test_mode: true,
  }));

  const backupSupEmails = new Set(
    (Array.isArray(parsed.tables?.suppressions) ? (parsed.tables.suppressions as Array<Record<string, unknown>>) : [])
      .map((s) => String(s.normalized_email ?? '').toLowerCase())
      .filter(Boolean)
  );

  const preservedNewerSuppressions = params.currentActiveSuppressions.filter(
    (s) => !backupSupEmails.has(s.normalized_email.toLowerCase())
  ).length;

  return {
    valid: true,
    restoredCampaignsPaused: sanitizedCampaigns.filter((c) => c.status === 'PAUSED').length,
    preservedNewerSuppressions,
    sanitizedCampaigns,
  };
}

export function isSuppressedForCampaignType(
  suppressionScope: string | null | undefined,
  campaignType: CampaignType
): boolean {
  if (!suppressionScope) return false;
  if (suppressionScope === 'all') return true;
  if (suppressionScope === 'feedback' && campaignType === 'FEEDBACK_OUTREACH') return true;
  if (suppressionScope === 'newsletter' && campaignType === 'PRODUCT_UPDATE_NEWSLETTER') return true;
  return false;
}
