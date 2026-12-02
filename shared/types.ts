export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'REVIEWER' | 'ANALYST';

export type PermissionKey =
  | 'view_pii'
  | 'manage_customers'
  | 'run_research'
  | 'review_drafts'
  | 'manage_campaigns'
  | 'manage_templates'
  | 'manage_suppressions'
  | 'export_csv'
  | 'manage_team'
  | 'manage_models_and_tokens'
  | 'manage_backups';

export interface WorkspaceMember {
  id: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  active: boolean;
  addedAt: string;
  lastActiveAt: string;
  permissionOverrides: Partial<Record<PermissionKey, boolean>>;
}

export type NormalizedInstallStatus = 'ACTIVE' | 'REMOVED' | 'UNKNOWN';
export type InstallationStatus = 'LIVE' | 'INSTALLED' | 'REMOVED' | 'UNKNOWN';
export type EmailTonePreference = 'calm_founder' | 'neutral-friendly' | 'concise-direct' | 'warm-consultative';
export type ServiceTokenScope = 'n8n_sync' | 'n8n_send_worker' | 'n8n_backup' | 'n8n_v2_reply_sync';
export type ContactPermissionState = 'VERIFIED_FEEDBACK' | 'VERIFIED_ALL' | 'UNKNOWN' | 'DENIED';
export type ResearchStatus = 'NOT_STARTED' | 'RESEARCHED' | 'FAILED_FALLBACK' | 'BLOCKED_URL';
export type ConfidenceLevel = 'high' | 'medium' | 'low';

export interface ContactAuthorization {
  customerId: string;
  permissionState: ContactPermissionState;
  newsletterOptIn: boolean;
  source: string;
  verifiedAt: string | null;
  reviewer: string | null;
  notes: string;
}

export interface Customer {
  id: string;
  sourceCustomerId: string;
  websiteUrl: string | null;
  email: string | null;
  normalizedEmail: string | null;
  ownerName: string | null;
  websiteTitle: string | null;
  subscriptionPlan: string | null;
  fallbackPlan: string | null;
  pwaLiveStatus: 'LIVE' | 'NOT_LIVE' | 'UNKNOWN';
  installationStatus: NormalizedInstallStatus;
  removalStatus: 'ACTIVE' | 'REMOVED' | 'UNKNOWN';
  installCount: number | null;
  openCount: number | null;
  createdDate: string | null;
  expiryDate: string | null;
  sourceDeleted: boolean;
  duplicateEmailGroup: string | null;
  invalidEmailReason: string | null;
  authorization: ContactAuthorization;
}

export interface WebsiteObservation {
  fact: string;
  sourceUrl: string;
  excerpt: string;
}

export interface ResearchResult {
  id: string;
  customerId: string;
  normalizedWebsite: string;
  businessName: string | null;
  businessCategory: string | null;
  businessSummary: string;
  productsOrServices: string[];
  targetAudience: string;
  observations: WebsiteObservation[];
  potentialPwaUseCases: string[];
  confidence: ConfidenceLevel;
  researchStatus: ResearchStatus;
  requiresReview: boolean;
  modelVersion: string;
  promptVersion: string;
  tokensUsed: number;
  researchedAt: string;
  errorMessage: string | null;
  isManualOverride: boolean;
}

export type CampaignType = 'FEEDBACK_OUTREACH' | 'PRODUCT_UPDATE_NEWSLETTER';
export type CampaignStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';

export type EmailFontFamily = 'system-sans' | 'public-sans' | 'georgia-serif' | 'ibm-mono';

export interface TypographyConfig {
  emailFontFamily: EmailFontFamily;
  emailBodySizePx: number;
  emailLineHeight: number;
  formFontFamily: 'plus-jakarta' | 'public-sans' | 'georgia';
  formHeadingSizePx: number;
  formBodySizePx: number;
  writingTone: 'neutral-friendly' | 'concise-direct' | 'warm-consultative';
  introMinWords: number;
  introMaxWords: number;
}

export interface MediaAsset {
  id: string;
  filename: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf';
  sizeBytes: number;
  usage: 'form_brand' | 'email_inline' | 'newsletter_attachment';
  previewDataUrl?: string;
  uploadedAt: string;
  uploadedBy: string;
}

export interface TemplateVersion {
  id: string;
  versionNumber: number;
  name: string;
  campaignType: CampaignType;
  format: 'plain_text' | 'styled_html';
  subject: string;
  fixedBody: string;
  includeOptOutUrl: boolean;
  typography: TypographyConfig;
  mediaAssetIds: string[];
  createdAt: string;
  createdBy: string;
  isActive: boolean;
}

export interface FormQuestion {
  id: string;
  label: string;
  type: 'satisfaction_1_5' | 'textarea' | 'multi_select' | 'yes_no';
  required: boolean;
  options?: string[];
}

