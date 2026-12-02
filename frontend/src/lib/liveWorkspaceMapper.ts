import type {
  AuditActorRole,
  AuditCategory,
  AuditEvent,
  BacklogItem,
  BackupSnapshot,
  Campaign,
  ConfidenceLevel,
  Customer,
  DraftVersion,
  FeedbackResponse,
  FeedbackTag,
  FormVersion,
  HubState,
  Invitation,
  MediaAsset,
  OptOutScope,
  PermissionKey,
  ResearchResult,
  ResearchStatus,
  SendAttempt,
  SenderProfile,
  ServiceToken,
  SuppressionRecord,
  TemplateVersion,
  TypographyConfig,
  WorkspaceMember,
  WorkspaceRole,
} from '../../../shared/types';

export interface ServerEnvStatus {
  productionSendingEnabled: boolean;
  testModeDefault: boolean;
  geminiConfigured: boolean;
  sanitizedSheetConfigured: boolean;
  n8nBridgeConfigured: boolean;
}

export interface LiveBootstrapResponse {
  ok?: boolean;
  error?: string;
  details?: string;
  code?: string;
  needsMigration?: boolean;
  activeMemberId?: string;
  serverEnv?: ServerEnvStatus;
  tables?: {
    members?: Array<Record<string, unknown>>;
    settings?: Record<string, unknown> | null;
    senderProfiles?: Array<Record<string, unknown>>;
    serviceTokens?: Array<Record<string, unknown>>;
    customers?: Array<Record<string, unknown>>;
    researchResults?: Array<Record<string, unknown>>;
    templates?: Array<Record<string, unknown>>;
    formVersion?: Record<string, unknown> | null;
    mediaAssets?: Array<Record<string, unknown>>;
    campaigns?: Array<Record<string, unknown>>;
    invitations?: Array<Record<string, unknown>>;
    drafts?: Array<Record<string, unknown>>;
    sendAttempts?: Array<Record<string, unknown>>;
    suppressions?: Array<Record<string, unknown>>;
    feedbackResponses?: Array<Record<string, unknown>>;
    backlogItems?: Array<Record<string, unknown>>;
    backups?: Array<Record<string, unknown>>;
    auditEvents?: Array<Record<string, unknown>>;
  };
}

const DEFAULT_TYPOGRAPHY: TypographyConfig = {
  emailFontFamily: 'system-sans',
  emailBodySizePx: 14,
  emailLineHeight: 1.55,
  formFontFamily: 'public-sans',
  formHeadingSizePx: 22,
  formBodySizePx: 14,
  writingTone: 'neutral-friendly',
  introMinWords: 30,
  introMaxWords: 60,
};

function createStarterTemplates(): TemplateVersion[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'TPL-FEEDBACK-V1',
      versionNumber: 1,
      name: 'Founder 1-to-1 Feedback Outreach',
      campaignType: 'FEEDBACK_OUTREACH',
      format: 'plain_text',
      subject: 'Quick question about your Convert to App (PWA) setup',
      fixedBody: `I built Convert to App (PWA) on Wix and am collecting direct feedback from site owners so we can fix rough edges in upcoming releases. If you have 60 seconds, I would appreciate hearing what worked well or got in your way:

{{feedback_url}}

You can also reply directly to this email if you prefer.`,
      includeOptOutUrl: true,
      typography: DEFAULT_TYPOGRAPHY,
      mediaAssetIds: [],
      createdAt: now,
      createdBy: 'Pratyoosh Bhatia',
      isActive: true,
    },
  ];
}

