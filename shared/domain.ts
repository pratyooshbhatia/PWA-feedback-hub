import type {
  AntiSlopIssue,
  AntiSlopReport,
  CampaignType,
  Customer,
  DraftVersion,
  EmailFontFamily,
  GeminiModelOption,
  HubMetrics,
  HubState,
  OptOutScope,
  PermissionKey,
  SenderProfile,
  SuppressionRecord,
  TemplateVersion,
  WebsiteObservation,
  WorkspaceMember,
  WorkspaceRole,
} from './types';

export const GEMINI_MODEL_CATALOG: GeminiModelOption[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Flash (gemini-4-hydrogen)',
    tier: 'free_eligible',
    notes: 'Default free-tier eligible Flash model for structured website research and 30–60 word openings.',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite (gemini-3.1-flash-lite)',
    tier: 'free_eligible',
    notes: 'Ultra-fast, lowest-token free-tier eligible Flash Lite fallback.',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Pro (gemini-4-neon) — Paid Key Required',
    tier: 'paid_only',
    notes: 'Blocked by ₹0 budget policy. Requires explicit owner approval and paid API tier.',
  },
];

export const ALLOWLISTED_SHEET_HEADERS = [
  'ID',
  'SiteURL',
  'siteOwnerEmail',
  'Owner',
  'title',
  'planName',
  'plan',
  'PWA LIVE',
  'App Installed',
  'App Removed',
  'appInstallsCount',
  'Appopenscount',
  'Created Date',
  'expiresOn',
] as const;

export const EXCLUDED_SENSITIVE_HEADERS = [
  'refresh_token',
  'access_token',
  'appInstance',
  'code',
  'purchaseHistoryData',
  'deviceData',
  'autoRenewalCancellationData',
  'appRemovalData',
  'manifest',
  'serviceWorker',
] as const;

export const ROLE_DEFAULT_PERMISSIONS: Record<WorkspaceRole, Record<PermissionKey, boolean>> = {
  OWNER: {
    view_pii: true,
    manage_customers: true,
    run_research: true,
    review_drafts: true,
    manage_campaigns: true,
    manage_templates: true,
    manage_suppressions: true,
    export_csv: true,
    manage_team: true,
    manage_models_and_tokens: true,
    manage_backups: true,
  },
  ADMIN: {
    view_pii: true,
    manage_customers: true,
    run_research: true,
    review_drafts: true,
    manage_campaigns: true,
    manage_templates: true,
    manage_suppressions: true,
    export_csv: true,
    manage_team: true,
    manage_models_and_tokens: true,
    manage_backups: false,
  },
  REVIEWER: {
    view_pii: true,
    manage_customers: false,
    run_research: true,
    review_drafts: true,
    manage_campaigns: false,
    manage_templates: false,
    manage_suppressions: true,
    export_csv: false,
    manage_team: false,
    manage_models_and_tokens: false,
    manage_backups: false,
  },
  ANALYST: {
    view_pii: false,
    manage_customers: false,
    run_research: false,
    review_drafts: false,
    manage_campaigns: false,
    manage_templates: false,
    manage_suppressions: false,
    export_csv: false,
    manage_team: false,
    manage_models_and_tokens: false,
    manage_backups: false,
  },
};

export function hasPermission(member: WorkspaceMember | undefined, permission: PermissionKey): boolean {
  if (!member || !member.active) return false;
  if (member.role === 'OWNER') return true;
  if (permission in member.permissionOverrides) {
    return Boolean(member.permissionOverrides[permission]);
  }
  return ROLE_DEFAULT_PERMISSIONS[member.role][permission];
}

export function maskEmailForRole(email: string | null, canViewPii: boolean): string {
  if (!email) return 'Missing email';
  if (canViewPii) return email;
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function normalizeEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  if (!trimmed || /[\r\n,;\s]/.test(trimmed)) return null;
  const parts = trimmed.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1] || !parts[1].includes('.')) return null;
  return trimmed;
}

const AMBIGUOUS_OWNER_TERMS = new Set([
  'admin',
  'administrator',
  'test',
  'testing',
  'owner',
  'user',
  'team',
  'support',
  'info',
  'hello',
  'contact',
  'sales',
  'none',
  'null',
  'n/a',
  'na',
  'unknown',
  'wix',
  'demo',
]);

function stripTeamSuffix(label: string): string {
  return label.replace(/\s+team$/i, '').trim();
}

