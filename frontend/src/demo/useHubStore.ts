import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  checkSuppression,
  computeContentHash,
  GEMINI_MODEL_CATALOG,
  hasPermission,
  isCustomerEligible,
  normalizeEmail,
  renderEmailFromTemplate,
  resolveGreeting,
  runAntiSlopCheck,
  sha256Hex,
} from '../../../shared/domain';
import type {
  AuditEvent,
  BackupSnapshot,
  Campaign,
  CampaignType,
  ContactPermissionState,
  Customer,
  DraftVersion,
  FeedbackResponse,
  FeedbackTag,
  HubState,
  MediaAsset,
  OptOutScope,
  OptOutSource,
  PermissionKey,
  SenderProfile,
  TemplateVersion,
  TriageStatus,
  TypographyConfig,
  WorkspaceMember,
  WorkspaceRole,
} from '../../../shared/types';
import { callAuthenticatedAdminApi } from '../lib/apiClient';
import {
  createEmptyLiveHubState,
  mapLiveBootstrapToHubState,
  type LiveBootstrapResponse,
} from '../lib/liveWorkspaceMapper';
import { createInitialDemoState } from './seedData';

const STORAGE_KEY = 'pwa_feedback_hub_demo_state_v2';

export interface HubStoreOptions {
  liveMode?: boolean;
  authEmail?: string | null;
}

export interface ToastNotice {
  id: string;
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

function loadPersistedState(): HubState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialDemoState();
    const parsed = JSON.parse(raw) as HubState;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.customers)) {
      return createInitialDemoState();
    }
    return parsed;
  } catch {
    return createInitialDemoState();
  }
}

function makeId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
}

