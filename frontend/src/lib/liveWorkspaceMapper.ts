import type {
  AuditEvent,
  BackupSnapshot,
  Campaign,
  Customer,
  HubState,
  OptOutScope,
  PermissionKey,
  SenderProfile,
  ServiceToken,
  SuppressionRecord,
  WorkspaceMember,
  WorkspaceRole,
} from '../../../shared/types';
import { createInitialDemoState } from '../demo/seedData';

export interface LiveBootstrapResponse {
  ok?: boolean;
  error?: string;
  details?: string;
  code?: string;
  needsMigration?: boolean;
  activeMemberId?: string;
  tables?: {
    members?: Array<Record<string, unknown>>;
    settings?: Record<string, unknown> | null;
    senderProfiles?: Array<Record<string, unknown>>;
    serviceTokens?: Array<Record<string, unknown>>;
    customers?: Array<Record<string, unknown>>;
    campaigns?: Array<Record<string, unknown>>;
    suppressions?: Array<Record<string, unknown>>;
    backups?: Array<Record<string, unknown>>;
    auditEvents?: Array<Record<string, unknown>>;
  };
}

/**
 * Clean empty live workspace state (zero fictional demo customers/campaigns/metrics)
 * used while Live Mode is hydrating or recovering from a backend connection error.
 */
export function createEmptyLiveHubState(): HubState {
  const baseline = createInitialDemoState();
  return {
    ...baseline,
    customers: [],
    researchResults: [],
    campaigns: [],
    invitations: [],
    drafts: [],
    sendAttempts: [],
    feedbackResponses: [],
    backlogItems: [],
    suppressions: [],
    backups: [],
    auditEvents: [],
    serviceTokens: [],
    settings: {
      ...baseline.settings,
      lastScheduledBackupMissed: false,
      tokensUsedToday: 0,
    },
  };
}

/**
 * Maps live Supabase PostgreSQL rows from GET /api/v1/workspace/bootstrap
 * into the frontend HubState shape with zero fictional seed records mixed in.
 */