function extractReadableDomainBrand(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.startsWith('http') ? url : `https://${url}`);
    let host = parsed.hostname.replace(/^www\./i, '');
    if (host.endsWith('.wixsite.com') || host.endsWith('.wixstudio.io')) {
      const pathSlug = parsed.pathname.split('/').filter(Boolean)[0];
      if (pathSlug && pathSlug.length >= 2) {
        return pathSlug
          .replace(/[-_]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase());
      }
      host = host.split('.')[0] ?? '';
    } else {
      host = host.split('.')[0] ?? '';
    }
    const clean = host.replace(/[-_]+/g, ' ').trim();
    if (!clean || AMBIGUOUS_OWNER_TERMS.has(clean.toLowerCase())) return null;
    return clean.replace(/\b\w/g, (c) => c.toUpperCase());
  } catch {
    return null;
  }
}

export interface GreetingResolution {
  greeting: string;
  source: DraftVersion['greetingSource'];
  warning: string | null;
}

const UUID_OR_HEX_ID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isOpaqueIdentifier(value: string | null | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (UUID_OR_HEX_ID_REGEX.test(trimmed)) return true;
  if (/^[0-9a-f]{20,}$/i.test(trimmed)) return true;
  if (/^[{[]/.test(trimmed)) return true;
  return false;
}

/**
 * Deterministic 4-step greeting resolution per specification Section 4.
 * Never invents human names, avoids "Team Team", avoids UUIDs and generic Wix suffixes.
 */
export function resolveGreeting(
  ownerName: string | null,
  researchedBusinessName: string | null,
  websiteTitle: string | null,
  websiteUrl: string | null
): GreetingResolution {
  const cleanTitle = (websiteTitle ?? '').replace(/\s*[|\-–]\s*Home$/i, '').trim();
  const validTitle =
    cleanTitle &&
    cleanTitle.length >= 2 &&
    !/^home$/i.test(cleanTitle) &&
    !/wix/i.test(cleanTitle) &&
    !isOpaqueIdentifier(cleanTitle)
      ? cleanTitle
      : null;

  const validResearched =
    researchedBusinessName &&
    researchedBusinessName.trim().length >= 2 &&
    !isOpaqueIdentifier(researchedBusinessName)
      ? researchedBusinessName.trim()
      : null;

  const cleanOwner = (ownerName ?? '').replace(/[\r\n]/g, ' ').trim();
  if (cleanOwner) {
    const lower = cleanOwner.toLowerCase();
    const looksSerialized =
      isOpaqueIdentifier(cleanOwner) || /[{}\[\]<>@:]/.test(cleanOwner) || /\d{3,}/.test(cleanOwner);
    const looksCompany = /\b(llc|inc|ltd|studio|store|shop|agency|co\.|company|bakery|fitness|clinic)\b/i.test(cleanOwner);
    const isAmbiguous = AMBIGUOUS_OWNER_TERMS.has(lower) || looksSerialized || cleanOwner.length < 2;

    if (!isAmbiguous && !looksCompany) {
      return {
        greeting: `Hi ${cleanOwner},`,
        source: 'owner_name',
        warning: null,
      };
    }

    const fallbackBusiness =
      validResearched ||
      validTitle ||
      extractReadableDomainBrand(websiteUrl);

    if (fallbackBusiness) {
      return {
        greeting: `Hi ${stripTeamSuffix(fallbackBusiness)} Team,`,
        source: validResearched ? 'research_business' : validTitle ? 'site_title' : 'domain_label',
        warning: `Owner value "${cleanOwner}" flagged as ambiguous or non-personal; resolved to business Team greeting.`,
      };
    }

    return {
      greeting: 'Hi there,',
      source: 'fallback_generic',
      warning: `Owner value "${cleanOwner}" flagged as ambiguous and no reliable business name was found.`,
    };
  }

  if (validResearched) {
    return {
      greeting: `Hi ${stripTeamSuffix(validResearched)} Team,`,
      source: 'research_business',
      warning: null,
    };
  }

  if (validTitle) {
    return {
      greeting: `Hi ${stripTeamSuffix(validTitle)} Team,`,
      source: 'site_title',
      warning: 'Resolved from website title (unverified by live fetch). Verify before approving.',
    };
  }

  const domainBrand = extractReadableDomainBrand(websiteUrl);
  if (domainBrand) {
    return {
      greeting: `Hi ${stripTeamSuffix(domainBrand)} Team,`,
      source: 'domain_label',
      warning: 'Resolved from domain label. Confirm business name before approving.',
    };
  }

  return {
    greeting: 'Hi there,',
    source: 'fallback_generic',
    warning: 'Missing personal name and reliable business name. Review greeting manually.',
  };
}

const BANNED_SLOP_PHRASES: { pattern: RegExp; reason: string }[] = [
  { pattern: /\b(game[- ]?changer|revolutionize|elevate|delve|synergy|seamless|cutting[- ]?edge|supercharge)\b/i, reason: 'Contains banned hype or buzzword.' },
  { pattern: /\b(stunning website|love your website|blown away|amazing brand|incredible site)\b/i, reason: 'Contains generic flattery.' },
  { pattern: /\b(personally visited|i visited your site|i tested your app|i browsed your)\b/i, reason: 'Do not claim a human personally visited or tested the site.' },
  { pattern: /\b(push notification|push notifications|offline mode|offline access|offline functionality)\b/i, reason: 'References temporarily unavailable PWA feature (push/offline).' },
  { pattern: /\b(boosted your sales|increased your revenue|your live pwa|your installs)\b/i, reason: 'Assumes unverified usage, live status, or sales results.' },
  { pattern: /https?:\/\/|www\./i, reason: 'Opening paragraph must not include URLs.' },
  { pattern: /^(hi|hello|hey|dear)\b/i, reason: 'Opening paragraph must not include a greeting.' },
  { pattern: /!/g, reason: 'Avoid exclamation marks in the personalized opening.' },
];

export function runAntiSlopCheck(
  intro: string,
  observations: WebsiteObservation[],
  evidenceRefs: number[],
  minWords = 30,
  maxWords = 60,
  isFallback = false
): AntiSlopReport {
  const issues: AntiSlopIssue[] = [];
  const trimmed = intro.trim();
  const words = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;

  if (!isFallback && (wordCount < minWords || wordCount > maxWords)) {
    issues.push({
      code: 'WORD_COUNT',
      severity: 'error',
      message: `Opening has ${wordCount} words; target range is ${minWords}–${maxWords} words.`,
    });
  }

  if (/\p{Extended_Pictographic}/u.test(trimmed)) {
    issues.push({
      code: 'NO_EMOJI',
      severity: 'error',
      message: 'Remove emojis from personalized opening.',
    });
  }

  for (const rule of BANNED_SLOP_PHRASES) {
    if (rule.pattern.test(trimmed)) {
      issues.push({
        code: 'BANNED_CONTENT',
        severity: 'error',
        message: rule.reason,
      });
    }
  }

  if (!isFallback) {
    const validRefs = evidenceRefs.filter((idx) => idx >= 0 && idx < observations.length);
    if (validRefs.length === 0) {
      issues.push({
        code: 'MISSING_EVIDENCE',
        severity: 'warning',
        message: 'No verified website observation linked. Confirm factual accuracy or use a neutral fallback.',
      });
    }
  } else {
    issues.push({
      code: 'FALLBACK_INTRO',
      severity: 'warning',
      message: 'Neutral fallback opening in use due to limited website evidence. Manual check recommended.',
    });
  }

  const hasError = issues.some((i) => i.severity === 'error');
  return {
    passed: !hasError,
    wordCount,
    issues,
  };
}

export function computeContentHash(parts: {
  toEmail: string;
  subject: string;
  greeting: string;
  personalizedIntro: string;
  renderedBody: string;
  templateVersionId: string;
}): string {
  const payload = JSON.stringify(parts);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `vhash_${hex1}${hex2}`;
}

export function renderEmailFromTemplate(params: {
  template: TemplateVersion;
  greeting: string;
  personalizedIntro: string;
  sender: SenderProfile;
  feedbackUrl: string;
  unsubscribeUrl: string;
}): string {
  const { template, greeting, personalizedIntro, sender, feedbackUrl, unsubscribeUrl } = params;
  let body = template.fixedBody
    .replaceAll('{{greeting}}', greeting)
    .replaceAll('{{personalized_intro}}', personalizedIntro)
    .replaceAll('{{feedback_url}}', feedbackUrl)
    .replaceAll('{{signature}}', sender.signature);

  if (template.includeOptOutUrl) {
    body = body.replaceAll(
      '{{opt_out_line}}',
      `If you'd prefer not to receive future emails from us, reply to let us know or manage preferences here:\n${unsubscribeUrl}`
    );
  } else {
    body = body.replaceAll(
      '{{opt_out_line}}',
      `If you'd prefer not to receive future emails from us, simply reply and let us know.`
    );
  }

  return body.replace(/\{\{[^}]+\}\}/g, '').trim();
}

export function checkSuppression(
  normalizedEmail: string | null,
  campaignType: CampaignType,
  suppressions: SuppressionRecord[]
): SuppressionRecord | null {
  if (!normalizedEmail) return null;
  const match = suppressions.find(
    (s) =>
      s.active &&
      s.normalizedEmail === normalizedEmail &&
      (s.scope === 'all' ||
        (campaignType === 'FEEDBACK_OUTREACH' && s.scope === 'feedback') ||
        (campaignType === 'PRODUCT_UPDATE_NEWSLETTER' && s.scope === 'newsletter'))
  );
  return match ?? null;
}

/**
 * Returns true when an expiry date string (YYYY-MM-DD or ISO timestamp) is strictly before today (UTC).
 */
export function isSubscriptionExpired(expiryDate: string | null | undefined, now: Date = new Date()): boolean {
  if (!expiryDate) return false;
  const trimmed = expiryDate.trim();
  if (!trimmed) return false;
  const isoMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  let parsedMs: number;
  if (isoMatch) {
    parsedMs = Date.parse(`${isoMatch[1]}T23:59:59.999Z`);
  } else {
    parsedMs = Date.parse(trimmed);
  }
  if (!Number.isFinite(parsedMs)) return false;
  const startOfTodayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return parsedMs < startOfTodayUtc;
}

export function isCustomerEligible(
  customer: Customer,
  campaignType: CampaignType,
  suppressions: SuppressionRecord[]
): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (customer.sourceDeleted) reasons.push('Removed from source sheet');
  if (!customer.normalizedEmail || customer.invalidEmailReason) {
    reasons.push(customer.invalidEmailReason ?? 'Invalid or missing email');
  }
  if (customer.installationStatus === 'REMOVED' || customer.removalStatus === 'REMOVED') {
    reasons.push('App marked as Removed');
  }
  if (customer.installationStatus === 'UNKNOWN') {
    reasons.push('Installation status Unknown');
  }
  if (isSubscriptionExpired(customer.expiryDate)) {
    reasons.push(`Subscription expired (${customer.expiryDate})`);
  }
  if (
    customer.authorization.permissionState === 'UNKNOWN' ||
    customer.authorization.permissionState === 'DENIED'
  ) {
    reasons.push(`Contact authorization is ${customer.authorization.permissionState}`);
  }
  if (campaignType === 'PRODUCT_UPDATE_NEWSLETTER' && !customer.authorization.newsletterOptIn) {
    reasons.push('Missing explicit newsletter opt-in');
  }
  const sup = checkSuppression(customer.normalizedEmail, campaignType, suppressions);
  if (sup) {
    reasons.push(`Suppressed (${sup.scope})`);
  }
  return { eligible: reasons.length === 0, reasons };
}