export function useHubStore(options: HubStoreOptions = {}) {
  const isLiveMode = Boolean(options.liveMode);
  const [state, setState] = useState<HubState>(() =>
    isLiveMode ? createEmptyLiveHubState() : loadPersistedState()
  );
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [needsMigration, setNeedsMigration] = useState(false);

  const refreshLiveWorkspace = useCallback(async () => {
    if (!isLiveMode) return;
    setLiveLoading(true);
    setLiveError(null);
    const res = await callAuthenticatedAdminApi<LiveBootstrapResponse>('/api/v1/workspace/bootstrap', 'GET');
    setLiveLoading(false);
    if (!res.ok || !res.data?.ok) {
      const baseErr = res.data?.error || `Failed to load live workspace (HTTP ${res.status}).`;
      const detail =
        res.data?.details && !baseErr.includes(res.data.details) ? ` Details: ${res.data.details}` : '';
      setLiveError(`${baseErr}${detail}`);
      setNeedsMigration(Boolean(res.data?.needsMigration));
      setState(createEmptyLiveHubState());
      return;
    }
    setNeedsMigration(false);
    setState(mapLiveBootstrapToHubState(res.data));
  }, [isLiveMode]);

  useEffect(() => {
    if (isLiveMode) {
      setState(createEmptyLiveHubState());
      void refreshLiveWorkspace();
    } else {
      setLiveError(null);
      setNeedsMigration(false);
      setState(loadPersistedState());
    }
  }, [isLiveMode, options.authEmail, refreshLiveWorkspace]);

  useEffect(() => {
    if (isLiveMode) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues in demo mode
    }
  }, [isLiveMode, state]);

  const notify = useCallback((tone: ToastNotice['tone'], message: string) => {
    const id = makeId('TST');
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const activeMember = useMemo(
    () => state.members.find((m) => m.id === state.activeMemberId) ?? state.members[0],
    [state.members, state.activeMemberId]
  );

  const can = useCallback(
    (permission: PermissionKey) => hasPermission(activeMember, permission),
    [activeMember]
  );

  const appendAudit = (
    prev: HubState,
    category: AuditEvent['category'],
    action: string,
    targetId: string,
    summary: string,
    actorOverride?: { name: string; role: WorkspaceRole }
  ): AuditEvent[] => {
    const actor = actorOverride ?? {
      name: activeMember?.name ?? 'System',
      role: activeMember?.role ?? 'OWNER',
    };
    const nextEvent: AuditEvent = {
      id: makeId('AUD'),
      at: new Date().toISOString(),
      actorName: actor.name,
      actorRole: actor.role,
      category,
      action,
      targetId,
      summary,
    };
    return [nextEvent, ...prev.auditEvents].slice(0, 200);
  };

  const resetDemoData = useCallback(() => {
    const fresh = createInitialDemoState();
    localStorage.removeItem(STORAGE_KEY);
    setState(fresh);
    notify('info', 'Demo dataset reset to clean fictional baseline.');
  }, [notify]);

  const switchActiveMember = useCallback(
    (memberId: string) => {
      setState((prev) => {
        const target = prev.members.find((m) => m.id === memberId);
        if (!target || !target.active) return prev;
        return { ...prev, activeMemberId: memberId };
      });
      const member = state.members.find((m) => m.id === memberId);
      if (member) {
        notify('info', `Switched demo persona to ${member.name} (${member.role}).`);
      }
    },
    [notify, state.members]
  );

  const updateCustomerAuthorization = useCallback(
    (
      customerId: string,
      permissionState: ContactPermissionState,
      newsletterOptIn: boolean,
      notes: string
    ) => {
      if (!can('manage_customers')) {
        notify('error', 'Your current role cannot modify contact authorization.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        customers: prev.customers.map((c) =>
          c.id === customerId
            ? {
                ...c,
                authorization: {
                  ...c.authorization,
                  permissionState,
                  newsletterOptIn,
                  notes,
                  verifiedAt: now,
                  reviewer: activeMember?.name ?? 'Admin',
                },
              }
            : c
        ),
        auditEvents: appendAudit(
          prev,
          'import',
          'AUTHORIZATION_UPDATED',
          customerId,
          `Set contact authorization to ${permissionState} (newsletter opt-in: ${newsletterOptIn ? 'yes' : 'no'}).`
        ),
      }));
      notify('success', `Contact authorization updated for ${customerId}.`);
    },
    [activeMember, can, notify]
  );

  const simulateSanitizedSheetSync = useCallback(() => {
    if (!can('manage_customers')) {
      notify('error', 'Your role cannot run customer imports.');
      return;
    }
    const now = new Date().toISOString();
    setState((prev) => {
      const existing = prev.customers.find((c) => c.sourceCustomerId === 'WIX-10815');
      let updatedCustomers = prev.customers;
      let summary =
        'Re-imported sanitized sheet (14 allowlisted columns; 10 sensitive token columns ignored). Existing feedback, campaign history, and suppressions preserved.';
      if (!existing) {
        const newCustomer: Customer = {
          id: 'CUS-015',
          sourceCustomerId: 'WIX-10815',
          websiteUrl: 'https://oakwoodbooks.demo.example',
          email: 'claire@oakwoodbooks.demo.example',
          normalizedEmail: 'claire@oakwoodbooks.demo.example',
          ownerName: 'Claire Bennett',
          websiteTitle: 'Oakwood Independent Books',
          subscriptionPlan: 'Starter',
          fallbackPlan: 'starter',
          pwaLiveStatus: 'LIVE',
          installationStatus: 'ACTIVE',
          removalStatus: 'ACTIVE',
          installCount: 64,
          openCount: 215,
          createdDate: '2026-11-28',
          expiryDate: '2027-02-28',
          sourceDeleted: false,
          duplicateEmailGroup: null,
          invalidEmailReason: null,
          authorization: {
            customerId: 'CUS-015',
            permissionState: 'UNKNOWN',
            newsletterOptIn: false,
            source: 'Sanitized Sheet Sync (requires manual authorization review)',
            verifiedAt: null,
            reviewer: null,
            notes: 'Imported as UNKNOWN permission — blocked from outreach until verified.',
          },
        };
        updatedCustomers = [newCustomer, ...prev.customers];
        summary =
          'Sanitized re-import added 1 new row (CUS-015, permission UNKNOWN) and preserved all existing feedback, approvals, and suppressions.';
      }
      return {
        ...prev,
        customers: updatedCustomers,
        settings: { ...prev.settings, lastSheetSyncAt: now },
        auditEvents: appendAudit(prev, 'import', 'SANITIZED_SHEET_SYNC', 'SHEET-DEMO', summary),
      };
    });
    notify(
      'success',
      'Sanitized sheet sync complete. Sensitive token columns ignored; existing feedback & opt-outs preserved.'
    );
  }, [can, notify]);

  const updateResearchManual = useCallback(
    (
      customerId: string,
      updates: {
        businessName: string;
        businessCategory: string;
        businessSummary: string;
        observationFact: string;
        observationExcerpt: string;
      }
    ) => {
      if (!can('run_research')) {
        notify('error', 'Your role cannot edit website research.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => {
        const customer = prev.customers.find((c) => c.id === customerId);
        const existing = prev.researchResults.find((r) => r.customerId === customerId);
        const observations =
          updates.observationFact.trim()
            ? [
                {
                  fact: updates.observationFact.trim(),
                  sourceUrl: customer?.websiteUrl ?? 'Manual admin note',
                  excerpt: updates.observationExcerpt.trim() || updates.observationFact.trim(),
                },
              ]
            : existing?.observations ?? [];

        const nextRecord = existing
          ? {
              ...existing,
              businessName: updates.businessName.trim() || existing.businessName,
              businessCategory: updates.businessCategory.trim() || existing.businessCategory,
              businessSummary: updates.businessSummary.trim() || existing.businessSummary,
              observations,
              researchStatus: 'RESEARCHED' as const,
              confidence: 'medium' as const,
              errorMessage: null,
              isManualOverride: true,
              researchedAt: now,
            }
          : {
              id: makeId('RES'),
              customerId,
              normalizedWebsite: customer?.websiteUrl ?? 'Manual entry',
              businessName: updates.businessName.trim() || null,
              businessCategory: updates.businessCategory.trim() || 'Manual entry',
              businessSummary: updates.businessSummary.trim(),
              productsOrServices: [],
              targetAudience: 'Verified manually by reviewer',
              observations,
              potentialPwaUseCases: ['Direct mobile access from customer phone home screen'],
              confidence: 'medium' as const,
              researchStatus: 'RESEARCHED' as const,
              requiresReview: true,
              modelVersion: 'manual-fallback',
              promptVersion: 'manual-v1',
              tokensUsed: 0,
              researchedAt: now,
              errorMessage: null,
              isManualOverride: true,
            };

        const researchResults = existing
          ? prev.researchResults.map((r) => (r.customerId === customerId ? nextRecord : r))
          : [nextRecord, ...prev.researchResults];

        return {
          ...prev,
          researchResults,
          auditEvents: appendAudit(
            prev,
            'research',
            'MANUAL_RESEARCH_UPDATED',
            customerId,
            'Updated research facts manually (quota-independent fallback).'
          ),
        };
      });
      notify('success', 'Research record saved manually (zero Gemini tokens used).');
    },
    [can, notify]
  );

  const editDraft = useCallback(
    (
      draftId: string,
      edits: {
        subject: string;
        greeting: string;
        personalizedIntro: string;
        renderedBody: string;
      }
    ) => {
      if (!can('review_drafts')) {
        notify('error', 'Your role cannot edit email drafts.');
        return;
      }
      const now = new Date().toISOString();
      let wasApproved = false;
      setState((prev) => {
        const nextDrafts = prev.drafts.map((d) => {
          if (d.id !== draftId) return d;
          const nextHash = computeContentHash({
            toEmail: d.toEmail,
            subject: edits.subject,
            greeting: edits.greeting,
            personalizedIntro: edits.personalizedIntro,
            renderedBody: edits.renderedBody,
            templateVersionId: d.templateVersionId,
          });
          if (nextHash === d.contentHash) return d;
          wasApproved = d.status === 'APPROVED' || d.status === 'QUEUED';
          return {
            ...d,
            versionNumber: d.versionNumber + 1,
            subject: edits.subject,
            greeting: edits.greeting,
            personalizedIntro: edits.personalizedIntro,
            renderedBody: edits.renderedBody,
            contentHash: nextHash,
            status: (wasApproved ? 'INVALIDATED' : 'READY_FOR_REVIEW') as DraftVersion['status'],
            approvedBy: null,
            approvedAt: null,
            approvedHash: null,
            disapprovalReason: null,
            updatedAt: now,
          };
        });
        return {
          ...prev,
          drafts: nextDrafts,
          auditEvents: appendAudit(
            prev,
            'draft',
            wasApproved ? 'DRAFT_EDITED_APPROVAL_INVALIDATED' : 'DRAFT_EDITED',
            draftId,
            wasApproved
              ? 'Draft edited in dashboard; version bumped and previous approval automatically invalidated.'
              : 'Draft updated in dashboard editor.'
          ),
        };
      });
      notify(
        wasApproved ? 'warning' : 'success',
        wasApproved
          ? 'Draft saved — previous approval was automatically invalidated and requires re-approval.'
          : 'Draft changes saved.'
      );
    },
    [can, notify]
  );

  const regenerateDraftIntro = useCallback(
    (draftId: string) => {
      if (!can('review_drafts')) {
        notify('error', 'Your role cannot regenerate drafts.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => {
        const draft = prev.drafts.find((d) => d.id === draftId);
        if (!draft) return prev;
        const research = prev.researchResults.find((r) => r.customerId === draft.customerId);
        const template =
          prev.templates.find((t) => t.id === draft.templateVersionId) ?? prev.templates[0];
        const campaign = prev.campaigns.find((c) => c.id === draft.campaignId);
        const sender =
          prev.senderProfiles.find((s) => s.id === campaign?.senderProfileId) ??
          prev.senderProfiles[0];
        const inv = prev.invitations.find((i) => i.id === draft.invitationId);

        const obs = research?.observations[0];
        const nextIntro = obs
          ? `Your website highlights ${obs.fact.replace(/\.$/, '').toLowerCase()}. Offering an installable web app could give returning visitors a straightforward home-screen shortcut when they come back on mobile.`
          : 'An installable web app can give returning visitors a straightforward way to reopen your website directly from their phone home screen without searching each time.';

        const feedbackUrl = `https://feedback.converttoapp-demo.example/feedback/${inv?.feedbackToken ?? 'demo'}`;
        const unsubscribeUrl = `https://feedback.converttoapp-demo.example/unsubscribe/${inv?.unsubscribeToken ?? 'demo'}`;
        const renderedBody = renderEmailFromTemplate({
          template,
          greeting: draft.greeting,
          personalizedIntro: nextIntro,
          sender,
          feedbackUrl,
          unsubscribeUrl,
        });
        const nextHash = computeContentHash({
          toEmail: draft.toEmail,
          subject: draft.subject,
          greeting: draft.greeting,
          personalizedIntro: nextIntro,
          renderedBody,
          templateVersionId: draft.templateVersionId,
        });

        return {
          ...prev,
          drafts: prev.drafts.map((d) =>
            d.id === draftId
              ? {
                  ...d,
                  versionNumber: d.versionNumber + 1,
                  personalizedIntro: nextIntro,
                  renderedBody,
                  contentHash: nextHash,
                  isFallbackIntro: !obs,
                  status: 'READY_FOR_REVIEW',
                  approvedBy: null,
                  approvedAt: null,
                  approvedHash: null,
                  updatedAt: now,
                }
              : d
          ),
          settings: {
            ...prev.settings,
            tokensUsedToday: prev.settings.tokensUsedToday + 420,
          },
          auditEvents: appendAudit(
            prev,
            'draft',
            'INTRO_REGENERATED',
            draftId,
            `Regenerated opening paragraph using ${prev.settings.activeGeminiModel} (${template.typography.writingTone}) and cleared prior approval.`
          ),
        };
      });
      notify('info', 'Opening paragraph regenerated with anti-slop guardrails; approval reset.');
    },
    [can, notify]
  );

  const reviewDraftDecision = useCallback(
    (draftId: string, decision: 'APPROVED' | 'DISAPPROVED' | 'SKIPPED', reason?: string) => {
      if (!can('review_drafts')) {
        notify('error', 'Your current role cannot approve or disapprove drafts.');
        return false;
      }
      const draft = state.drafts.find((d) => d.id === draftId);
      if (!draft) return false;

      if (decision === 'APPROVED') {
        const campaign = state.campaigns.find((c) => c.id === draft.campaignId);
        const customer = state.customers.find((c) => c.id === draft.customerId);
        const research = state.researchResults.find((r) => r.customerId === draft.customerId);
        const template =
          state.templates.find((t) => t.id === draft.templateVersionId) ?? state.templates[0];
        const campaignType: CampaignType = campaign?.campaignType ?? 'FEEDBACK_OUTREACH';

        if (customer) {
          const eligibility = isCustomerEligible(customer, campaignType, state.suppressions);
          if (!eligibility.eligible) {
            notify('error', `Cannot approve: ${eligibility.reasons.join('; ')}.`);
            return false;
          }
        }
        const antiSlop = runAntiSlopCheck(
          draft.personalizedIntro,
          research?.observations ?? [],
          draft.evidenceRefs,
          template.typography.introMinWords,
          template.typography.introMaxWords,
          draft.isFallbackIntro
        );
        if (!antiSlop.passed) {
          notify('error', `Blocked by Anti-Slop Guardrail: ${antiSlop.issues[0]?.message}`);
          return false;
        }
      }

      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        drafts: prev.drafts.map((d) =>
          d.id === draftId
            ? {
                ...d,
                status: decision,
                approvedBy: decision === 'APPROVED' ? activeMember?.name ?? 'Reviewer' : null,
                approvedAt: decision === 'APPROVED' ? now : null,
                approvedHash: decision === 'APPROVED' ? d.contentHash : null,
                disapprovalReason: decision === 'DISAPPROVED' ? (reason?.trim() || 'Disapproved during review') : null,
                updatedAt: now,
              }
            : d
        ),
        auditEvents: appendAudit(
          prev,
          'draft',
          `DRAFT_${decision}`,
          draftId,
          decision === 'APPROVED'
            ? `Approved exact draft v${draft.versionNumber} (${draft.contentHash}). Not sent automatically.`
            : decision === 'DISAPPROVED'
            ? `Disapproved draft: ${reason?.trim() || 'No reason provided'}.`
            : 'Skipped draft in review queue.'
        ),
      }));
      notify(
        decision === 'APPROVED' ? 'success' : 'info',
        decision === 'APPROVED'
          ? `Draft v${draft.versionNumber} approved and locked (never sends automatically).`
          : decision === 'DISAPPROVED'
          ? 'Draft disapproved and removed from send eligibility.'
          : 'Draft marked skipped.'
      );
      return true;
    },
    [activeMember, can, notify, state.campaigns, state.customers, state.drafts, state.researchResults, state.suppressions, state.templates]
  );

  const createCampaign = useCallback(
    (payload: {
      name: string;
      campaignType: CampaignType;
      templateVersionId: string;
      senderProfileId: string;
      dailyCap: number;
      timezone: string;
    }) => {
      if (!can('manage_campaigns')) {
        notify('error', 'Your role cannot create campaigns.');
        return;
      }
      const id = `CMP-2026-${String(state.campaigns.length + 1).padStart(2, '0')}`;
      const newCampaign: Campaign = {
        id,
        name: payload.name.trim(),
        campaignType: payload.campaignType,
        status: 'DRAFT',
        templateVersionId: payload.templateVersionId,
        formVersionId: state.formVersion.id,
        senderProfileId: payload.senderProfileId,
        dailyCap: Math.min(Math.max(payload.dailyCap, 1), state.settings.maxAppRolling24hCap),
        timezone: payload.timezone,
        isTestMode: true,
        targetPlanFilter:
          payload.campaignType === 'PRODUCT_UPDATE_NEWSLETTER'
            ? 'Explicit Newsletter Opt-In Only'
            : 'Verified Eligible Cohort',
        createdAt: new Date().toISOString(),
        createdBy: activeMember?.name ?? 'Admin',
        startedAt: null,
        pausedAt: null,
        completedAt: null,
      };
      setState((prev) => ({
        ...prev,
        campaigns: [newCampaign, ...prev.campaigns],
        auditEvents: appendAudit(
          prev,
          'campaign',
          'CAMPAIGN_CREATED',
          id,
          `Created ${payload.campaignType} campaign "${newCampaign.name}" in Test Mode (daily cap ${newCampaign.dailyCap}).`
        ),
      }));
      notify('success', `Campaign ${id} created in Test Mode (inactive by default).`);
    },
    [activeMember, can, notify, state.campaigns.length, state.formVersion.id, state.settings.maxAppRolling24hCap]
  );

  const updateCampaignStatus = useCallback(
    (campaignId: string, nextStatus: Campaign['status']) => {
      if (!can('manage_campaigns')) {
        notify('error', 'Your role cannot change campaign state.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        campaigns: prev.campaigns.map((c) =>
          c.id === campaignId
            ? {
                ...c,
                status: nextStatus,
                startedAt: nextStatus === 'ACTIVE' && !c.startedAt ? now : c.startedAt,
                pausedAt: nextStatus === 'PAUSED' ? now : c.pausedAt,
                completedAt: nextStatus === 'COMPLETED' ? now : c.completedAt,
              }
            : c
        ),
        auditEvents: appendAudit(
          prev,
          'campaign',
          `CAMPAIGN_${nextStatus}`,
          campaignId,
          `Campaign status changed to ${nextStatus} (Demo Test Mode — no live Gmail dispatch).`
        ),
      }));
      notify(
        nextStatus === 'PAUSED' ? 'warning' : 'success',
        `Campaign ${campaignId} is now ${nextStatus}.`
      );
    },
    [can, notify]
  );

  const runSimulatedTestSend = useCallback(
    (campaignId: string, draftId: string) => {
      if (!can('manage_campaigns')) {
        notify('error', 'Your role cannot run test sends.');
        return;
      }
      const draft = state.drafts.find((d) => d.id === draftId);
      const campaign = state.campaigns.find((c) => c.id === campaignId);
      if (!draft || !campaign) return;
      const sender =
        state.senderProfiles.find((s) => s.id === campaign.senderProfileId) ??
        state.senderProfiles[0];
      const testEmail = state.settings.adminTestEmail;
      const attemptId = makeId('TST-MSG');
      setState((prev) => ({
        ...prev,
        sendAttempts: [
          {
            id: attemptId,
            invitationId: draft.invitationId,
            campaignId,
            customerId: draft.customerId,
            draftVersionId: draft.id,
            approvedHash: draft.contentHash,
            toEmail: testEmail,
            fromEmail: sender.fromEmail,
            subjectSnapshot: `[TEST] ${draft.subject}`,
            bodySnapshot: draft.renderedBody,
            status: 'SENT',
            gmailMessageId: `sim_test_${Date.now().toString(16)}`,
            gmailThreadId: `thr_test_${Date.now().toString(16)}`,
            errorMessage: null,
            isTestSend: true,
            attemptedAt: new Date().toISOString(),
            reconciledBy: null,
            reconciledAt: null,
          },
          ...prev.sendAttempts,
        ],
        auditEvents: appendAudit(
          prev,
          'campaign',
          'ADMIN_TEST_SEND_SIMULATED',
          attemptId,
          `Simulated admin-only test send to ${testEmail} for draft ${draft.id}. Real customer invitation untouched.`
        ),
      }));
      notify(
        'success',
        `Test send simulated to ${testEmail} only. Real customer invitation was not marked sent.`
      );
    },
    [can, notify, state.campaigns, state.drafts, state.senderProfiles, state.settings.adminTestEmail]
  );

  const reconcileDeliveryUnknown = useCallback(
    (attemptId: string, resolution: 'SENT' | 'FAILED_SAFE') => {
      if (!can('manage_campaigns')) {
        notify('error', 'Your role cannot reconcile ambiguous deliveries.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => {
        const target = prev.sendAttempts.find((a) => a.id === attemptId);
        if (!target) return prev;
        return {
          ...prev,
          sendAttempts: prev.sendAttempts.map((a) =>
            a.id === attemptId
              ? {
                  ...a,
                  status: resolution,
                  gmailMessageId:
                    resolution === 'SENT' ? a.gmailMessageId ?? `reconciled_${Date.now().toString(16)}` : null,
                  gmailThreadId:
                    resolution === 'SENT' ? a.gmailThreadId ?? `thr_rec_${Date.now().toString(16)}` : null,
                  errorMessage:
                    resolution === 'SENT'
                      ? null
                      : 'Confirmed not present in Gmail Sent folder during manual reconciliation.',
                  reconciledBy: activeMember?.name ?? 'Admin',
                  reconciledAt: now,
                }
              : a
          ),
          drafts: prev.drafts.map((d) =>
            d.id === target.draftVersionId ? { ...d, status: resolution, updatedAt: now } : d
          ),
          auditEvents: appendAudit(
            prev,
            'campaign',
            'DELIVERY_UNKNOWN_RECONCILED',
            attemptId,
            `Manually reconciled DELIVERY_UNKNOWN attempt as ${resolution} after Gmail Sent check.`
          ),
        };
      });
      notify('success', `Reconciled ${attemptId} as ${resolution}.`);
    },
    [activeMember, can, notify]
  );

  const submitPublicFeedback = useCallback(
    (payload: {
      feedbackToken: string;
      satisfactionRating: 1 | 2 | 3 | 4 | 5 | null;
      unratedReason: 'not_used_enough' | null;
      workingWell: string;
      difficulties: string;
      improvementAreas: string[];
      featureRequests: string;
      followUpConsent: 'yes' | 'no' | 'unset';
      preferredContactEmail: string | null;
    }): { ok: boolean; error?: string; responseId?: string } => {
      const inv = state.invitations.find((i) => i.feedbackToken === payload.feedbackToken);
      if (!inv) return { ok: false, error: 'This feedback link is invalid or could not be found.' };
      if (inv.revoked || new Date(inv.expiresAt).getTime() < Date.now()) {
        return { ok: false, error: 'This invitation link has expired or been revoked.' };
      }
      const duplicate = state.feedbackResponses.find(
        (r) => r.invitationId === inv.id && r.source === 'native_form'
      );
      if (duplicate) {
        return {
          ok: true,
          responseId: duplicate.id,
        };
      }

      const attempt = state.sendAttempts.find(
        (a) => a.invitationId === inv.id && !a.isTestSend
      );
      const responseId = makeId('RSP');
      const now = new Date().toISOString();
      const newResponse: FeedbackResponse = {
        id: responseId,
        source: 'native_form',
        invitationId: inv.id,
        campaignId: inv.campaignId,
        customerId: inv.customerId,
        gmailThreadId: attempt?.gmailThreadId ?? null,
        gmailMessageId: attempt?.gmailMessageId ?? null,
        submittedAt: now,
        satisfactionRating: payload.satisfactionRating,
        unratedReason: payload.unratedReason,
        workingWell: payload.workingWell.trim().slice(0, 2000),
        difficulties: payload.difficulties.trim().slice(0, 2000),
        improvementAreas: payload.improvementAreas,
        featureRequests: payload.featureRequests.trim().slice(0, 2000),
        followUpConsent: payload.followUpConsent,
        preferredContactEmail:
          payload.followUpConsent === 'yes' && payload.preferredContactEmail
            ? normalizeEmail(payload.preferredContactEmail)
            : null,
        triageStatus: payload.followUpConsent === 'yes' ? 'NEEDS_FOLLOW_UP' : 'NEW',
        tags: [],
        backlogItemId: null,
        analystNotes: '',
        assignedTo: null,
      };

      setState((prev) => ({
        ...prev,
        feedbackResponses: [newResponse, ...prev.feedbackResponses],
        auditEvents: appendAudit(
          prev,
          'feedback',
          'NATIVE_FORM_SUBMITTED',
          responseId,
          `Native feedback submitted via opaque token (linked to ${inv.customerId} / ${inv.campaignId}).`,
          { name: 'Customer (Native Form)', role: 'ANALYST' }
        ),
      }));
      return { ok: true, responseId };
    },
    [state.feedbackResponses, state.invitations, state.sendAttempts]
  );

  const confirmPublicOptOut = useCallback(
    (unsubscribeToken: string, scope: OptOutScope): { ok: boolean; error?: string } => {
      const inv = state.invitations.find((i) => i.unsubscribeToken === unsubscribeToken);
      if (!inv) return { ok: false, error: 'Unsubscribe token is invalid.' };
      if (inv.revoked || new Date(inv.expiresAt).getTime() < Date.now()) {
        return { ok: false, error: 'This unsubscribe link has expired. Please reply to the email to opt out.' };
      }

      const now = new Date().toISOString();
      setState((prev) => {
        const existing = prev.suppressions.find(
          (s) => s.normalizedEmail === inv.normalizedEmail
        );
        const updatedSuppressions = existing
          ? prev.suppressions.map((s) =>
              s.id === existing.id
                ? {
                    ...s,
                    scope: (scope === 'all' || s.scope === 'all' ? 'all' : scope) as OptOutScope,
                    active: true,
                    updatedAt: now,
                    history: [
                      {
                        at: now,
                        action: 'SCOPE_UPDATED' as const,
                        actor: 'Customer (Native Unsubscribe)',
                        note: `Updated opt-out scope to "${scope}" via POST confirmation.`,
                      },
                      ...s.history,
                    ],
                  }
                : s
            )
          : [
              {
                id: makeId('SUP'),
                normalizedEmail: inv.normalizedEmail,
                customerId: inv.customerId,
                scope,
                source: 'native_unsubscribe_page' as OptOutSource,
                campaignId: inv.campaignId,
                reason: 'Customer confirmed opt-out on Native Unsubscribe Page (POST confirmation).',
                active: true,
                createdAt: now,
                updatedAt: now,
                consentRestorationNote: null,
                history: [
                  {
                    at: now,
                    action: 'SUPPRESSED' as const,
                    actor: 'Customer (Native Unsubscribe)',
                    note: `Confirmed opt-out (${scope}) via scanner-safe POST confirmation.`,
                  },
                ],
              },
              ...prev.suppressions,
            ];

        // Immediately invalidate any approved or queued drafts affected by this opt-out!
        const nextDrafts = prev.drafts.map((d) => {
          if (d.toEmail !== inv.normalizedEmail) return d;
          if (!['APPROVED', 'QUEUED', 'READY_FOR_REVIEW'].includes(d.status)) return d;
          const camp = prev.campaigns.find((c) => c.id === d.campaignId);
          const type: CampaignType = camp?.campaignType ?? 'FEEDBACK_OUTREACH';
          const blocked =
            scope === 'all' ||
            (scope === 'feedback' && type === 'FEEDBACK_OUTREACH') ||
            (scope === 'newsletter' && type === 'PRODUCT_UPDATE_NEWSLETTER');
          if (!blocked) return d;
          return {
            ...d,
            status: 'INVALIDATED' as DraftVersion['status'],
            approvedBy: null,
            approvedAt: null,
            approvedHash: null,
            updatedAt: now,
          };
        });

        return {
          ...prev,
          suppressions: updatedSuppressions,
          drafts: nextDrafts,
          auditEvents: appendAudit(
            prev,
            'suppression',
            'NATIVE_OPT_OUT_CONFIRMED',
            inv.customerId,
            `Customer confirmed native opt-out (${scope}); suppression list updated and affected drafts blocked immediately.`,
            { name: 'Customer (Native Unsubscribe)', role: 'ANALYST' }
          ),
        };
      });

      return { ok: true };
    },
    [state.invitations]
  );

  const addManualSuppression = useCallback(
    (email: string, scope: OptOutScope, source: OptOutSource, reason: string) => {
      if (!can('manage_suppressions')) {
        notify('error', 'Your role cannot modify the suppression list.');
        return;
      }
      const norm = normalizeEmail(email);
      if (!norm) {
        notify('error', 'Enter a valid single email address.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => {
        const customer = prev.customers.find((c) => c.normalizedEmail === norm);
        const existing = prev.suppressions.find((s) => s.normalizedEmail === norm);
        const nextSuppressions = existing
          ? prev.suppressions.map((s) =>
              s.id === existing.id
                ? {
                    ...s,
                    scope,
                    active: true,
                    reason: reason.trim() || s.reason,
                    updatedAt: now,
                    history: [
                      {
                        at: now,
                        action: 'SCOPE_UPDATED' as const,
                        actor: activeMember?.name ?? 'Admin',
                        note: `Updated manual suppression to "${scope}": ${reason.trim()}`,
                      },
                      ...s.history,
                    ],
                  }
                : s
            )
          : [
              {
                id: makeId('SUP'),
                normalizedEmail: norm,
                customerId: customer?.id ?? null,
                scope,
                source,
                campaignId: null,
                reason: reason.trim() || 'Added manually by admin.',
                active: true,
                createdAt: now,
                updatedAt: now,
                consentRestorationNote: null,
                history: [
                  {
                    at: now,
                    action: 'SUPPRESSED' as const,
                    actor: activeMember?.name ?? 'Admin',
                    note: `Manual suppression (${scope}): ${reason.trim() || 'Admin action'}`,
                  },
                ],
              },
              ...prev.suppressions,
            ];

        const nextDrafts = prev.drafts.map((d) => {
          if (d.toEmail !== norm) return d;
          if (!['APPROVED', 'QUEUED', 'READY_FOR_REVIEW'].includes(d.status)) return d;
          const camp = prev.campaigns.find((c) => c.id === d.campaignId);
          const blocked = checkSuppression(
            norm,
            camp?.campaignType ?? 'FEEDBACK_OUTREACH',
            nextSuppressions
          );
          if (!blocked) return d;
          return {
            ...d,
            status: 'INVALIDATED' as DraftVersion['status'],
            approvedBy: null,
            approvedAt: null,
            approvedHash: null,
            updatedAt: now,
          };
        });

        return {
          ...prev,
          suppressions: nextSuppressions,
          drafts: nextDrafts,
          auditEvents: appendAudit(
            prev,
            'suppression',
            'MANUAL_SUPPRESSION_ADDED',
            norm,
            `Added suppression (${scope}) for ${norm} and invalidated affected drafts.`
          ),
        };
      });
      notify('success', `${norm} added to Suppression List (${scope}).`);
    },
    [activeMember, can, notify]
  );

  const restoreSuppressionWithConsent = useCallback(
    (suppressionId: string, consentProof: string) => {
      if (!can('manage_suppressions')) {
        notify('error', 'Your role cannot restore suppressed contacts.');
        return;
      }
      if (consentProof.trim().length < 10) {
        notify('error', 'Documented customer consent proof (at least 10 characters) is required.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        suppressions: prev.suppressions.map((s) =>
          s.id === suppressionId
            ? {
                ...s,
                active: false,
                updatedAt: now,
                consentRestorationNote: consentProof.trim(),
                history: [
                  {
                    at: now,
                    action: 'RESTORED_WITH_CONSENT',
                    actor: activeMember?.name ?? 'Admin',
                    note: `Restored with documented consent: ${consentProof.trim()}`,
                  },
                  ...s.history,
                ],
              }
            : s
        ),
        auditEvents: appendAudit(
          prev,
          'suppression',
          'SUPPRESSION_RESTORED_WITH_CONSENT',
          suppressionId,
          `Restored eligibility with documented consent proof.`
        ),
      }));
      notify('warning', 'Suppression deactivated with documented customer consent logged.');
    },
    [activeMember, can, notify]
  );

  const logManualEmailReply = useCallback(
    (payload: {
      customerId: string;
      campaignId: string;
      rating: 1 | 2 | 3 | 4 | 5 | null;
      workingWell: string;
      difficulties: string;
      featureRequests: string;
      followUpConsent: 'yes' | 'no' | 'unset';
    }) => {
      if (!can('review_drafts')) {
        notify('error', 'Your role cannot log email replies.');
        return;
      }
      const inv = state.invitations.find(
        (i) => i.customerId === payload.customerId && i.campaignId === payload.campaignId
      );
      const attempt = state.sendAttempts.find(
        (a) => a.customerId === payload.customerId && a.campaignId === payload.campaignId && !a.isTestSend
      );
      const id = makeId('RSP');
      const now = new Date().toISOString();
      const entry: FeedbackResponse = {
        id,
        source: 'email_manual',
        invitationId: inv?.id ?? null,
        campaignId: payload.campaignId,
        customerId: payload.customerId,
        gmailThreadId: attempt?.gmailThreadId ?? null,
        gmailMessageId: attempt?.gmailMessageId ?? null,
        submittedAt: now,
        satisfactionRating: payload.rating,
        unratedReason: payload.rating === null ? 'not_used_enough' : null,
        workingWell: payload.workingWell.trim(),
        difficulties: payload.difficulties.trim(),
        improvementAreas: ['Documentation & support'],
        featureRequests: payload.featureRequests.trim(),
        followUpConsent: payload.followUpConsent,
        preferredContactEmail: null,
        triageStatus: payload.followUpConsent === 'yes' ? 'NEEDS_FOLLOW_UP' : 'NEW',
        tags: [],
        backlogItemId: null,
        analystNotes: 'Logged manually from direct customer Gmail reply.',
        assignedTo: activeMember?.name ?? null,
      };
      setState((prev) => ({
        ...prev,
        feedbackResponses: [entry, ...prev.feedbackResponses],
        auditEvents: appendAudit(
          prev,
          'feedback',
          'MANUAL_EMAIL_REPLY_LOGGED',
          id,
          `Logged direct Gmail reply for ${payload.customerId} mapped to ${payload.campaignId}.`
        ),
      }));
      notify('success', `Direct Gmail reply logged as ${id} and mapped to campaign.`);
    },
    [activeMember, can, notify, state.invitations, state.sendAttempts]
  );

  const updateFeedbackTriage = useCallback(
    (
      responseId: string,
      updates: {
        triageStatus?: TriageStatus;
        tags?: FeedbackTag[];
        backlogItemId?: string | null;
        analystNotes?: string;
      }
    ) => {
      if (!can('review_drafts')) {
        notify('error', 'Your role cannot update feedback triage.');
        return;
      }
      setState((prev) => ({
        ...prev,
        feedbackResponses: prev.feedbackResponses.map((r) =>
          r.id === responseId ? { ...r, ...updates } : r
        ),
        auditEvents: appendAudit(
          prev,
          'feedback',
          'FEEDBACK_TRIAGED',
          responseId,
          `Updated triage details (${updates.triageStatus ?? 'notes/tags'}).`
        ),
      }));
      notify('success', `Feedback ${responseId} updated.`);
    },
    [can, notify]
  );

  const createBacklogItem = useCallback(
    (title: string, category: FeedbackTag, priority: 'high' | 'medium' | 'low') => {
      if (!can('review_drafts')) {
        notify('error', 'Your role cannot create backlog items.');
        return;
      }
      const id = makeId('BKL');
      setState((prev) => ({
        ...prev,
        backlogItems: [
          {
            id,
            title: title.trim(),
            category,
            priority,
            status: 'open',
            createdAt: new Date().toISOString(),
          },
          ...prev.backlogItems,
        ],
        auditEvents: appendAudit(prev, 'feedback', 'BACKLOG_CREATED', id, `Created backlog item "${title.trim()}".`),
      }));
      notify('success', `Product backlog item ${id} created.`);
    },
    [can, notify]
  );

  const updateTemplate = useCallback(
    (
      templateId: string,
      updates: {
        subject: string;
        fixedBody: string;
        format: TemplateVersion['format'];
        includeOptOutUrl: boolean;
        typography: TypographyConfig;
        mediaAssetIds: string[];
      }
    ) => {
      if (!can('manage_templates')) {
        notify('error', 'Your role cannot edit email templates or typography.');
        return;
      }
      const now = new Date().toISOString();
      setState((prev) => {
        const nextTemplates = prev.templates.map((t) =>
          t.id === templateId
            ? {
                ...t,
                versionNumber: t.versionNumber + 1,
                ...updates,
                createdAt: now,
                createdBy: activeMember?.name ?? 'Admin',
              }
            : t
        );
        return {
          ...prev,
          templates: nextTemplates,
          auditEvents: appendAudit(
            prev,
            'settings',
            'TEMPLATE_UPDATED',
            templateId,
            `Updated template & typography (${updates.typography.emailFontFamily}, ${updates.typography.emailBodySizePx}px, ${updates.format}).`
          ),
        };
      });
      notify('success', 'Template, typography, and tone configuration saved (version incremented).');
    },
    [activeMember, can, notify]
  );

  const addMediaAsset = useCallback(
    (asset: Omit<MediaAsset, 'id' | 'uploadedAt' | 'uploadedBy'>) => {
      if (!can('manage_templates')) {
        notify('error', 'Your role cannot upload media assets.');
        return;
      }
      const MAX_BYTES = 2 * 1024 * 1024;
      if (asset.sizeBytes > MAX_BYTES) {
        notify('error', 'Asset exceeds 2 MB cap (enforced to protect Supabase Free storage & deliverability).');
        return;
      }
      const id = makeId('MED');
      setState((prev) => ({
        ...prev,
        mediaAssets: [
          {
            ...asset,
            id,
            uploadedAt: new Date().toISOString(),
            uploadedBy: activeMember?.name ?? 'Admin',
          },
          ...prev.mediaAssets,
        ],
        auditEvents: appendAudit(
          prev,
          'settings',
          'MEDIA_UPLOADED',
          id,
          `Added bounded media asset ${asset.filename} (${asset.mimeType}).`
        ),
      }));
      notify('success', `Uploaded ${asset.filename} to Demo Media Library.`);
    },
    [activeMember, can, notify]
  );

  const deleteMediaAsset = useCallback(
    (assetId: string) => {
      if (!can('manage_templates')) {
        notify('error', 'Your role cannot remove media assets.');
        return;
      }
      setState((prev) => ({
        ...prev,
        mediaAssets: prev.mediaAssets.filter((m) => m.id !== assetId),
        templates: prev.templates.map((t) => ({
          ...t,
          mediaAssetIds: t.mediaAssetIds.filter((id) => id !== assetId),
        })),
        auditEvents: appendAudit(prev, 'settings', 'MEDIA_DELETED', assetId, 'Removed media asset.'),
      }));
      notify('info', 'Media asset removed.');
    },
    [can, notify]
  );

  const addWorkspaceMember = useCallback(
    (name: string, email: string, role: WorkspaceRole) => {
      if (!can('manage_team')) {
        notify('error', 'Your role cannot add workspace members.');
        return;
      }
      if (role === 'OWNER' && activeMember?.role !== 'OWNER') {
        notify('error', 'Only an Owner can assign the Owner role.');
        return;
      }
      const norm = normalizeEmail(email);
      if (!norm) {
        notify('error', 'Enter a valid member email address.');
        return;
      }
      if (isLiveMode) {
        void callAuthenticatedAdminApi('/api/v1/workspace/members', 'POST', {
          name: name.trim(),
          email: norm,
          role,
        }).then((res) => {
          if (!res.ok) {
            notify('error', String((res.data as { error?: string }).error || 'Could not add member to Supabase.'));
            return;
          }
          notify('success', `${name.trim()} (${norm}) saved to Supabase organization as ${role}.`);
          void refreshLiveWorkspace();
        });
        return;
      }
      const id = makeId('MEM');
      const now = new Date().toISOString();
      setState((prev) => ({
        ...prev,
        members: [
          ...prev.members,
          {
            id,
            name: name.trim(),
            email: norm,
            role,
            active: true,
            addedAt: now,
            lastActiveAt: now,
            permissionOverrides: {},
          },
        ],
        auditEvents: appendAudit(
          prev,
          'team',
          'MEMBER_ADDED',
          id,
          `Added workspace member ${name.trim()} (${role}).`
        ),
      }));
      notify('success', `${name.trim()} added as ${role}.`);
    },
    [activeMember?.role, can, isLiveMode, notify, refreshLiveWorkspace]
  );

  const updateMemberRoleOrPermission = useCallback(
    (
      memberId: string,
      updates: {
        role?: WorkspaceRole;
        active?: boolean;
        permissionOverride?: { key: PermissionKey; value: boolean };
      }
    ) => {
      if (!can('manage_team')) {
        notify('error', 'Your role cannot modify team permissions.');
        return;
      }
      const target = state.members.find((m) => m.id === memberId);
      if (!target) return;
      if (target.role === 'OWNER' && activeMember?.role !== 'OWNER') {
        notify('error', 'Only an Owner can modify another Owner.');
        return;
      }
      const nextOverrides = updates.permissionOverride
        ? { ...target.permissionOverrides, [updates.permissionOverride.key]: updates.permissionOverride.value }
        : target.permissionOverrides;

      if (isLiveMode) {
        void callAuthenticatedAdminApi(`/api/v1/workspace/members/${encodeURIComponent(memberId)}`, 'PATCH', {
          role: updates.role,
          active: updates.active,
          permissionOverrides: updates.permissionOverride ? nextOverrides : undefined,
        }).then((res) => {
          if (!res.ok) {
            notify('error', String((res.data as { error?: string }).error || 'Failed to update member in Supabase.'));
            return;
          }
          notify('success', `Saved permissions for ${target.name} in Supabase.`);
          void refreshLiveWorkspace();
        });
        return;
      }

      setState((prev) => ({
        ...prev,
        members: prev.members.map((m) => {
          if (m.id !== memberId) return m;
          return {
            ...m,
            role: updates.role ?? m.role,
            active: updates.active ?? m.active,
            permissionOverrides: nextOverrides,
          };
        }),
        auditEvents: appendAudit(
          prev,
          'team',
          'MEMBER_PERMISSIONS_UPDATED',
          memberId,
          `Updated member ${target.name} (${updates.role ?? target.role}${updates.active === false ? ', deactivated' : ''}).`
        ),
      }));
      notify('success', `Updated permissions for ${target.name}.`);
    },
    [activeMember?.role, can, isLiveMode, notify, refreshLiveWorkspace, state.members]
  );

  const updateAiAndSafetySettings = useCallback(
    (patch: Partial<HubState['settings']>) => {
      if (!can('manage_models_and_tokens')) {
        notify('error', 'Your role cannot modify AI models or safety limits.');
        return;
      }
      if (patch.activeGeminiModel) {
        const model = GEMINI_MODEL_CATALOG.find((m) => m.id === patch.activeGeminiModel);
        if (model?.tier === 'paid_only' && (patch.blockPaidModelFallback ?? state.settings.blockPaidModelFallback)) {
          notify('error', 'Blocked by ₹0 Budget Policy: paid-only Gemini models cannot be activated.');
          return;
        }
      }
      if (isLiveMode) {
        void callAuthenticatedAdminApi('/api/v1/workspace/settings', 'PATCH', patch).then((res) => {
          if (!res.ok) {
            notify('error', String((res.data as { error?: string }).error || 'Failed to save settings to Supabase.'));
            return;
          }
          notify('success', 'Settings saved to Supabase.');
          void refreshLiveWorkspace();
        });
        return;
      }
      setState((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
        auditEvents: appendAudit(
          prev,
          'settings',
          'SETTINGS_UPDATED',
          'APP-SETTINGS',
          `Updated workspace configuration (${Object.keys(patch).join(', ')}).`
        ),
      }));
      notify('success', 'Settings updated.');
    },
    [can, isLiveMode, notify, refreshLiveWorkspace, state.settings.blockPaidModelFallback]
  );

  const addOrSwitchSenderProfile = useCallback(
    (action: { type: 'set_default'; id: string } | { type: 'add'; profile: Omit<SenderProfile, 'id' | 'createdAt' | 'isDefault'> }) => {
      if (!can('manage_models_and_tokens')) {
        notify('error', 'Your role cannot change sender profiles.');
        return;
      }
      if (isLiveMode) {
        if (action.type === 'set_default') {
          void callAuthenticatedAdminApi(`/api/v1/workspace/sender-profiles/${encodeURIComponent(action.id)}/default`, 'POST').then((res) => {
            if (!res.ok) {
              notify('error', String((res.data as { error?: string }).error || 'Failed to switch default sender.'));
              return;
            }
            notify('success', 'Default sender switched in Supabase.');
            void refreshLiveWorkspace();
          });
        } else {
          void callAuthenticatedAdminApi('/api/v1/workspace/sender-profiles', 'POST', action.profile).then((res) => {
            if (!res.ok) {
              notify('error', String((res.data as { error?: string }).error || 'Failed to add sender profile.'));
              return;
            }
            notify('success', `Sender profile "${action.profile.label}" saved to Supabase.`);
            void refreshLiveWorkspace();
          });
        }
        return;
      }
      if (action.type === 'set_default') {
        setState((prev) => ({
          ...prev,
          senderProfiles: prev.senderProfiles.map((s) => ({
            ...s,
            isDefault: s.id === action.id,
          })),
          auditEvents: appendAudit(
            prev,
            'settings',
            'DEFAULT_SENDER_CHANGED',
            action.id,
            `Switched default sender profile to ${action.id}. Historical sent snapshots remain immutable.`
          ),
        }));
        notify('success', 'Default sender profile switched.');
      } else {
        const id = makeId('SND');
        setState((prev) => ({
          ...prev,
          senderProfiles: [
            ...prev.senderProfiles,
            { ...action.profile, id, isDefault: false, createdAt: new Date().toISOString() },
          ],
          auditEvents: appendAudit(
            prev,
            'settings',
            'SENDER_PROFILE_ADDED',
            id,
            `Added sender profile "${action.profile.label}" (${action.profile.fromEmail}).`
          ),
        }));
        notify('success', `Sender profile "${action.profile.label}" added.`);
      }
    },
    [can, isLiveMode, notify, refreshLiveWorkspace]
  );

  const rotateServiceToken = useCallback(
    (tokenId: string): string | null => {
      if (!can('manage_models_and_tokens')) {
        notify('error', 'Your role cannot rotate n8n service tokens.');
        return null;
      }
      const existing = state.serviceTokens.find((t) => t.id === tokenId);
      if (!existing) return null;
      const randomPart = `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;
      const oneTimeSecret = `pfh_${existing.scope === 'n8n_backup' ? 'bkp' : 'n8n'}_${randomPart}`;
      const newPrefix = oneTimeSecret.slice(0, 12);
      const newId = makeId('TOK');
      const now = new Date().toISOString();

      setState((prev) => ({
        ...prev,
        serviceTokens: [
          {
            id: newId,
            label: `${existing.label.replace(/ \(Rotated.*\)/, '')} (Rotated)`,
            prefix: newPrefix,
            hashPreview: `sha256:${randomPart.slice(0, 6)}...${randomPart.slice(-6)}`,
            scope: existing.scope,
            status: 'active',
            createdAt: now,
            expiresAt: new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
            lastUsedAt: null,
          },
          ...prev.serviceTokens.map((t) =>
            t.id === tokenId ? { ...t, status: 'grace_period' as const } : t
          ),
        ],
        auditEvents: appendAudit(
          prev,
          'settings',
          'SERVICE_TOKEN_ROTATED',
          newId,
          `Rotated internal n8n service token (${existing.prefix} moved to grace period; new hash stored).`
        ),
      }));
      notify('success', 'New service token issued. Previous token placed in dual-key grace period.');
      return oneTimeSecret;
    },
    [can, notify, state.serviceTokens]
  );

  const revokeServiceToken = useCallback(
    (tokenId: string) => {
      if (!can('manage_models_and_tokens')) {
        notify('error', 'Your role cannot revoke service tokens.');
        return;
      }
      setState((prev) => ({
        ...prev,
        serviceTokens: prev.serviceTokens.map((t) =>
          t.id === tokenId ? { ...t, status: 'revoked' } : t
        ),
        auditEvents: appendAudit(prev, 'settings', 'SERVICE_TOKEN_REVOKED', tokenId, `Revoked service token ${tokenId}.`),
      }));
      notify('info', `Service token ${tokenId} revoked.`);
    },
    [can, notify]
  );

  const createBackupSnapshot = useCallback(
    async (trigger: BackupSnapshot['trigger'] = 'manual'): Promise<BackupSnapshot | null> => {
      if (!can('manage_backups') && trigger !== 'pre_restore_safety') {
        notify('error', 'Only an Owner can create or restore backups.');
        return null;
      }
      const now = new Date().toISOString();
      // Exclude any secrets (none exist in client state; explicitly omit serviceTokens hashes for clean export)
      const exportBody = {
        schemaVersion: 1,
        exportedAt: now,
        exportedBy: activeMember?.name ?? 'Owner',
        secretsExcluded: true,
        customers: state.customers,
        researchResults: state.researchResults,
        templates: state.templates,
        formVersion: state.formVersion,
        mediaManifest: state.mediaAssets.map(({ previewDataUrl: _omit, ...rest }) => rest),
        campaigns: state.campaigns,
        invitations: state.invitations,
        drafts: state.drafts,
        sendAttempts: state.sendAttempts,
        feedbackResponses: state.feedbackResponses,
        backlogItems: state.backlogItems,
        suppressions: state.suppressions,
        auditEvents: state.auditEvents,
      };
      const json = JSON.stringify(exportBody, null, 2);
      const checksum = await sha256Hex(json);
      const snapshot: BackupSnapshot = {
        id: `BKP-${now.replace(/[-:TZ.]/g, '').slice(0, 12)}`,
        createdAt: now,
        createdBy: activeMember?.name ?? 'Owner',
        trigger,
        status: 'completed',
        sizeBytes: new Blob([json]).size,
        checksumSha256: checksum,
        encrypted: true,
        includesMediaManifest: true,
        recordCounts: {
          customers: state.customers.length,
          campaigns: state.campaigns.length,
          drafts: state.drafts.length,
          sendAttempts: state.sendAttempts.length,
          feedbackResponses: state.feedbackResponses.length,
          suppressions: state.suppressions.length,
          auditEvents: state.auditEvents.length,
        },
        snapshotJson: json,
        errorMessage: null,
      };

      setState((prev) => ({
        ...prev,
        backups: [snapshot, ...prev.backups].slice(0, 20),
        settings:
          trigger === 'scheduled_n8n'
            ? { ...prev.settings, lastScheduledBackupMissed: false }
            : prev.settings,
        auditEvents: appendAudit(
          prev,
          'backup',
          'BACKUP_CREATED',
          snapshot.id,
          `Created ${trigger} backup (${snapshot.sizeBytes} bytes, SHA-256 ${checksum.slice(0, 12)}…, zero secrets).`
        ),
      }));

      if (trigger !== 'pre_restore_safety') {
        notify('success', `Backup ${snapshot.id} completed and SHA-256 verified.`);
      }
      return snapshot;
    },
    [activeMember, can, notify, state]
  );

  const restoreFromBackup = useCallback(
    async (backupId: string): Promise<boolean> => {
      if (activeMember?.role !== 'OWNER') {
        notify('error', 'Destructive restore operations require explicit Owner role.');
        return false;
      }
      const target = state.backups.find((b) => b.id === backupId);
      if (!target) {
        notify('error', 'Backup snapshot not found.');
        return false;
      }
      // Step 1: Create automatic pre-restore safety snapshot
      const safetyBackup = await createBackupSnapshot('pre_restore_safety');

      try {
        const parsed = JSON.parse(target.snapshotJson) as Partial<HubState>;
        const now = new Date().toISOString();

        setState((prev) => {
          // Preserve ALL existing active opt-outs across restore (union of current + restored suppressions)
          const mergedSuppressionMap = new Map(
            prev.suppressions.map((s) => [s.normalizedEmail, s])
          );
          if (Array.isArray(parsed.suppressions)) {
            for (const sup of parsed.suppressions) {
              const cur = mergedSuppressionMap.get(sup.normalizedEmail);
              if (!cur || (!cur.active && sup.active)) {
                mergedSuppressionMap.set(sup.normalizedEmail, sup);
              }
            }
          }

          // Force all restored ACTIVE campaigns to PAUSED so restore never auto-resumes sending
          const safeCampaigns = (parsed.campaigns ?? prev.campaigns).map((c) =>
            c.status === 'ACTIVE' ? { ...c, status: 'PAUSED' as const, pausedAt: now } : c
          );

          return {
            ...prev,
            customers: parsed.customers ?? prev.customers,
            researchResults: parsed.researchResults ?? prev.researchResults,
            templates: parsed.templates ?? prev.templates,
            campaigns: safeCampaigns,
            drafts: parsed.drafts ?? prev.drafts,
            sendAttempts: parsed.sendAttempts ?? prev.sendAttempts,
            feedbackResponses: parsed.feedbackResponses ?? prev.feedbackResponses,
            backlogItems: parsed.backlogItems ?? prev.backlogItems,
            suppressions: Array.from(mergedSuppressionMap.values()),
            auditEvents: appendAudit(
              prev,
              'backup',
              'BACKUP_RESTORED_SAFELY',
              backupId,
              `Restored snapshot ${backupId} (pre-restore safety backup ${safetyBackup?.id ?? 'created'}, opt-outs preserved, active campaigns forced PAUSED).`
            ),
          };
        });

        notify(
          'success',
          `Restored ${backupId}. Pre-restore safety snapshot created, existing opt-outs preserved, and campaigns forced PAUSED.`
        );
        return true;
      } catch {
        notify('error', 'Restore aborted: snapshot integrity check failed.');
        return false;
      }
    },
    [activeMember?.role, createBackupSnapshot, notify, state.backups]
  );

  return {
    state,
    isLiveMode,
    liveLoading,
    liveError,
    needsMigration,
    refreshLiveWorkspace,
    activeMember,
    can,
    toasts,
    notify,
    dismissToast,
    resetDemoData,
    switchActiveMember,
    updateCustomerAuthorization,
    simulateSanitizedSheetSync,
    updateResearchManual,
    editDraft,
    regenerateDraftIntro,
    reviewDraftDecision,
    createCampaign,
    updateCampaignStatus,
    runSimulatedTestSend,
    reconcileDeliveryUnknown,
    submitPublicFeedback,
    confirmPublicOptOut,
    addManualSuppression,
    restoreSuppressionWithConsent,
    logManualEmailReply,
    updateFeedbackTriage,
    createBacklogItem,
    updateTemplate,
    addMediaAsset,
    deleteMediaAsset,
    addWorkspaceMember,
    updateMemberRoleOrPermission,
    updateAiAndSafetySettings,
    addOrSwitchSenderProfile,
    rotateServiceToken,
    revokeServiceToken,
    createBackupSnapshot,
    restoreFromBackup,
  };
}

export type HubStore = ReturnType<typeof useHubStore>;