export interface FormVersion {
  id: string;
  versionNumber: number;
  title: string;
  intro: string;
  privacyNoticeUrl: string;
  attributionNotice: string;
  brandAssetId: string | null;
  questions: FormQuestion[];
  updatedAt: string;
}

export interface SenderProfile {
  id: string;
  label: string;
  displayName: string;
  fromEmail: string;
  replyToEmail: string;
  signature: string;
  providerType: 'personal_gmail' | 'business_mailbox';
  n8nCredentialName: string;
  isDefault: boolean;
  createdAt: string;
}

export interface Campaign {
  id: string;
  name: string;
  campaignType: CampaignType;
  status: CampaignStatus;
  templateVersionId: string;
  formVersionId: string;
  senderProfileId: string;
  dailyCap: number;
  timezone: string;
  isTestMode: boolean;
  targetPlanFilter: string;
  createdAt: string;
  createdBy: string;
  startedAt: string | null;
  pausedAt: string | null;
  completedAt: string | null;
}

export type DraftLifecycleStatus =
  | 'PENDING'
  | 'GENERATING'
  | 'READY_FOR_REVIEW'
  | 'APPROVED'
  | 'DISAPPROVED'
  | 'SKIPPED'
  | 'QUEUED'
  | 'SENDING'
  | 'SENT'
  | 'FAILED_SAFE'
  | 'DELIVERY_UNKNOWN'
  | 'INVALIDATED';

export interface AntiSlopIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

export interface AntiSlopReport {
  passed: boolean;
  wordCount: number;
  issues: AntiSlopIssue[];
}

export interface Invitation {
  id: string;
  campaignId: string;
  customerId: string;
  normalizedEmail: string;
  feedbackToken: string;
  feedbackTokenHash: string;
  unsubscribeToken: string;
  unsubscribeTokenHash: string;
  expiresAt: string;
  revoked: boolean;
  createdAt: string;
}

export interface DraftVersion {
  id: string;
  invitationId: string;
  campaignId: string;
  customerId: string;
  versionNumber: number;
  templateVersionId: string;
  toEmail: string;
  subject: string;
  greeting: string;
  greetingSource: 'owner_name' | 'research_business' | 'site_title' | 'domain_label' | 'fallback_generic';
  greetingWarning: string | null;
  personalizedIntro: string;
  personalizationReason: string;
  evidenceRefs: number[];
  isFallbackIntro: boolean;
  renderedBody: string;
  contentHash: string;
  status: DraftLifecycleStatus;
  approvedBy: string | null;
  approvedAt: string | null;
  approvedHash: string | null;
  disapprovalReason: string | null;
  updatedAt: string;
}

export interface SendAttempt {
  id: string;
  invitationId: string;
  campaignId: string;
  customerId: string;
  draftVersionId: string;
  approvedHash: string;
  toEmail: string;
  fromEmail: string;
  subjectSnapshot: string;
  bodySnapshot: string;
  status: 'SENT' | 'FAILED_SAFE' | 'DELIVERY_UNKNOWN';
  gmailMessageId: string | null;
  gmailThreadId: string | null;
  errorMessage: string | null;
  isTestSend: boolean;
  attemptedAt: string;
  reconciledBy: string | null;
  reconciledAt: string | null;
}

export type FeedbackSource = 'native_form' | 'email_manual' | 'email_synced_v2';
export type TriageStatus = 'NEW' | 'REVIEWED' | 'NEEDS_FOLLOW_UP' | 'PLANNED' | 'RESOLVED' | 'ARCHIVED';
export type FeedbackTag =
  | 'bug'
  | 'feature_request'
  | 'setup'
  | 'ux'
  | 'analytics'
  | 'support'
  | 'praise'
  | 'other';

export interface FeedbackResponse {
  id: string;
  source: FeedbackSource;
  invitationId: string | null;
  campaignId: string | null;
  customerId: string | null;
  gmailThreadId: string | null;
  gmailMessageId: string | null;
  submittedAt: string;
  satisfactionRating: 1 | 2 | 3 | 4 | 5 | null;
  unratedReason: 'not_used_enough' | null;
  workingWell: string;
  difficulties: string;
  improvementAreas: string[];
  featureRequests: string;
  followUpConsent: 'yes' | 'no' | 'unset';
  preferredContactEmail: string | null;
  triageStatus: TriageStatus;
  tags: FeedbackTag[];
  backlogItemId: string | null;
  analystNotes: string;
  assignedTo: string | null;
}

export interface BacklogItem {
  id: string;
  title: string;
  category: FeedbackTag;
  priority: 'high' | 'medium' | 'low';
  status: 'open' | 'planned' | 'shipped';
  createdAt: string;
}