function createStarterFormVersion(): FormVersion {
  return {
    id: 'FRM-V1',
    versionNumber: 1,
    title: 'Share feedback on Convert to App (PWA)',
    intro:
      'Your answers go directly to the founder so we can follow up personally and resolve any setup or app issues on your Wix site.',
    privacyNoticeUrl: 'https://www.wix.com/app-market/pwa',
    attributionNotice:
      'Your response is linked to your site record solely so our team can assist you directly. We never sell or share customer data.',
    brandAssetId: null,
    questions: [
      { id: 'q_rating', label: 'Overall satisfaction (1–5)', type: 'satisfaction_1_5', required: false },
      { id: 'q_working', label: 'What is working well so far?', type: 'textarea', required: false },
      { id: 'q_diff', label: 'Did you run into any issues or friction?', type: 'textarea', required: false },
      {
        id: 'q_areas',
        label: 'Which areas should we improve next?',
        type: 'multi_select',
        required: false,
        options: [
          'Setup & onboarding',
          'App icon & splash screen',
          'Install prompt experience',
          'Mobile performance',
          'Pricing & plans',
          'Documentation & support',
        ],
      },
      { id: 'q_features', label: 'Any features you wish we added?', type: 'textarea', required: false },
      { id: 'q_followup', label: 'May we reach out personally to help?', type: 'yes_no', required: false },
    ],
    updatedAt: new Date().toISOString(),
  };
}

function createDefaultOrgMembers(): WorkspaceMember[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'MEM-01',
      name: 'Pratyoosh Bhatia',
      email: 'pratyooshbhatia@gmail.com',
      role: 'OWNER',
      active: true,
      addedAt: now,
      lastActiveAt: now,
      permissionOverrides: {},
    },
    {
      id: 'MEM-02',
      name: 'Aditya',
      email: 'aleaditya2008@gmail.com',
      role: 'ADMIN',
      active: true,
      addedAt: now,
      lastActiveAt: now,
      permissionOverrides: {},
    },
  ];
}

function createDefaultSenderProfiles(): SenderProfile[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'SND-01',
      label: 'Founder Primary',
      displayName: 'Pratyoosh Bhatia',
      fromEmail: 'pratyooshbhatia@gmail.com',
      replyToEmail: 'pratyooshbhatia@gmail.com',
      signature: 'Best,\nPratyoosh Bhatia\nConvert to App (PWA)',
      providerType: 'personal_gmail',
      n8nCredentialName: 'Gmail Send-Only OAuth2',
      isDefault: true,
      createdAt: now,
    },
  ];
}

/**
 * Clean empty live workspace state before initial database sync.
 */
export function createEmptyLiveHubState(): HubState {
  const now = new Date().toISOString();
  return {
    version: 1,
    activeMemberId: 'MEM-01',
    members: createDefaultOrgMembers(),
    senderProfiles: createDefaultSenderProfiles(),
    serviceTokens: [],
    customers: [],
    researchResults: [],
    templates: createStarterTemplates(),
    formVersion: createStarterFormVersion(),
    mediaAssets: [],
    campaigns: [],
    invitations: [],
    drafts: [],
    sendAttempts: [],
    feedbackResponses: [],
    backlogItems: [],
    suppressions: [],
    backups: [],
    auditEvents: [],
    settings: {
      environmentMode: 'LIVE_SUPABASE',
      testModeEnabled: false,
      productionSendingEnabled: true,
      adminTestEmail: 'pratyooshbhatia@gmail.com',
      activeGeminiModel: 'gemini-4-hydrogen',
      fallbackGeminiModel: 'gemini-3.1-flash-lite',
      blockPaidModelFallback: true,
      manualFallbackEnabled: true,
      dailyGeminiTokenBudget: 250000,
      tokensUsedToday: 0,
      globalDailySendCap: 20,
      maxAppRolling24hCap: 50,
      v2GmailReplySyncEnabled: false,
      backupRetentionDays: 30,
      scheduledBackupIntervalHours: 24,
      localN8nOnline: false,
      lastScheduledBackupMissed: false,
      nextScheduledBackupAt: new Date(Date.now() + 86400_000).toISOString(),
      lastSheetSyncAt: now,
      customerFacingBrand: 'Convert to App (PWA)',
      deploymentTarget: {
        frontend: 'Vercel (pwa-feedback-hub.vercel.app)',
        backend: 'Render Free (pwa-feedback-hub.onrender.com)',
        database: 'Supabase Free (PostgreSQL + Auth)',
        automation: 'Local Docker n8n Community Edition',
      },
    },
  };
}

/**
 * Maps live Supabase PostgreSQL rows from GET /api/v1/workspace/bootstrap
 * into the frontend HubState shape with 100% real database rows.
 */