export function mapLiveBootstrapToHubState(payload: LiveBootstrapResponse): HubState {
  const baseline = createInitialDemoState();
  const t = payload.tables ?? {};

  const members: WorkspaceMember[] = (t.members ?? []).map((m) => ({
    id: String(m.id),
    name: String(m.name),
    email: String(m.email),
    role: String(m.role) as WorkspaceRole,
    active: Boolean(m.active),
    addedAt: String(m.added_at ?? new Date().toISOString()),
    lastActiveAt: String(m.updated_at ?? m.added_at ?? new Date().toISOString()),
    permissionOverrides:
      m.permission_overrides && typeof m.permission_overrides === 'object'
        ? (m.permission_overrides as Partial<Record<PermissionKey, boolean>>)
        : {},
  }));

  const senderProfiles: SenderProfile[] = (t.senderProfiles ?? []).map((sp) => ({
    id: String(sp.id),
    label: String(sp.label),
    displayName: String(sp.display_name),
    fromEmail: String(sp.from_email),
    replyToEmail: String(sp.reply_to_email),
    signature: String(sp.signature),
    providerType: sp.provider_type === 'business_mailbox' ? 'business_mailbox' : 'personal_gmail',
    n8nCredentialName: String(sp.n8n_credential_name ?? 'Pending n8n OAuth2'),
    isDefault: Boolean(sp.is_default),
    createdAt: String(sp.created_at ?? new Date().toISOString()),
  }));

  const serviceTokens: ServiceToken[] = (t.serviceTokens ?? []).map((tok) => ({
    id: String(tok.id),
    label: String(tok.label),
    prefix: String(tok.token_prefix ?? 'n8n_'),
    hashPreview: 'sha256:stored-server-side',
    scope: tok.scope === 'n8n_backup' ? 'n8n_backup' : 'n8n_worker',
    status: (tok.status === 'grace_period' || tok.status === 'revoked' ? tok.status : 'active') as ServiceToken['status'],
    createdAt: String(tok.created_at ?? new Date().toISOString()),
    expiresAt: tok.grace_expires_at ? String(tok.grace_expires_at) : null,
    lastUsedAt: tok.last_used_at ? String(tok.last_used_at) : null,
  }));

  const customers: Customer[] = (t.customers ?? []).map((c) => ({
    id: String(c.id),
    sourceCustomerId: String(c.source_customer_id ?? c.id),
    websiteUrl: c.website_url ? String(c.website_url) : null,
    email: c.email ? String(c.email) : null,
    normalizedEmail: c.normalized_email ? String(c.normalized_email) : null,
    ownerName: c.owner_name ? String(c.owner_name) : null,
    websiteTitle: c.website_title ? String(c.website_title) : null,
    subscriptionPlan: c.subscription_plan ? String(c.subscription_plan) : null,
    fallbackPlan: c.plan_code ? String(c.plan_code) : null,
    pwaLiveStatus: c.installation_status === 'LIVE' ? 'LIVE' : c.installation_status === 'UNKNOWN' ? 'UNKNOWN' : 'NOT_LIVE',
    installationStatus: c.installation_status === 'REMOVED' ? 'REMOVED' : c.installation_status === 'UNKNOWN' ? 'UNKNOWN' : 'ACTIVE',
    removalStatus: c.removal_status === 'REMOVED' ? 'REMOVED' : c.removal_status === 'ACTIVE' ? 'ACTIVE' : 'UNKNOWN',
    installCount: typeof c.installs_count === 'number' ? c.installs_count : null,
    openCount: typeof c.opens_count === 'number' ? c.opens_count : null,
    createdDate: c.created_date_raw ? String(c.created_date_raw) : null,
    expiryDate: c.expires_on_raw ? String(c.expires_on_raw) : null,
    sourceDeleted: Boolean(c.source_deleted),
    duplicateEmailGroup: c.duplicate_email_group ? String(c.duplicate_email_group) : null,
    invalidEmailReason: c.invalid_email_reason ? String(c.invalid_email_reason) : null,
    authorization: {
      customerId: String(c.id),
      permissionState:
        c.permission_state === 'VERIFIED_ALLOWED'
          ? 'VERIFIED_FEEDBACK'
          : c.permission_state === 'DENIED'
          ? 'DENIED'
          : 'UNKNOWN',
      newsletterOptIn: Boolean(c.newsletter_opt_in),
      source: String(c.authorization_basis ?? 'Supabase Live DB'),
      verifiedAt: c.authorization_verified_at ? String(c.authorization_verified_at) : null,
      reviewer: c.authorization_verified_by ? String(c.authorization_verified_by) : null,
      notes: '',
    },
  }));

  const campaigns: Campaign[] = (t.campaigns ?? []).map((c) => ({
    id: String(c.id),
    name: String(c.name),
    campaignType: c.campaign_type === 'PRODUCT_UPDATE_NEWSLETTER' ? 'PRODUCT_UPDATE_NEWSLETTER' : 'FEEDBACK_OUTREACH',
    status: (['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED'].includes(String(c.status)) ? String(c.status) : 'DRAFT') as Campaign['status'],
    templateVersionId: String(c.template_version_id ?? baseline.templates[0].id),
    formVersionId: String(c.form_version_id ?? baseline.formVersion.id),
    senderProfileId: String(c.sender_profile_id ?? senderProfiles[0]?.id ?? baseline.senderProfiles[0].id),
    dailyCap: Number(c.daily_send_cap ?? 15),
    timezone: 'Asia/Kolkata',
    isTestMode: Boolean(c.test_mode ?? true),
    targetPlanFilter: 'ALL',
    createdAt: String(c.created_at ?? new Date().toISOString()),
    createdBy: String(c.created_by ?? 'Owner'),
    startedAt: null,
    pausedAt: null,
    completedAt: null,
  }));

  const suppressions: SuppressionRecord[] = (t.suppressions ?? []).map((s) => ({
    id: String(s.id),
    normalizedEmail: String(s.normalized_email),
    customerId: s.customer_id ? String(s.customer_id) : null,
    campaignId: s.campaign_id ? String(s.campaign_id) : null,
    scope: (['feedback', 'newsletter', 'all'].includes(String(s.scope)) ? String(s.scope) : 'all') as OptOutScope,
    source:
      s.source === 'public_unsubscribe_page'
        ? 'native_unsubscribe_page'
        : s.source === 'email_reply_opt_out'
        ? 'email_reply'
        : 'manual_admin',
    active: Boolean(s.active),
    reason: String(s.reason ?? ''),
    createdAt: String(s.created_at ?? new Date().toISOString()),
    updatedAt: String(s.updated_at ?? new Date().toISOString()),
    consentRestorationNote: s.consent_restore_note ? String(s.consent_restore_note) : null,
    history: Array.isArray(s.audit_history)
      ? (s.audit_history as SuppressionRecord['history'])
      : [],
  }));

  const backups: BackupSnapshot[] = (t.backups ?? []).map((b) => ({
    id: String(b.id),
    createdAt: String(b.created_at ?? new Date().toISOString()),
    createdBy: String(b.created_by ?? 'Owner'),
    trigger: (['manual', 'scheduled_n8n', 'pre_restore_safety'].includes(String(b.trigger_type))
      ? String(b.trigger_type)
      : 'manual') as BackupSnapshot['trigger'],
    status: 'completed',
    sizeBytes: Number(b.size_bytes ?? 0),
    checksumSha256: String(b.checksum_sha256 ?? ''),
    encrypted: Boolean(b.encrypted_policy ?? true),
    includesMediaManifest: true,
    recordCounts: {
      customers: Number((b.record_counts as Record<string, unknown>)?.customers ?? 0),
      campaigns: Number((b.record_counts as Record<string, unknown>)?.campaigns ?? 0),
      drafts: Number((b.record_counts as Record<string, unknown>)?.email_drafts ?? 0),
      sendAttempts: Number((b.record_counts as Record<string, unknown>)?.send_attempts ?? 0),
      feedbackResponses: Number((b.record_counts as Record<string, unknown>)?.feedback_responses ?? 0),
      suppressions: Number((b.record_counts as Record<string, unknown>)?.suppressions ?? 0),
      auditEvents: Number((b.record_counts as Record<string, unknown>)?.audit_events ?? 0),
    },
    snapshotJson: '{}',
    errorMessage: null,
  }));

  const auditEvents: AuditEvent[] = (t.auditEvents ?? []).map((a) => ({
    id: String(a.id),
    at: String(a.created_at ?? new Date().toISOString()),
    actorName: String(a.actor_email ?? 'System'),
    actorRole: (['OWNER', 'ADMIN', 'REVIEWER', 'ANALYST'].includes(String(a.actor_role))
      ? String(a.actor_role)
      : 'ADMIN') as WorkspaceRole,
    category: 'settings',
    action: String(a.action ?? 'EVENT'),
    targetId: String(a.entity_id ?? ''),
    summary: String(a.details ?? ''),
  }));

  const liveSettings = t.settings ?? {};

  return {
    ...baseline,
    activeMemberId: payload.activeMemberId || members[0]?.id || baseline.activeMemberId,
    members: members.length > 0 ? members : baseline.members,
    senderProfiles: senderProfiles.length > 0 ? senderProfiles : baseline.senderProfiles,
    serviceTokens,
    customers,
    researchResults: [],
    campaigns,
    invitations: [],
    drafts: [],
    sendAttempts: [],
    feedbackResponses: [],
    backlogItems: [],
    suppressions,
    backups,
    auditEvents,
    settings: {
      ...baseline.settings,
      customerFacingBrand: String(liveSettings.customer_facing_brand ?? baseline.settings.customerFacingBrand),
      activeGeminiModel: String(liveSettings.active_gemini_model ?? baseline.settings.activeGeminiModel),
      dailyGeminiTokenBudget: Number(liveSettings.daily_gemini_token_budget ?? baseline.settings.dailyGeminiTokenBudget),
      blockPaidModelFallback: Boolean(liveSettings.block_paid_model_fallback ?? true),
      manualFallbackEnabled: Boolean(liveSettings.manual_fallback_enabled ?? true),
      adminTestEmail: String(liveSettings.admin_test_email ?? 'pratyooshbhatia@gmail.com'),
      globalDailySendCap: Number(liveSettings.global_daily_send_cap ?? 15),
      backupRetentionDays: Number(liveSettings.backup_retention_days ?? 30),
      lastScheduledBackupMissed: Boolean(liveSettings.last_scheduled_backup_missed ?? false),
    },
  };
}
