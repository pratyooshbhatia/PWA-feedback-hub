import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GEMINI_MODEL_CATALOG,
  hasPermission,
  isCustomerEligible,
  normalizeEmail,
  renderEmailFromTemplate,
  runAntiSlopCheck,
} from '../../../shared/domain';
import type {
  BackupSnapshot,
  Campaign,
  CampaignType,
  ContactPermissionState,
  FeedbackTag,
  HubState,
  MediaAsset,
  OptOutScope,
  OptOutSource,
  PermissionKey,
  SenderProfile,
  ServiceTokenScope,
  TemplateVersion,
  TriageStatus,
  TypographyConfig,
  WorkspaceRole,
} from '../../../shared/types';
import { callAuthenticatedAdminApi } from '../lib/apiClient';
import {
  createEmptyLiveHubState,
  mapLiveBootstrapToHubState,
  type LiveBootstrapResponse,
  type ServerEnvStatus,
} from '../lib/liveWorkspaceMapper';

export interface HubStoreOptions {
  liveMode?: boolean;
  authEmail?: string | null;
}

export interface ToastNotice {
  id: string;
  tone: 'success' | 'warning' | 'error' | 'info';
  message: string;
}

const DEFAULT_SERVER_ENV: ServerEnvStatus = {
  productionSendingEnabled: false,
  testModeDefault: false,
  geminiConfigured: false,
  sanitizedSheetConfigured: false,
  n8nBridgeConfigured: false,
};