export type OptOutScope = 'feedback' | 'newsletter' | 'all';
export type OptOutSource = 'native_unsubscribe_page' | 'email_reply' | 'manual_admin';

export interface SuppressionAuditEntry {
  at: string;
  action: 'SUPPRESSED' | 'SCOPE_UPDATED' | 'RESTORED_WITH_CONSENT';
  actor: string;
  note: string;
}

export interface SuppressionRecord {
  id: string;
  normalizedEmail: string;
  customerId: string | null;
  scope: OptOutScope;
  source: OptOutSource;
  campaignId: string | null;
  reason: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  consentRestorationNote: string | null;
  history: SuppressionAuditEntry[];
}

export interface ServiceToken {
  id: string;
  label: string;
  prefix: string;
  hashPreview: string;
  scope: 'n8n_worker' | 'n8n_backup';
  status: 'active' | 'grace_period' | 'revoked';
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}

export interface BackupSnapshot {
  id: string;
  createdAt: string;
  createdBy: string;
  trigger: 'manual' | 'scheduled_n8n' | 'pre_restore_safety';
  status: 'completed' | 'failed';
  sizeBytes: number;
  checksumSha256: string;
  encrypted: boolean;
  includesMediaManifest: boolean;
  recordCounts: {
    customers: number;
    campaigns: number;
    drafts: number;
    sendAttempts: number;
    feedbackResponses: number;
    suppressions: number;
    auditEvents: number;
  };
  snapshotJson: string;
  errorMessage: string | null;
}

export type AuditActorRole = WorkspaceRole | 'N8N_WORKER' | 'CUSTOMER_PUBLIC' | 'SYSTEM';

export type AuditCategory =
  | 'auth'
  | 'import'
  | 'research'
  | 'draft'
  | 'campaign'
  | 'feedback'
  | 'suppression'
  | 'team'
  | 'settings'
  | 'backup'
  | 'export';

export interface AuditEvent {
  id: string;
  at: string;
  actorName: string;
  actorRole: AuditActorRole;
  category: AuditCategory;
  action: string;
  targetId: string;
  summary: string;
}

export interface GeminiModelOption {
  id: string;
  label: string;
  tier: 'free_eligible' | 'paid_only';
  notes: string;
}

export interface AppSettings {
  environmentMode: 'LIVE_SUPABASE' | 'DEMO_LOCAL';
  testModeEnabled: boolean;
  productionSendingEnabled: boolean;
  adminTestEmail: string;
  activeGeminiModel: string;
  fallbackGeminiModel: string;
  blockPaidModelFallback: boolean;
  manualFallbackEnabled: boolean;
  dailyGeminiTokenBudget: number;
  tokensUsedToday: number;
  globalDailySendCap: number;
  maxAppRolling24hCap: number;
  v2GmailReplySyncEnabled: boolean;
  backupRetentionDays: number;
  scheduledBackupIntervalHours: number;
  localN8nOnline: boolean;
  lastScheduledBackupMissed: boolean;
  nextScheduledBackupAt: string;
  lastSheetSyncAt: string;
  customerFacingBrand: string;
  deploymentTarget: {
    frontend: string;
    backend: string;
    database: string;
    automation: string;
  };
}

export interface HubState {
  version: number;
  activeMemberId: string;
  members: WorkspaceMember[];
  customers: Customer[];
  researchResults: ResearchResult[];
  templates: TemplateVersion[];
  formVersion: FormVersion;
  mediaAssets: MediaAsset[];
  senderProfiles: SenderProfile[];
  campaigns: Campaign[];
  invitations: Invitation[];
  drafts: DraftVersion[];
  sendAttempts: SendAttempt[];
  feedbackResponses: FeedbackResponse[];
  backlogItems: BacklogItem[];
  suppressions: SuppressionRecord[];
  serviceTokens: ServiceToken[];
  backups: BackupSnapshot[];
  auditEvents: AuditEvent[];
  settings: AppSettings;
}

export interface HubMetrics {
  imported: number;
  eligible: number;
  excludedOrUnknown: number;
  researched: number;
  awaitingReview: number;
  approved: number;
  disapproved: number;
  queued: number;
  acceptedByGmail: number;
  failedSafe: number;
  deliveryUnknown: number;
  activeSuppressions: number;
  campaignOptOuts: number;
  optOutRate: number | null;
  totalFeedbackRecords: number;
  formResponses: number;
  emailReplies: number;
  uniqueLinkedResponders: number;
  uniqueResponseRate: number | null;
  responseRateDenominator: number;
  avgSatisfaction: number | null;
  ratedResponsesCount: number;
  unratedResponsesCount: number;
  openIssuesCount: number;
  ratingDistribution: { rating: number; count: number }[];
  categoryCounts: { label: string; count: number }[];
}