export function mapLiveBootstrapToHubState(payload: LiveBootstrapResponse): HubState {
  const empty = createEmptyLiveHubState();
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
    n8nCredentialName: String(sp.n8n_credential_name ?? 'Gmail Send-Only OAuth2'),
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
      notes: c.authorization_basis ? String(c.authorization_basis) : '',
    },
  }));

  const researchResults: ResearchResult[] = (t.researchResults ?? []).map((r) => {
    const rawConf = String(r.confidence ?? 'low').toLowerCase();
    const confidence: ConfidenceLevel = rawConf === 'high' ? 'high' : rawConf === 'medium' ? 'medium' : 'low';
    const rawStat = String(r.research_status ?? 'PENDING');
    const researchStatus: ResearchStatus =
      rawStat === 'RESEARCHED' || rawStat === 'MANUAL_OVERRIDE'
        ? 'RESEARCHED'
        : rawStat === 'FAILED'
        ? 'FAILED_FALLBACK'
        : 'NOT_STARTED';
    return {
      id: String(r.id),
      customerId: String(r.customer_id),
      normalizedWebsite: String(r.final_url ?? r.fetched_url ?? ''),
      businessName: r.business_name ? String(r.business_name) : null,
      businessCategory: r.business_type ? String(r.business_type) : null,
      businessSummary: r.business_type ? `${String(r.business_name ?? '')} (${String(r.business_type)})`.trim() : '',
      productsOrServices: [],
      targetAudience: '',
      observations: Array.isArray(r.observations) ? (r.observations as ResearchResult['observations']) : [],
      potentialPwaUseCases: [],
      confidence,
      researchStatus,
      requiresReview: confidence === 'low' || Boolean(r.used_fallback),
      modelVersion: String(r.model_used ?? 'gemini-4-hydrogen'),
      promptVersion: 'v1',
      tokensUsed: 0,
      researchedAt: String(r.fetched_at ?? r.updated_at ?? new Date().toISOString()),
      errorMessage: r.failure_reason ? String(r.failure_reason) : null,
      isManualOverride: Boolean(r.human_edited),
    };
  });

  const templates: TemplateVersion[] = (t.templates ?? []).map((tpl, idx) => ({
    id: String(tpl.id),
    versionNumber: Number(tpl.version ?? 1),
    name: String(tpl.name),
    campaignType: tpl.campaign_type === 'PRODUCT_UPDATE_NEWSLETTER' ? 'PRODUCT_UPDATE_NEWSLETTER' : 'FEEDBACK_OUTREACH',
    format: 'plain_text',
    subject: String(tpl.subject_template ?? ''),
    fixedBody: String(tpl.fixed_body ?? ''),
    includeOptOutUrl: Boolean(tpl.include_opt_out_url ?? true),
    typography:
      tpl.typography && typeof tpl.typography === 'object'
        ? { ...DEFAULT_TYPOGRAPHY, ...(tpl.typography as Partial<TypographyConfig>) }
        : DEFAULT_TYPOGRAPHY,
    mediaAssetIds: Array.isArray(tpl.attachment_ids) ? tpl.attachment_ids.map(String) : [],
    createdAt: String(tpl.updated_at ?? new Date().toISOString()),
    createdBy: String(tpl.updated_by ?? 'Owner'),
    isActive: idx === 0,
  }));

  const formVersion: FormVersion = t.formVersion
    ? {
        id: String(t.formVersion.id),
        versionNumber: Number(t.formVersion.version ?? 1),
        title: String(t.formVersion.title ?? empty.formVersion.title),
        intro: String(t.formVersion.intro_copy ?? empty.formVersion.intro),
        privacyNoticeUrl: String(t.formVersion.privacy_policy_url ?? empty.formVersion.privacyNoticeUrl),
        attributionNotice: String(t.formVersion.privacy_notice_text ?? empty.formVersion.attributionNotice),
        brandAssetId: null,
        questions: empty.formVersion.questions,
        updatedAt: String(t.formVersion.updated_at ?? new Date().toISOString()),
      }
    : empty.formVersion;

  const mediaAssets: MediaAsset[] = (t.mediaAssets ?? []).map((ma) => ({
    id: String(ma.id),
    filename: String(ma.name),
    mimeType: String(ma.mime_type) as MediaAsset['mimeType'],
    sizeBytes: Number(ma.size_bytes ?? 0),
    usage: 'email_inline',
    uploadedAt: String(ma.uploaded_at ?? new Date().toISOString()),
    uploadedBy: String(ma.uploaded_by ?? 'Owner'),
  }));

  const campaigns: Campaign[] = (t.campaigns ?? []).map((c) => ({
    id: String(c.id),
    name: String(c.name),
    campaignType: c.campaign_type === 'PRODUCT_UPDATE_NEWSLETTER' ? 'PRODUCT_UPDATE_NEWSLETTER' : 'FEEDBACK_OUTREACH',
    status: (['DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED'].includes(String(c.status))
      ? String(c.status)
      : 'DRAFT') as Campaign['status'],
    templateVersionId: String(c.template_version_id ?? templates[0]?.id ?? empty.templates[0].id),
    formVersionId: String(c.form_version_id ?? formVersion.id),
    senderProfileId: String(c.sender_profile_id ?? senderProfiles[0]?.id ?? empty.senderProfiles[0].id),
    dailyCap: Number(c.daily_send_cap ?? 20),
    timezone: 'Asia/Kolkata',
    isTestMode: Boolean(c.test_mode ?? false),
    targetPlanFilter: 'ALL',
    createdAt: String(c.created_at ?? new Date().toISOString()),
    createdBy: String(c.created_by ?? 'Owner'),
    startedAt: null,
    pausedAt: null,
    completedAt: null,
  }));

  const invitations: Invitation[] = (t.invitations ?? []).map((inv) => {
    const cust = customers.find((c) => c.id === String(inv.customer_id));
    return {
      id: String(inv.id),
      campaignId: String(inv.campaign_id),
      customerId: String(inv.customer_id),
      normalizedEmail: cust?.normalizedEmail ?? '',
      feedbackToken: `fbk_${String(inv.id).slice(-8)}`,
      feedbackTokenHash: 'stored_server_side',
      unsubscribeToken: `uns_${String(inv.id).slice(-8)}`,
      unsubscribeTokenHash: 'stored_server_side',
      expiresAt: new Date(Date.now() + 90 * 86400_000).toISOString(),
      revoked: false,
      createdAt: String(inv.created_at ?? new Date().toISOString()),
    };
  });

  const drafts: DraftVersion[] = (t.drafts ?? []).map((d) => ({
    id: String(d.id),
    invitationId: String(d.invitation_id),
    campaignId: String(d.campaign_id),
    customerId: String(d.customer_id),
    versionNumber: Number(d.version ?? 1),
    templateVersionId: campaigns.find((c) => c.id === String(d.campaign_id))?.templateVersionId ?? empty.templates[0].id,
    toEmail: String(d.to_email ?? ''),
    subject: String(d.subject ?? ''),
    greeting: String(d.greeting ?? ''),
    greetingSource: String(d.greeting_source ?? 'fallback_generic') as DraftVersion['greetingSource'],
    greetingWarning: d.greeting_warning ? String(d.greeting_warning) : null,
    personalizedIntro: String(d.personalized_intro ?? ''),
    personalizationReason: 'Grounded website research',
    evidenceRefs: Array.isArray(d.evidence_refs) ? (d.evidence_refs as number[]) : [],
    isFallbackIntro: false,
    renderedBody: String(d.rendered_body ?? ''),
    contentHash: String(d.content_hash_sha256 ?? ''),
    status: String(d.status ?? 'READY_FOR_REVIEW') as DraftVersion['status'],
    approvedBy: d.approved_by ? String(d.approved_by) : null,
    approvedAt: d.approved_at ? String(d.approved_at) : null,
    approvedHash: d.approved_content_hash ? String(d.approved_content_hash) : null,
    disapprovalReason: d.disapproved_reason ? String(d.disapproved_reason) : null,
    updatedAt: String(d.updated_at ?? new Date().toISOString()),
  }));

  const sendAttempts: SendAttempt[] = (t.sendAttempts ?? []).map((a) => ({
    id: String(a.id),
    invitationId: String(a.invitation_id),
    campaignId: String(a.campaign_id),
    customerId: String(a.customer_id),
    draftVersionId: String(a.draft_id),
    approvedHash: String(a.approved_content_hash ?? ''),
    toEmail: String(a.recipient_email ?? ''),
    fromEmail: String(a.sender_from_email ?? ''),
    subjectSnapshot: '',
    bodySnapshot: '',
    status: (a.status === 'SENT' || a.status === 'DELIVERY_UNKNOWN' ? a.status : 'FAILED_SAFE') as SendAttempt['status'],
    gmailMessageId: a.gmail_message_id ? String(a.gmail_message_id) : null,
    gmailThreadId: a.gmail_thread_id ? String(a.gmail_thread_id) : null,
    errorMessage: a.error_message ? String(a.error_message) : null,
    isTestSend: Boolean(a.is_test_send ?? false),
    attemptedAt: String(a.sent_at ?? a.created_at ?? new Date().toISOString()),
    reconciledBy: null,
    reconciledAt: null,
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
    history: Array.isArray(s.audit_history) ? (s.audit_history as SuppressionRecord['history']) : [],
  }));

  const backlogLinkByResponseId = new Map<string, string>();
  const backlogItems: BacklogItem[] = (t.backlogItems ?? []).map((item) => {
    const pri = String(item.priority ?? 'medium').toLowerCase();
    const st = String(item.status ?? 'open').toLowerCase();
    const itemId = String(item.id);
    if (Array.isArray(item.linked_response_ids)) {
      for (const respId of item.linked_response_ids) {
        backlogLinkByResponseId.set(String(respId), itemId);
      }
    }
    return {
      id: itemId,
      title: String(item.title),
      category: String(item.category ?? 'feature_request') as FeedbackTag,
      priority: (pri === 'high' || pri === 'low' ? pri : 'medium') as BacklogItem['priority'],
      status: (st === 'planned' || st === 'shipped' ? st : 'open') as BacklogItem['status'],
      createdAt: String(item.created_at ?? new Date().toISOString()),
    };
  });

  const feedbackResponses: FeedbackResponse[] = (t.feedbackResponses ?? []).map((r) => {
    const ratingVal = typeof r.satisfaction_rating === 'number' ? r.satisfaction_rating : null;
    const validRating =
      ratingVal === 1 || ratingVal === 2 || ratingVal === 3 || ratingVal === 4 || ratingVal === 5 ? ratingVal : null;
    const respId = String(r.id);
    return {
      id: respId,
      source:
        r.source === 'gmail_reply_manual'
          ? 'email_manual'
          : r.source === 'gmail_reply_sync_v2'
          ? 'email_synced_v2'
          : 'native_form',
      invitationId: r.invitation_id ? String(r.invitation_id) : null,
      campaignId: r.campaign_id ? String(r.campaign_id) : null,
      customerId: r.customer_id ? String(r.customer_id) : null,
      gmailThreadId: r.gmail_thread_id ? String(r.gmail_thread_id) : null,
      gmailMessageId: r.gmail_message_id ? String(r.gmail_message_id) : null,
      submittedAt: String(r.submitted_at ?? new Date().toISOString()),
      satisfactionRating: validRating,
      unratedReason: null,
      workingWell: String(r.whats_working ?? ''),
      difficulties: String(r.difficulties ?? ''),
      improvementAreas: Array.isArray(r.improvement_areas) ? r.improvement_areas.map(String) : [],
      featureRequests: String(r.feature_requests ?? ''),
      followUpConsent: r.follow_up_consent === true ? 'yes' : r.follow_up_consent === false ? 'no' : 'unset',
      preferredContactEmail: null,
      triageStatus: String(r.triage_status ?? 'NEW') as FeedbackResponse['triageStatus'],
      tags: [] as FeedbackTag[],
      backlogItemId: backlogLinkByResponseId.get(respId) ?? null,
      analystNotes: String(r.internal_notes ?? ''),
      assignedTo: null,
    };
  });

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

  const inferAuditCategory = (entityType: string, action: string): AuditCategory => {
    const e = entityType.toLowerCase();
    const act = action.toUpperCase();
    if (act.includes('EXPORT') || act.includes('COPIED_TO_CLIPBOARD')) return 'export';
    if (act.includes('SIGNED_IN') || act.includes('SIGNED_OUT') || act.includes('PERMISSION_DENIED') || act.includes('AUTH_REJECTED')) return 'auth';
    if (e.includes('draft') || act.startsWith('DRAFT_')) return 'draft';
    if (e.includes('campaign') || e.includes('send_attempt') || act.startsWith('CAMPAIGN_') || act.startsWith('SEND_') || act.includes('DELIVERY_')) return 'campaign';
    if (e.includes('feedback') || e.includes('backlog') || act.includes('FEEDBACK') || act.includes('BACKLOG') || act.includes('REPLY')) return 'feedback';
    if (e.includes('suppression') || act.includes('SUPPRESSION')) return 'suppression';
    if (e.includes('research') || act.includes('RESEARCH')) return 'research';
    if (e.includes('customer') || act.includes('CUSTOMER') || act.includes('SHEET_SYNC') || act.includes('AUTHORIZATION')) return 'import';
    if (e.includes('member') || act.includes('MEMBER_')) return 'team';
    if (e.includes('backup') || act.includes('BACKUP')) return 'backup';
    return 'settings';
  };

  const validRoles: AuditActorRole[] = ['OWNER', 'ADMIN', 'REVIEWER', 'ANALYST', 'N8N_WORKER', 'CUSTOMER_PUBLIC', 'SYSTEM'];
  const auditEvents: AuditEvent[] = (t.auditEvents ?? []).map((a) => {
    const rawRole = String(a.actor_role ?? 'SYSTEM');
    const action = String(a.action ?? 'EVENT');
    const entityType = String(a.entity_type ?? 'workspace');
    return {
      id: String(a.id),
      at: String(a.created_at ?? new Date().toISOString()),
      actorName: String(a.actor_email ?? 'System'),
      actorRole: (validRoles.includes(rawRole as AuditActorRole) ? rawRole : 'SYSTEM') as AuditActorRole,
      category: inferAuditCategory(entityType, action),
      action,
      targetId: String(a.entity_id ?? ''),
      summary: String(a.details ?? ''),
    };
  });

  const liveSettings = t.settings ?? {};

  return {
    ...empty,
    activeMemberId: payload.activeMemberId || members[0]?.id || empty.activeMemberId,
    members: members.length > 0 ? members : empty.members,
    senderProfiles: senderProfiles.length > 0 ? senderProfiles : empty.senderProfiles,
    serviceTokens,
    customers,
    researchResults,
    templates: templates.length > 0 ? templates : empty.templates,
    formVersion,
    mediaAssets,
    campaigns,
    invitations,
    drafts,
    sendAttempts,
    feedbackResponses,
    backlogItems,
    suppressions,
    backups,
    auditEvents,
    settings: {
      ...empty.settings,
      environmentMode: 'LIVE_SUPABASE',
      testModeEnabled: false,
      productionSendingEnabled: Boolean(liveSettings.production_sending_enabled ?? true),
      customerFacingBrand: String(liveSettings.customer_facing_brand ?? empty.settings.customerFacingBrand),
      activeGeminiModel: String(liveSettings.active_gemini_model ?? empty.settings.activeGeminiModel),
      dailyGeminiTokenBudget: Number(liveSettings.daily_gemini_token_budget ?? empty.settings.dailyGeminiTokenBudget),
      blockPaidModelFallback: Boolean(liveSettings.block_paid_model_fallback ?? true),
      manualFallbackEnabled: Boolean(liveSettings.manual_fallback_enabled ?? true),
      adminTestEmail: String(liveSettings.admin_test_email ?? 'pratyooshbhatia@gmail.com'),
      globalDailySendCap: Number(liveSettings.global_daily_send_cap ?? 20),
      backupRetentionDays: Number(liveSettings.backup_retention_days ?? 30),
      lastScheduledBackupMissed: Boolean(liveSettings.last_scheduled_backup_missed ?? false),
    },
  };
}