function makeToastId(): string {
  return `TST-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

export function useHubStore(options: HubStoreOptions = {}) {
  const isLiveMode = Boolean(options.liveMode);
  const [state, setState] = useState<HubState>(() => createEmptyLiveHubState());
  const [serverEnv, setServerEnv] = useState<ServerEnvStatus>(DEFAULT_SERVER_ENV);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [needsMigration, setNeedsMigration] = useState(false);
  const [localSnapshotCache, setLocalSnapshotCache] = useState<Record<string, string>>({});

  const notify = useCallback((tone: ToastNotice['tone'], message: string) => {
    const id = makeToastId();
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const logClientAction = useCallback(
    async (
      action:
        | 'ADMIN_SIGNED_IN'
        | 'ADMIN_SIGNED_OUT'
        | 'DATA_EXPORTED'
        | 'AUDIT_LOG_EXPORTED'
        | 'DRAFT_COPIED_TO_CLIPBOARD'
        | 'WORKSPACE_SYNC_REQUESTED'
        | 'PUBLIC_PREVIEW_OPENED',
      entityType: string,
      entityId: string,
      details: string
    ) => {
      if (!isLiveMode) return;
      try {
        await callAuthenticatedAdminApi('/api/v1/audit-events/client', 'POST', {
          action,
          entityType,
          entityId,
          details,
        });
      } catch {
        // Non-blocking audit logging
      }
    },
    [isLiveMode]
  );

  const refreshLiveWorkspace = useCallback(
    async (showToast = false) => {
      if (!isLiveMode) return;
      if (showToast) {
        void logClientAction(
          'WORKSPACE_SYNC_REQUESTED',
          'workspace',
          'bootstrap',
          'Triggered manual live database sync from header toolbar.'
        );
      }
      setLiveLoading(true);
      setLiveError(null);
      const res = await callAuthenticatedAdminApi<LiveBootstrapResponse>('/api/v1/workspace/bootstrap', 'GET');
      setLiveLoading(false);
      if (!res.ok || !res.data?.ok) {
        const baseErr = res.data?.error || `Failed to load live workspace (HTTP ${res.status}).`;
        const detail =
          res.data?.details && !baseErr.includes(res.data.details) ? ` Details: ${res.data.details}` : '';
        const fullErr = `${baseErr}${detail}`;
        setLiveError(fullErr);
        setNeedsMigration(Boolean(res.data?.needsMigration));
        setState(createEmptyLiveHubState());
        if (showToast) notify('error', fullErr);
        return;
      }
      setNeedsMigration(false);
      if (res.data.serverEnv) {
        setServerEnv(res.data.serverEnv);
      }
      const mapped = mapLiveBootstrapToHubState(res.data);
      setState((prev) => ({
        ...mapped,
        backups: mapped.backups.map((b) => ({
          ...b,
          snapshotJson: localSnapshotCache[b.id] ?? prev.backups.find((pb) => pb.id === b.id)?.snapshotJson ?? b.snapshotJson,
        })),
      }));
      if (showToast) {
        notify('success', `Synced live workspace (${mapped.customers.length} customers, ${mapped.campaigns.length} campaigns).`);
      }
    },
    [isLiveMode, localSnapshotCache, logClientAction, notify]
  );

  useEffect(() => {
    if (isLiveMode) {
      setState(createEmptyLiveHubState());
      if (options.authEmail && typeof window !== 'undefined') {
        const key = `pwa_hub_signin_logged:${options.authEmail.toLowerCase()}`;
        if (!window.sessionStorage.getItem(key)) {
          window.sessionStorage.setItem(key, new Date().toISOString());
          void logClientAction(
            'ADMIN_SIGNED_IN',
            'auth_session',
            options.authEmail.toLowerCase(),
            `Signed in to live workspace (${window.location.origin}).`
          );
        }
      }
      void refreshLiveWorkspace();
    } else {
      setLiveError(null);
      setNeedsMigration(false);
      setState(createEmptyLiveHubState());
    }
  }, [isLiveMode, logClientAction, options.authEmail, refreshLiveWorkspace]);

  const activeMember = useMemo(
    () => state.members.find((m) => m.id === state.activeMemberId) ?? state.members[0],
    [state.members, state.activeMemberId]
  );

  const can = useCallback(
    (permission: PermissionKey) => hasPermission(activeMember, permission),
    [activeMember]
  );

  const addCustomer = useCallback(
    async (payload: {
      websiteTitle: string;
      websiteUrl: string;
      email: string;
      ownerName: string;
      subscriptionPlan: string;
      sourceCustomerId?: string;
      permissionState: ContactPermissionState;
      newsletterOptIn: boolean;
      notes: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!can('manage_customers')) {
        const msg = 'Your role cannot add customers.';
        notify('error', msg);
        return { ok: false, error: msg };
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/customers', 'POST', payload);
      if (!res.ok) {
        const msg = res.data?.error || `Could not add customer (HTTP ${res.status || 'network error'}).`;
        notify('error', msg);
        return { ok: false, error: msg };
      }
      notify('success', `Customer "${payload.websiteTitle || payload.email}" saved to Supabase.`);
      await refreshLiveWorkspace();
      return { ok: true };
    },
    [can, notify, refreshLiveWorkspace]
  );

  const deleteCustomer = useCallback(
    async (customerId: string): Promise<boolean> => {
      if (!can('manage_customers')) {
        notify('error', 'Your role cannot delete customer records.');
        return false;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/customers/${encodeURIComponent(customerId)}`,
        'DELETE'
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Could not delete customer record.');
        return false;
      }
      notify('success', `Deleted customer record ${customerId}.`);
      await refreshLiveWorkspace();
      return true;
    },
    [can, notify, refreshLiveWorkspace]
  );

  const bulkDeleteCustomers = useCallback(
    async (customerIds: string[]): Promise<boolean> => {
      if (!can('manage_customers')) {
        notify('error', 'Your role cannot delete customer records.');
        return false;
      }
      if (customerIds.length === 0) return false;
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; deletedCount?: number; error?: string }>(
        '/api/v1/customers/bulk-delete',
        'POST',
        { ids: customerIds }
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Bulk delete failed.');
        return false;
      }
      notify('success', `Deleted ${res.data?.deletedCount ?? customerIds.length} customer record(s).`);
      await refreshLiveWorkspace();
      return true;
    },
    [can, notify, refreshLiveWorkspace]
  );

  const deduplicateCustomers = useCallback(async (): Promise<boolean> => {
    if (!can('manage_customers')) {
      notify('error', 'Your role cannot deduplicate customers.');
      return false;
    }
    const res = await callAuthenticatedAdminApi<{
      ok?: boolean;
      removedCount?: number;
      duplicateGroupsCleaned?: number;
      error?: string;
    }>('/api/v1/customers/deduplicate', 'POST', {});
    if (!res.ok) {
      notify('error', res.data?.error || 'Duplicate removal failed.');
      return false;
    }
    const removed = res.data?.removedCount ?? 0;
    if (removed === 0) {
      notify('info', 'No duplicate customer records were found.');
    } else {
      notify(
        'success',
        `Removed ${removed} duplicate customer record${removed === 1 ? '' : 's'} (kept the most complete record in each group).`
      );
    }
    await refreshLiveWorkspace();
    return true;
  }, [can, notify, refreshLiveWorkspace]);

  const updateCustomerAuthorization = useCallback(
    async (
      customerId: string,
      permissionState: ContactPermissionState,
      newsletterOptIn: boolean,
      notes: string
    ): Promise<boolean> => {
      if (!can('manage_customers')) {
        notify('error', 'Your current role cannot modify contact authorization.');
        return false;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/customers/${encodeURIComponent(customerId)}/authorization`,
        'PATCH',
        { permissionState, newsletterOptIn, notes }
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to update contact authorization in Supabase.');
        return false;
      }
      notify('success', `Contact authorization saved for ${customerId}.`);
      await refreshLiveWorkspace();
      return true;
    },
    [can, notify, refreshLiveWorkspace]
  );

  const syncSanitizedSheet = useCallback(
    async (range = 'A1:AZ5000'): Promise<boolean> => {
      if (!can('manage_customers')) {
        notify('error', 'Your role cannot run customer imports.');
        return false;
      }
      const res = await callAuthenticatedAdminApi<{
        ok?: boolean;
        error?: string;
        upserted?: number;
        markedSourceDeleted?: number;
        ignoredSensitiveColumns?: string[];
      }>('/api/v1/sheets/sync', 'POST', { range });
      if (!res.ok) {
        notify('error', res.data?.error || 'Sanitized Google Sheet sync failed.');
        return false;
      }
      notify(
        'success',
        `Sheet sync complete: ${res.data?.upserted ?? 0} row(s) synced, ${res.data?.ignoredSensitiveColumns?.length ?? 0} sensitive column(s) stripped.`
      );
      await refreshLiveWorkspace();
      return true;
    },
    [can, notify, refreshLiveWorkspace]
  );

  const runLiveWebsiteResearch = useCallback(
    async (customerIds: string[]): Promise<void> => {
      if (!can('run_research')) {
        notify('error', 'Your role cannot run website research.');
        return;
      }
      const targets = state.customers.filter((c) => customerIds.includes(c.id) && c.websiteUrl);
      if (targets.length === 0) {
        notify('warning', 'Select at least one customer with a valid website URL.');
        return;
      }
      notify('info', `Running live website research for ${targets.length} site(s)…`);
      let succeeded = 0;
      let failed = 0;
      for (const customer of targets) {
        const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/research/run', 'POST', {
          customerId: customer.id,
          websiteUrl: customer.websiteUrl,
          ownerName: customer.ownerName,
          websiteTitle: customer.websiteTitle,
          model: state.settings.activeGeminiModel,
        });
        if (res.ok) succeeded++;
        else failed++;
      }
      await refreshLiveWorkspace();
      if (failed === 0) {
        notify('success', `Completed live website research for ${succeeded} site(s).`);
      } else {
        notify('warning', `Research finished: ${succeeded} succeeded, ${failed} failed or used safe fallback.`);
      }
    },
    [can, notify, refreshLiveWorkspace, state.customers, state.settings.activeGeminiModel]
  );

  const updateResearchManual = useCallback(
    async (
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/research/${encodeURIComponent(customerId)}`,
        'PATCH',
        updates
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to save manual research in Supabase.');
        return;
      }
      notify('success', 'Research record saved to Supabase (zero Gemini tokens used).');
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const editDraft = useCallback(
    async (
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; wasApproved?: boolean; error?: string }>(
        `/api/v1/drafts/${encodeURIComponent(draftId)}`,
        'PATCH',
        edits
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to save draft changes.');
        return;
      }
      notify(
        res.data?.wasApproved ? 'warning' : 'success',
        res.data?.wasApproved
          ? 'Draft saved — previous approval was automatically invalidated and requires re-approval.'
          : 'Draft changes saved to Supabase.'
      );
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const regenerateDraftIntro = useCallback(
    async (draftId: string) => {
      if (!can('review_drafts')) {
        notify('error', 'Your role cannot regenerate drafts.');
        return;
      }
      const draft = state.drafts.find((d) => d.id === draftId);
      if (!draft) return;
      const customer = state.customers.find((c) => c.id === draft.customerId);
      const research = state.researchResults.find((r) => r.customerId === draft.customerId);
      const template = state.templates.find((t) => t.id === draft.templateVersionId) ?? state.templates[0];
      const campaign = state.campaigns.find((c) => c.id === draft.campaignId);
      const sender =
        state.senderProfiles.find((s) => s.id === campaign?.senderProfileId) ?? state.senderProfiles[0];

      let nextIntro = '';
      if (customer?.websiteUrl) {
        const res = await callAuthenticatedAdminApi<{
          ok?: boolean;
          research?: { openingParagraph?: string };
          error?: string;
        }>('/api/v1/research/run', 'POST', {
          customerId: customer.id,
          websiteUrl: customer.websiteUrl,
          ownerName: customer.ownerName,
          websiteTitle: customer.websiteTitle,
          model: state.settings.activeGeminiModel,
        });
        if (res.ok && res.data?.research?.openingParagraph) {
          nextIntro = res.data.research.openingParagraph;
        }
      }

      if (!nextIntro) {
        const obs = research?.observations[0];
        nextIntro = obs
          ? `Your website highlights ${obs.fact.replace(/\.$/, '').toLowerCase()}. Offering an installable web app can give returning visitors a straightforward home-screen shortcut when they come back on mobile.`
          : 'Thank you for trying Convert to App (PWA) on your Wix site. An installable web app gives returning mobile visitors a quick shortcut to reopen your site directly from their home screen.';
      }

      const appOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://pwa-feedback-hub.vercel.app';
      const existingFeedbackMatch = draft.renderedBody.match(/https?:\/\/[^\s]+\/feedback\/[^\s]+/);
      const existingUnsubMatch = draft.renderedBody.match(/https?:\/\/[^\s]+\/unsubscribe\/[^\s]+/);

      const renderedBody = renderEmailFromTemplate({
        template,
        greeting: draft.greeting,
        personalizedIntro: nextIntro,
        sender,
        feedbackUrl: existingFeedbackMatch?.[0] ?? `${appOrigin}/feedback/token`,
        unsubscribeUrl: existingUnsubMatch?.[0] ?? `${appOrigin}/unsubscribe/token`,
      });

      await editDraft(draftId, {
        subject: draft.subject,
        greeting: draft.greeting,
        personalizedIntro: nextIntro,
        renderedBody,
      });
    },
    [
      can,
      editDraft,
      notify,
      state.campaigns,
      state.customers,
      state.drafts,
      state.researchResults,
      state.senderProfiles,
      state.settings.activeGeminiModel,
      state.templates,
    ]
  );

  const reviewDraftDecision = useCallback(
    async (draftId: string, decision: 'APPROVED' | 'DISAPPROVED' | 'SKIPPED', reason?: string): Promise<boolean> => {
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
        const template = state.templates.find((t) => t.id === draft.templateVersionId) ?? state.templates[0];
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
          Math.min(20, template.typography.introMinWords),
          Math.max(65, template.typography.introMaxWords),
          (research?.observations ?? []).length === 0 || draft.evidenceRefs.length === 0
        );
        if (!antiSlop.passed) {
          notify('error', `Blocked by Anti-Slop Guardrail: ${antiSlop.issues[0]?.message}`);
          return false;
        }

        const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
          `/api/v1/drafts/${encodeURIComponent(draftId)}/approve`,
          'POST',
          {}
        );
        if (!res.ok) {
          notify('error', res.data?.error || 'Could not approve draft in Supabase.');
          return false;
        }
        notify('success', `Draft v${draft.versionNumber} approved and SHA-256 locked in Supabase.`);
        await refreshLiveWorkspace();
        return true;
      }

      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/drafts/${encodeURIComponent(draftId)}/decision`,
        'POST',
        { decision, reason }
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Could not update draft decision.');
        return false;
      }
      notify('info', decision === 'DISAPPROVED' ? 'Draft disapproved and removed from send queue.' : 'Draft marked skipped.');
      await refreshLiveWorkspace();
      return true;
    },
    [
      can,
      notify,
      refreshLiveWorkspace,
      state.campaigns,
      state.customers,
      state.drafts,
      state.researchResults,
      state.suppressions,
      state.templates,
    ]
  );

  const createCampaign = useCallback(
    async (payload: {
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; draftsCreated?: number; error?: string }>(
        '/api/v1/campaigns',
        'POST',
        payload
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to create campaign in Supabase.');
        return;
      }
      notify(
        'success',
        `Campaign "${payload.name.trim()}" created with ${res.data?.draftsCreated ?? 0} draft(s) queued for human review.`
      );
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const updateCampaignStatus = useCallback(
    async (campaignId: string, nextStatus: Campaign['status']) => {
      if (!can('manage_campaigns')) {
        notify('error', 'Your role cannot change campaign state.');
        return;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/campaigns/${encodeURIComponent(campaignId)}`,
        'PATCH',
        { status: nextStatus }
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to update campaign status.');
        return;
      }
      notify(nextStatus === 'PAUSED' ? 'warning' : 'success', `Campaign ${campaignId} is now ${nextStatus}.`);
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const runLiveDryRun = useCallback(
    async (campaignId: string) => {
      if (!can('manage_campaigns')) {
        notify('error', 'Your role cannot run campaign dry-runs.');
        return null;
      }
      const res = await callAuthenticatedAdminApi<{
        ok?: boolean;
        error?: string;
        productionSendingEnabled?: boolean;
        summary?: {
          totalDrafts: number;
          approvedReady: number;
          blockedSuppressed: number;
          unapprovedOrInvalidated: number;
        };
      }>(`/api/v1/campaigns/${encodeURIComponent(campaignId)}/dry-run`, 'POST', {});
      if (!res.ok) {
        notify('error', res.data?.error || 'Pre-send dry-run check failed.');
        return null;
      }
      const s = res.data?.summary;
      notify(
        'success',
        `Dry-run passed: ${s?.approvedReady ?? 0} approved & ready, ${s?.blockedSuppressed ?? 0} suppressed, ${s?.unapprovedOrInvalidated ?? 0} awaiting review.`
      );
      await refreshLiveWorkspace();
      return res.data;
    },
    [can, notify, refreshLiveWorkspace]
  );

  const reconcileDeliveryUnknown = useCallback(
    async (attemptId: string, resolution: 'SENT' | 'FAILED_SAFE') => {
      if (!can('manage_campaigns')) {
        notify('error', 'Your role cannot reconcile ambiguous deliveries.');
        return;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/send-attempts/${encodeURIComponent(attemptId)}/reconcile`,
        'PATCH',
        { resolution }
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to reconcile send attempt.');
        return;
      }
      notify('success', `Reconciled ${attemptId} as ${resolution} in Supabase.`);
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const addManualSuppression = useCallback(
    async (email: string, scope: OptOutScope, _source: OptOutSource, reason: string) => {
      if (!can('manage_suppressions')) {
        notify('error', 'Your role cannot modify the suppression list.');
        return;
      }
      const norm = normalizeEmail(email);
      if (!norm) {
        notify('error', 'Enter a valid single email address.');
        return;
      }
      const customer = state.customers.find((c) => c.normalizedEmail === norm);
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/workspace/suppressions', 'POST', {
        email: norm,
        customerId: customer?.id ?? null,
        scope,
        reason,
      });
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to add suppression in Supabase.');
        return;
      }
      notify('success', `${norm} added to Suppression List (${scope}) and affected drafts blocked.`);
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace, state.customers]
  );

  const restoreSuppressionWithConsent = useCallback(
    async (suppressionId: string, consentProof: string) => {
      if (!can('manage_suppressions')) {
        notify('error', 'Your role cannot restore suppressed contacts.');
        return;
      }
      if (consentProof.trim().length < 10) {
        notify('error', 'Documented customer consent proof (at least 10 characters) is required.');
        return;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/workspace/suppressions/${encodeURIComponent(suppressionId)}/restore`,
        'PATCH',
        { consentNote: consentProof.trim() }
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to restore suppression.');
        return;
      }
      notify('warning', 'Suppression deactivated with documented customer consent logged in Supabase.');
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const logManualEmailReply = useCallback(
    async (payload: {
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/feedback/manual-reply', 'POST', payload);
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to log Gmail reply.');
        return;
      }
      notify('success', 'Direct Gmail reply logged to Supabase and linked to campaign.');
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const updateFeedbackTriage = useCallback(
    async (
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/feedback/${encodeURIComponent(responseId)}`,
        'PATCH',
        updates
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to update feedback triage.');
        return;
      }
      notify('success', `Feedback ${responseId} updated in Supabase.`);
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const createBacklogItem = useCallback(
    async (title: string, category: FeedbackTag, priority: 'high' | 'medium' | 'low') => {
      if (!can('review_drafts')) {
        notify('error', 'Your role cannot create backlog items.');
        return;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/backlog', 'POST', {
        title,
        category,
        priority: priority.toUpperCase(),
      });
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to create backlog item.');
        return;
      }
      notify('success', `Product backlog item "${title.trim()}" saved to Supabase.`);
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const updateTemplate = useCallback(
    async (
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/templates/${encodeURIComponent(templateId)}`,
        'PATCH',
        updates
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to save template in Supabase.');
        return;
      }
      notify('success', 'Template, typography, and tone configuration saved to Supabase (version incremented).');
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const addMediaAsset = useCallback(
    async (asset: Omit<MediaAsset, 'id' | 'uploadedAt' | 'uploadedBy'>) => {
      if (!can('manage_templates')) {
        notify('error', 'Your role cannot upload media assets.');
        return;
      }
      const MAX_BYTES = 2 * 1024 * 1024;
      if (asset.sizeBytes > MAX_BYTES) {
        notify('error', 'Asset exceeds 2 MB cap (enforced to protect Supabase Free storage & deliverability).');
        return;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/media', 'POST', {
        filename: asset.filename,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
      });
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to register media asset.');
        return;
      }
      notify('success', `Registered ${asset.filename} in Workspace Media Library.`);
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const deleteMediaAsset = useCallback(
    async (assetId: string) => {
      if (!can('manage_templates')) {
        notify('error', 'Your role cannot remove media assets.');
        return;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/media/${encodeURIComponent(assetId)}`,
        'DELETE'
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to delete media asset.');
        return;
      }
      notify('info', 'Media asset removed from Supabase.');
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const addWorkspaceMember = useCallback(
    async (name: string, email: string, role: WorkspaceRole) => {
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/workspace/members', 'POST', {
        name: name.trim(),
        email: norm,
        role,
      });
      if (!res.ok) {
        notify('error', res.data?.error || 'Could not add member to Supabase.');
        return;
      }
      notify('success', `${name.trim()} (${norm}) saved to Supabase organization as ${role}.`);
      await refreshLiveWorkspace();
    },
    [activeMember?.role, can, notify, refreshLiveWorkspace]
  );

  const updateMemberRoleOrPermission = useCallback(
    async (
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

      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/workspace/members/${encodeURIComponent(memberId)}`,
        'PATCH',
        {
          role: updates.role,
          active: updates.active,
          permissionOverrides: updates.permissionOverride ? nextOverrides : undefined,
        }
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to update member in Supabase.');
        return;
      }
      notify('success', `Saved permissions for ${target.name} in Supabase.`);
      await refreshLiveWorkspace();
    },
    [activeMember?.role, can, notify, refreshLiveWorkspace, state.members]
  );

  const updateAiAndSafetySettings = useCallback(
    async (patch: Partial<HubState['settings']>) => {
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
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>('/api/v1/workspace/settings', 'PATCH', patch);
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to save settings to Supabase.');
        return;
      }
      notify('success', 'Settings saved to Supabase.');
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace, state.settings.blockPaidModelFallback]
  );

  const addOrSwitchSenderProfile = useCallback(
    async (
      action:
        | { type: 'set_default'; id: string }
        | { type: 'add'; profile: Omit<SenderProfile, 'id' | 'createdAt' | 'isDefault'> }
    ) => {
      if (!can('manage_models_and_tokens')) {
        notify('error', 'Your role cannot change sender profiles.');
        return;
      }
      if (action.type === 'set_default') {
        const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
          `/api/v1/workspace/sender-profiles/${encodeURIComponent(action.id)}/default`,
          'POST'
        );
        if (!res.ok) {
          notify('error', res.data?.error || 'Failed to switch default sender.');
          return;
        }
        notify('success', 'Default sender profile switched in Supabase.');
      } else {
        const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
          '/api/v1/workspace/sender-profiles',
          'POST',
          action.profile
        );
        if (!res.ok) {
          notify('error', res.data?.error || 'Failed to add sender profile.');
          return;
        }
        notify('success', `Sender profile "${action.profile.label}" saved to Supabase.`);
      }
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const issueServiceToken = useCallback(
    async (scope: ServiceTokenScope, label: string): Promise<string | null> => {
      if (!can('manage_models_and_tokens')) {
        notify('error', 'Your role cannot issue n8n service tokens.');
        return null;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; rawToken?: string; error?: string }>(
        '/api/v1/service-tokens/rotate',
        'POST',
        { scope, label: label.trim() || `n8n ${scope}` }
      );
      if (!res.ok || !res.data?.rawToken) {
        notify('error', res.data?.error || 'Failed to issue n8n service token.');
        return null;
      }
      notify('success', 'New scoped n8n service token generated. Copy it now — it is shown only once.');
      await refreshLiveWorkspace();
      return res.data.rawToken;
    },
    [can, notify, refreshLiveWorkspace]
  );

  const rotateServiceToken = useCallback(
    async (tokenId: string): Promise<string | null> => {
      const existing = state.serviceTokens.find((t) => t.id === tokenId);
      const scope: ServiceTokenScope =
        existing?.scope === 'n8n_backup' ? 'n8n_backup' : 'n8n_send_worker';
      const label = existing ? `${existing.label.replace(/ \(Rotated.*\)/, '')} (Rotated)` : 'n8n Worker Token';
      return issueServiceToken(scope, label);
    },
    [issueServiceToken, state.serviceTokens]
  );

  const revokeServiceToken = useCallback(
    async (tokenId: string) => {
      if (!can('manage_models_and_tokens')) {
        notify('error', 'Your role cannot revoke service tokens.');
        return;
      }
      const res = await callAuthenticatedAdminApi<{ ok?: boolean; error?: string }>(
        `/api/v1/service-tokens/${encodeURIComponent(tokenId)}/revoke`,
        'POST'
      );
      if (!res.ok) {
        notify('error', res.data?.error || 'Failed to revoke service token.');
        return;
      }
      notify('info', `Service token ${tokenId} revoked in Supabase.`);
      await refreshLiveWorkspace();
    },
    [can, notify, refreshLiveWorkspace]
  );

  const createBackupSnapshot = useCallback(
    async (_trigger: BackupSnapshot['trigger'] = 'manual'): Promise<BackupSnapshot | null> => {
      if (!can('manage_backups')) {
        notify('error', 'Only an Owner can create or restore backups.');
        return null;
      }
      const res = await callAuthenticatedAdminApi<{
        ok?: boolean;
        id?: string;
        checksumSha256?: string;
        sizeBytes?: number;
        recordCounts?: Record<string, number>;
        snapshotJson?: string;
        error?: string;
      }>('/api/v1/backups/create', 'POST', {});
      if (!res.ok || !res.data?.id) {
        notify('error', res.data?.error || 'Failed to create Supabase backup snapshot.');
        return null;
      }
      const jsonStr = res.data.snapshotJson ?? '{}';
      setLocalSnapshotCache((prev) => ({ ...prev, [res.data.id!]: jsonStr }));
      const snapshot: BackupSnapshot = {
        id: res.data.id,
        createdAt: new Date().toISOString(),
        createdBy: activeMember?.name ?? 'Owner',
        trigger: 'manual',
        status: 'completed',
        sizeBytes: res.data.sizeBytes ?? new Blob([jsonStr]).size,
        checksumSha256: res.data.checksumSha256 ?? '',
        encrypted: true,
        includesMediaManifest: true,
        recordCounts: {
          customers: Number(res.data.recordCounts?.customers ?? 0),
          campaigns: Number(res.data.recordCounts?.campaigns ?? 0),
          drafts: Number(res.data.recordCounts?.email_drafts ?? 0),
          sendAttempts: Number(res.data.recordCounts?.send_attempts ?? 0),
          feedbackResponses: Number(res.data.recordCounts?.feedback_responses ?? 0),
          suppressions: Number(res.data.recordCounts?.suppressions ?? 0),
          auditEvents: Number(res.data.recordCounts?.audit_events ?? 0),
        },
        snapshotJson: jsonStr,
        errorMessage: null,
      };
      notify('success', `Backup ${snapshot.id} created and SHA-256 verified in Supabase.`);
      await refreshLiveWorkspace();
      return snapshot;
    },
    [activeMember?.name, can, notify, refreshLiveWorkspace]
  );

  const restoreFromBackup = useCallback(
    async (backupId: string): Promise<boolean> => {
      if (activeMember?.role !== 'OWNER') {
        notify('error', 'Destructive restore validation requires explicit Owner role.');
        return false;
      }
      const target = state.backups.find((b) => b.id === backupId);
      if (!target) {
        notify('error', 'Backup snapshot not found.');
        return false;
      }
      if (!target.snapshotJson || target.snapshotJson === '{}') {
        notify(
          'warning',
          'Create a fresh downloadable snapshot or upload your encrypted backup JSON archive via your n8n/Supabase restore runbook.'
        );
        return false;
      }
      const res = await callAuthenticatedAdminApi<{
        ok?: boolean;
        restoredCampaignsPaused?: number;
        preservedNewerSuppressions?: number;
        error?: string;
      }>('/api/v1/backups/validate-restore', 'POST', {
        backupJson: target.snapshotJson,
        expectedChecksumSha256: target.checksumSha256,
      });
      if (!res.ok) {
        notify('error', res.data?.error || 'Restore integrity verification failed.');
        return false;
      }
      notify(
        'success',
        `SHA-256 verified for ${backupId}. ${res.data?.restoredCampaignsPaused ?? 0} active campaign(s) forced PAUSED & ${res.data?.preservedNewerSuppressions ?? 0} newer opt-out(s) preserved.`
      );
      return true;
    },
    [activeMember?.role, notify, state.backups]
  );

  return {
    state,
    serverEnv,
    isLiveMode,
    liveLoading,
    liveError,
    needsMigration,
    refreshLiveWorkspace,
    logClientAction,
    activeMember,
    can,
    toasts,
    notify,
    dismissToast,
    addCustomer,
    deleteCustomer,
    bulkDeleteCustomers,
    deduplicateCustomers,
    updateCustomerAuthorization,
    syncSanitizedSheet,
    runLiveWebsiteResearch,
    updateResearchManual,
    editDraft,
    regenerateDraftIntro,
    reviewDraftDecision,
    createCampaign,
    updateCampaignStatus,
    runLiveDryRun,
    reconcileDeliveryUnknown,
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
    issueServiceToken,
    rotateServiceToken,
    revokeServiceToken,
    createBackupSnapshot,
    restoreFromBackup,
  };
}

export type HubStore = ReturnType<typeof useHubStore>;