export function getFontCssStack(font: EmailFontFamily): string {
  switch (font) {
    case 'public-sans':
      return '"Public Sans", -apple-system, BlinkMacSystemFont, sans-serif';
    case 'georgia-serif':
      return 'Georgia, "Times New Roman", serif';
    case 'ibm-mono':
      return '"IBM Plex Mono", ui-monospace, monospace';
    default:
      return '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  }
}

/**
 * Formula-injection safe CSV cell escaping per specification Section 8 & 12.
 */
export function sanitizeCsvCell(raw: unknown): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const needsFormulaGuard = /^[=+\-@\t\r]/.test(str);
  const safe = needsFormulaGuard ? `'${str}` : str;
  const escaped = safe.replaceAll('"', '""');
  return `"${escaped}"`;
}

export function buildSafeCsv(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(',');
  const bodyLines = rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(','));
  return [headerLine, ...bodyLines].join('\r\n');
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function sha256Hex(input: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest('SHA-256', encoded);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback when Web Crypto subtle is unavailable
  return computeContentHash({
    toEmail: 'backup',
    subject: 'sha',
    greeting: '',
    personalizedIntro: '',
    renderedBody: input,
    templateVersionId: 'fallback',
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Reconciles all dashboard metrics directly from real state arrays per Section 8 Metric Definitions.
 */
export function computeHubMetrics(state: HubState, campaignIdFilter: string): HubMetrics {
  const isAll = !campaignIdFilter || campaignIdFilter === 'ALL';
  const drafts = isAll
    ? state.drafts
    : state.drafts.filter((d) => d.campaignId === campaignIdFilter);
  const attempts = isAll
    ? state.sendAttempts.filter((a) => !a.isTestSend)
    : state.sendAttempts.filter((a) => !a.isTestSend && a.campaignId === campaignIdFilter);
  const responses = isAll
    ? state.feedbackResponses
    : state.feedbackResponses.filter((r) => r.campaignId === campaignIdFilter);
  const activeCampaign = isAll
    ? null
    : state.campaigns.find((c) => c.id === campaignIdFilter) ?? null;
  const campaignType: CampaignType = activeCampaign?.campaignType ?? 'FEEDBACK_OUTREACH';

  let eligible = 0;
  let excludedOrUnknown = 0;
  for (const c of state.customers) {
    const check = isCustomerEligible(c, campaignType, state.suppressions);
    if (check.eligible) eligible++;
    else excludedOrUnknown++;
  }

  const researched = state.researchResults.filter((r) => r.researchStatus === 'RESEARCHED').length;
  const awaitingReview = drafts.filter((d) => d.status === 'READY_FOR_REVIEW' || d.status === 'INVALIDATED').length;
  const approved = drafts.filter((d) => d.status === 'APPROVED').length;
  const disapproved = drafts.filter((d) => d.status === 'DISAPPROVED').length;
  const queued = drafts.filter((d) => d.status === 'QUEUED' || d.status === 'SENDING').length;

  const sentAttempts = attempts.filter((a) => a.status === 'SENT');
  const acceptedInvitationIds = new Set(sentAttempts.map((a) => a.invitationId));
  const acceptedByGmail = acceptedInvitationIds.size;
  const failedSafe = attempts.filter((a) => a.status === 'FAILED_SAFE').length;
  const deliveryUnknown = attempts.filter((a) => a.status === 'DELIVERY_UNKNOWN').length;

  const activeSuppressions = state.suppressions.filter((s) => s.active).length;
  const campaignOptOutSet = new Set(
    state.suppressions
      .filter((s) => s.active && (isAll ? Boolean(s.campaignId) : s.campaignId === campaignIdFilter))
      .map((s) => s.normalizedEmail)
  );
  const campaignOptOuts = campaignOptOutSet.size;
  const optOutRate = acceptedByGmail > 0 ? (campaignOptOuts / acceptedByGmail) * 100 : null;

  const linkedResponderInvitationIds = new Set(
    responses
      .filter((r) => r.invitationId && acceptedInvitationIds.has(r.invitationId))
      .map((r) => r.invitationId as string)
  );
  const uniqueLinkedResponders = linkedResponderInvitationIds.size;
  const uniqueResponseRate =
    acceptedByGmail > 0 ? (uniqueLinkedResponders / acceptedByGmail) * 100 : null;

  const rated = responses.filter((r) => typeof r.satisfactionRating === 'number');
  const unratedResponsesCount = responses.filter((r) => r.satisfactionRating === null).length;
  const avgSatisfaction =
    rated.length > 0
      ? rated.reduce((sum, r) => sum + (r.satisfactionRating ?? 0), 0) / rated.length
      : null;

  const ratingDistribution = [5, 4, 3, 2, 1].map((rating) => ({
    rating,
    count: rated.filter((r) => r.satisfactionRating === rating).length,
  }));

  const categoryMap = new Map<string, number>();
  for (const r of responses) {
    const uniqueAreas = new Set(r.improvementAreas);
    for (const area of uniqueAreas) {
      categoryMap.set(area, (categoryMap.get(area) ?? 0) + 1);
    }
  }
  const categoryCounts = Array.from(categoryMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);

  const openIssuesCount = responses.filter(
    (r) => r.triageStatus === 'NEW' || r.triageStatus === 'NEEDS_FOLLOW_UP'
  ).length;

  return {
    imported: state.customers.length,
    eligible,
    excludedOrUnknown,
    researched,
    awaitingReview,
    approved,
    disapproved,
    queued,
    acceptedByGmail,
    failedSafe,
    deliveryUnknown,
    activeSuppressions,
    campaignOptOuts,
    optOutRate,
    totalFeedbackRecords: responses.length,
    formResponses: responses.filter((r) => r.source === 'native_form').length,
    emailReplies: responses.filter((r) => r.source !== 'native_form').length,
    uniqueLinkedResponders,
    uniqueResponseRate,
    responseRateDenominator: acceptedByGmail,
    avgSatisfaction,
    ratedResponsesCount: rated.length,
    unratedResponsesCount,
    openIssuesCount,
    ratingDistribution,
    categoryCounts,
  };
}

export function getOptOutScopeLabel(scope: OptOutScope): string {
  switch (scope) {
    case 'all':
      return 'All communications';
    case 'feedback':
      return 'Feedback outreach';
    case 'newsletter':
      return 'Product newsletters';
  }
}
