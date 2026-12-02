import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldCheck,
  SkipForward,
  X,
  XCircle,
} from 'lucide-react';
import {
  getFontCssStack,
  isCustomerEligible,
  maskEmailForRole,
  renderEmailFromTemplate,
  runAntiSlopCheck,
} from '../../../shared/domain';
import type { DraftVersion } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface ReviewQueueViewProps {
  store: HubStore;
  onOpenPublicPreview: (mode: 'feedback' | 'unsubscribe', token: string) => void;
}

export function ReviewQueueView({ store, onOpenPublicPreview }: ReviewQueueViewProps) {
  const { state, can, notify } = store;
  const canReview = can('review_drafts');
  const canViewPii = can('view_pii');

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'PENDING_REVIEW' | 'APPROVED' | 'DISAPPROVED' | 'ALL'>('PENDING_REVIEW');
  const [selectedId, setSelectedId] = useState<string>(
    state.drafts.find((d) => d.status === 'READY_FOR_REVIEW' || d.status === 'INVALIDATED')?.id ??
      state.drafts[0]?.id ??
      ''
  );

  // Local editor state
  const [subject, setSubject] = useState('');
  const [greeting, setGreeting] = useState('');
  const [intro, setIntro] = useState('');
  const [fullBody, setFullBody] = useState('');
  const [bodyEditMode, setBodyEditMode] = useState<'structured' | 'full_body'>('structured');
  const [showDisapproveModal, setShowDisapproveModal] = useState(false);
  const [disapproveReason, setDisapproveReason] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const filteredDrafts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.drafts.filter((d) => {
      if (statusFilter === 'PENDING_REVIEW' && !['READY_FOR_REVIEW', 'INVALIDATED'].includes(d.status)) {
        return false;
      }
      if (statusFilter === 'APPROVED' && d.status !== 'APPROVED') return false;
      if (statusFilter === 'DISAPPROVED' && !['DISAPPROVED', 'SKIPPED'].includes(d.status)) return false;
      if (!q) return true;
      const cust = state.customers.find((c) => c.id === d.customerId);
      return (
        d.id.toLowerCase().includes(q) ||
        (cust?.websiteTitle ?? '').toLowerCase().includes(q) ||
        (cust?.ownerName ?? '').toLowerCase().includes(q)
      );
    });
  }, [query, state.customers, state.drafts, statusFilter]);

  const activeDraft: DraftVersion | undefined =
    state.drafts.find((d) => d.id === selectedId) ?? filteredDrafts[0];

  const activeCustomer = activeDraft
    ? state.customers.find((c) => c.id === activeDraft.customerId)
    : undefined;
  const activeResearch = activeDraft
    ? state.researchResults.find((r) => r.customerId === activeDraft.customerId)
    : undefined;
  const activeTemplate = activeDraft
    ? state.templates.find((t) => t.id === activeDraft.templateVersionId) ?? state.templates[0]
    : state.templates[0];
  const activeCampaign = activeDraft
    ? state.campaigns.find((c) => c.id === activeDraft.campaignId)
    : undefined;
  const activeSender =
    state.senderProfiles.find((s) => s.id === activeCampaign?.senderProfileId) ??
    state.senderProfiles[0];
  const activeInvitation = activeDraft
    ? state.invitations.find((i) => i.id === activeDraft.invitationId)
    : undefined;

  useEffect(() => {
    if (!activeDraft) return;
    setSubject(activeDraft.subject);
    setGreeting(activeDraft.greeting);
    setIntro(activeDraft.personalizedIntro);
    setFullBody(activeDraft.renderedBody);
    setBodyEditMode('structured');
  }, [activeDraft?.id, activeDraft?.versionNumber]);

  // Keyboard navigation (J / K) — intentionally never sends
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const idx = filteredDrafts.findIndex((d) => d.id === activeDraft?.id);
      if (idx < 0) return;
      if (e.key === 'j' && idx < filteredDrafts.length - 1) {
        setSelectedId(filteredDrafts[idx + 1].id);
      } else if (e.key === 'k' && idx > 0) {
        setSelectedId(filteredDrafts[idx - 1].id);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDraft?.id, filteredDrafts]);

  const extractedFeedbackUrl = activeDraft?.renderedBody.match(/https?:\/\/[^\s]+\/feedback\/([^\s]+)/);
  const extractedUnsubUrl = activeDraft?.renderedBody.match(/https?:\/\/[^\s]+\/unsubscribe\/([^\s]+)/);

  const liveRenderedBody = useMemo(() => {
    if (bodyEditMode === 'full_body') return fullBody;
    if (!activeTemplate || !activeSender) return fullBody;
    const baseUrl =
      typeof window !== 'undefined' ? window.location.origin : 'https://pwa-feedback-hub.vercel.app';
    return renderEmailFromTemplate({
      template: activeTemplate,
      greeting,
      personalizedIntro: intro,
      sender: activeSender,
      feedbackUrl: extractedFeedbackUrl?.[0] ?? `${baseUrl}/feedback/${activeInvitation?.feedbackToken ?? 'token'}`,
      unsubscribeUrl:
        extractedUnsubUrl?.[0] ?? `${baseUrl}/unsubscribe/${activeInvitation?.unsubscribeToken ?? 'token'}`,
    });
  }, [
    activeInvitation,
    activeSender,
    activeTemplate,
    bodyEditMode,
    extractedFeedbackUrl,
    extractedUnsubUrl,
    fullBody,
    greeting,
    intro,
  ]);

  const hasUnsavedChanges = Boolean(
    activeDraft &&
      (subject !== activeDraft.subject ||
        greeting !== activeDraft.greeting ||
        intro !== activeDraft.personalizedIntro ||
        liveRenderedBody !== activeDraft.renderedBody)
  );

  const antiSlop = useMemo(
    () =>
      runAntiSlopCheck(
        intro,
        activeResearch?.observations ?? [],
        activeDraft?.evidenceRefs ?? [],
        Math.min(20, activeTemplate.typography.introMinWords),
        Math.max(65, activeTemplate.typography.introMaxWords),
        (activeResearch?.observations ?? []).length === 0 || (activeDraft?.evidenceRefs ?? []).length === 0
      ),
    [activeDraft, activeResearch, activeTemplate.typography, intro]
  );

  const eligibility = activeCustomer
    ? isCustomerEligible(
        activeCustomer,
        activeCampaign?.campaignType ?? 'FEEDBACK_OUTREACH',
        state.suppressions
      )
    : { eligible: false, reasons: ['Missing customer'] };

  const handleSaveDraft = async () => {
    if (!activeDraft || busyAction) return;
    setBusyAction('save');
    try {
      await store.editDraft(activeDraft.id, {
        subject,
        greeting,
        personalizedIntro: intro,
        renderedBody: liveRenderedBody,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleApprove = async (advanceNext: boolean) => {
    if (!activeDraft || busyAction) return;
    setBusyAction(advanceNext ? 'approve_next' : 'approve');
    try {
      if (hasUnsavedChanges) {
        await store.editDraft(activeDraft.id, {
          subject,
          greeting,
          personalizedIntro: intro,
          renderedBody: liveRenderedBody,
        });
        notify('warning', 'Saved edits first. Review the updated version and click Approve once more.');
        return;
      }
      const ok = await store.reviewDraftDecision(activeDraft.id, 'APPROVED');
      if (ok && advanceNext) {
        const next = filteredDrafts.find(
          (d) => d.id !== activeDraft.id && (d.status === 'READY_FOR_REVIEW' || d.status === 'INVALIDATED')
        );
        if (next) setSelectedId(next.id);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisapprove = async () => {
    if (!activeDraft || busyAction) return;
    setBusyAction('disapprove');
    try {
      await store.reviewDraftDecision(activeDraft.id, 'DISAPPROVED', disapproveReason);
      setDisapproveReason('');
      setShowDisapproveModal(false);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSkip = async () => {
    if (!activeDraft || busyAction) return;
    setBusyAction('skip');
    try {
      await store.reviewDraftDecision(activeDraft.id, 'SKIPPED');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRegenerate = async () => {
    if (!activeDraft || busyAction) return;
    setBusyAction('regen');
    try {
      await store.regenerateDraftIntro(activeDraft.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyEmail = async () => {
    if (!activeDraft) return;
    try {
      await navigator.clipboard.writeText(`Subject: ${subject}\n\n${liveRenderedBody}`);
      void store.logClientAction(
        'DRAFT_COPIED_TO_CLIPBOARD',
        'email_draft',
        activeDraft.id,
        `Copied rendered draft v${activeDraft.versionNumber} to clipboard.`
      );
      notify('info', 'Rendered email copied to clipboard.');
    } catch {
      notify('warning', 'Clipboard copy unavailable in this browser context.');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
      {/* Left Panel: Queue */}
      <div className="xl:col-span-3 bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-3 border-b border-slate-200 space-y-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search queue..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-indigo-500 outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 rounded-md text-[11px]">
            {(
              [
                ['PENDING_REVIEW', 'To Review'],
                ['APPROVED', 'Approved'],
                ['DISAPPROVED', 'Disapproved'],
                ['ALL', 'All Drafts'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setStatusFilter(k)}
                className={`py-1 px-2 rounded font-medium transition-colors whitespace-nowrap ${
                  statusFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-slate-200 max-h-[680px] overflow-y-auto">
          {filteredDrafts.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No drafts in this queue filter.
            </div>
          ) : (
            filteredDrafts.map((d) => {
              const cust = state.customers.find((c) => c.id === d.customerId);
              const selected = d.id === activeDraft?.id;
              return (
                <button
                  key={d.id}
                  onClick={() => setSelectedId(d.id)}
                  className={`w-full text-left px-3.5 py-3 transition-colors ${
                    selected ? 'bg-indigo-50/80' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {cust?.websiteTitle ?? d.customerId}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0">v{d.versionNumber}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`font-medium ${
                        d.status === 'APPROVED' || d.status === 'SENT'
                          ? 'text-emerald-700'
                          : d.status === 'DISAPPROVED' || d.status === 'INVALIDATED'
                          ? 'text-red-700'
                          : 'text-amber-800'
                      }`}
                    >
                      {d.status.replaceAll('_', ' ')}
                    </span>
                    <span className="text-slate-400 font-mono">{d.id}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
        <div className="px-3 py-2 border-t border-slate-200 bg-slate-50 text-[11px] text-slate-500">
          Keys: <span className="font-mono">J</span> next · <span className="font-mono">K</span> previous (never sends)
        </div>
      </div>

      {/* Center Panel: Customer Context, Evidence & Anti-Slop Guardrail */}
      <div className="xl:col-span-4 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        {!activeDraft || !activeCustomer ? (
          <p className="text-sm text-slate-500 py-8 text-center">Select a draft from the queue.</p>
        ) : (
          <>
            <div className="pb-3 border-b border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  {activeCustomer.websiteTitle ?? activeCustomer.id}
                </h2>
                <span className="text-xs font-mono text-slate-500">{activeDraft.campaignId}</span>
              </div>
              <div className="mt-1 text-xs text-slate-500 flex flex-wrap items-center gap-x-2">
                <span>Plan: {activeCustomer.subscriptionPlan ?? 'Unknown'}</span>
                <span aria-hidden="true">·</span>
                <span>Install: {activeCustomer.installationStatus}</span>
                <span aria-hidden="true">·</span>
                <span>Owner: {activeCustomer.ownerName ?? 'Blank'}</span>
              </div>
              {activeCustomer.websiteUrl && (
                <a
                  href={activeCustomer.websiteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1.5 inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline font-mono"
                >
                  {activeCustomer.websiteUrl}
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {/* Eligibility & Warnings */}
            <div
              className={`p-3 rounded-md border text-xs space-y-1 ${
                eligibility.eligible
                  ? 'bg-emerald-50/60 border-emerald-200 text-emerald-950'
                  : 'bg-red-50 border-red-200 text-red-950'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>{eligibility.eligible ? 'Eligible & Verified Authorization' : 'Outreach Blocked'}</span>
              </div>
              <p className="text-[11px] opacity-90">
                {eligibility.eligible
                  ? `${activeCustomer.authorization.permissionState} — ${activeCustomer.authorization.source}`
                  : eligibility.reasons.join(' · ')}
              </p>
              {activeCustomer.duplicateEmailGroup && (
                <p className="text-[11px] text-amber-900 font-medium pt-1">
                  Warning: shared email across multiple Wix sites — verify this is the intended primary site.
                </p>
              )}
              {activeDraft.greetingWarning && (
                <p className="text-[11px] text-amber-900 font-medium pt-1">{activeDraft.greetingWarning}</p>
              )}
            </div>

            {/* Live Anti-Slop Guardrail Report */}
            <div className="border border-slate-200 rounded-md p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">Anti-Slop Copy Guardrail</span>
                <span
                  className={`font-mono font-medium tabular-nums ${
                    antiSlop.passed ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {antiSlop.passed ? 'PASSED' : 'BLOCKED'} · {antiSlop.wordCount} words
                </span>
              </div>
              {antiSlop.issues.length === 0 ? (
                <p className="text-[11px] text-emerald-800 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Evidence-backed, 30–60 words, zero hype, zero unverified PWA claims.
                </p>
              ) : (
                <ul className="space-y-1 text-[11px]">
                  {antiSlop.issues.map((issue, idx) => (
                    <li
                      key={idx}
                      className={`flex items-start gap-1.5 ${
                        issue.severity === 'error' ? 'text-red-700 font-medium' : 'text-amber-800'
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>{issue.message}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Observed Website Evidence */}
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-700">Observed Public Evidence</p>
              {!activeResearch || activeResearch.observations.length === 0 ? (
                <p className="text-xs text-slate-500 italic border border-dashed border-slate-200 rounded-md p-3">
                  No verified site excerpts available ({activeResearch?.errorMessage ?? 'unfetched'}). Neutral fallback
                  opening applies.
                </p>
              ) : (
                <div className="space-y-2">
                  {activeResearch.observations.map((obs, i) => (
                    <div key={i} className="p-2.5 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1">
                      <p className="font-medium text-slate-900">
                        [{i}] {obs.fact}
                      </p>
                      <p className="text-slate-600 italic">“{obs.excerpt}”</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Public Link Preview Shortcuts */}
            {(extractedFeedbackUrl?.[1] || extractedUnsubUrl?.[1]) && (
              <div className="pt-3 border-t border-slate-200 space-y-1.5">
                <p className="text-xs font-semibold text-slate-700">Customer Public Links (Zero PII in URL)</p>
                <div className="flex flex-wrap gap-2">
                  {extractedFeedbackUrl?.[1] && (
                    <button
                      onClick={() => onOpenPublicPreview('feedback', extractedFeedbackUrl[1])}
                      className="px-2.5 py-1.5 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded hover:bg-indigo-100 whitespace-nowrap"
                    >
                      Open Live Feedback Form
                    </button>
                  )}
                  {extractedUnsubUrl?.[1] && (
                    <button
                      onClick={() => onOpenPublicPreview('unsubscribe', extractedUnsubUrl[1])}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded hover:bg-slate-200 whitespace-nowrap"
                    >
                      Open Live Unsubscribe Page
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Right Panel: In-Dashboard Mail Editor & Exact Version Approval */}
      <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-4 space-y-4">
        {!activeDraft ? (
          <p className="text-sm text-slate-500 py-8 text-center">No draft selected.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  In-Dashboard Mail Editor · Draft v{activeDraft.versionNumber}
                </h2>
                <p className="text-[11px] text-slate-500 font-mono">
                  Hash: {activeDraft.contentHash} · Status: {activeDraft.status}
                </p>
              </div>
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded text-[11px]">
                <button
                  onClick={() => setBodyEditMode('structured')}
                  className={`px-2 py-1 rounded font-medium ${
                    bodyEditMode === 'structured' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Structured
                </button>
                <button
                  onClick={() => {
                    setFullBody(liveRenderedBody);
                    setBodyEditMode('full_body');
                  }}
                  className={`px-2 py-1 rounded font-medium ${
                    bodyEditMode === 'full_body' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Full Body Editor
                </button>
              </div>
            </div>

            {/* Headers */}
            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-slate-50 border border-slate-200 rounded-md p-2.5 font-mono text-[11px]">
                <div className="truncate">
                  <span className="text-slate-500">From:</span> {activeSender.displayName} &lt;{activeSender.fromEmail}&gt;
                </div>
                <div className="truncate">
                  <span className="text-slate-500">To (1 only):</span>{' '}
                  {maskEmailForRole(activeDraft.toEmail, canViewPii)}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Subject</label>
                <input
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  disabled={!canReview || activeDraft.status === 'SENT'}
                  className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md text-slate-900 disabled:bg-slate-50"
                />
              </div>

              {bodyEditMode === 'structured' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">Greeting</label>
                      <input
                        value={greeting}
                        onChange={(e) => setGreeting(e.target.value)}
                        disabled={!canReview || activeDraft.status === 'SENT'}
                        className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md font-mono text-slate-900 disabled:bg-slate-50"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        onClick={() => void handleRegenerate()}
                        disabled={!canReview || activeDraft.status === 'SENT' || Boolean(busyAction)}
                        className="w-full px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'regen' ? 'animate-spin' : ''}`} />
                        {busyAction === 'regen' ? 'Regenerating…' : 'Regenerate Opening'}
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="font-medium text-slate-700">
                        Personalized Opening ({activeTemplate.typography.introMinWords}–{activeTemplate.typography.introMaxWords} words)
                      </label>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {antiSlop.wordCount} words
                      </span>
                    </div>
                    <textarea
                      rows={4}
                      value={intro}
                      onChange={(e) => setIntro(e.target.value)}
                      disabled={!canReview || activeDraft.status === 'SENT'}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-slate-900 leading-relaxed disabled:bg-slate-50"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-medium text-slate-700">
                        Exact Rendered Email Preview ({activeTemplate.format === 'plain_text' ? 'Plain Text' : 'Styled HTML'})
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {activeTemplate.typography.emailFontFamily} · {activeTemplate.typography.emailBodySizePx}px
                      </span>
                    </div>
                    <div
                      className="p-3.5 bg-slate-50 border border-slate-200 rounded-md whitespace-pre-wrap max-h-60 overflow-y-auto text-slate-800"
                      style={{
                        fontFamily: getFontCssStack(activeTemplate.typography.emailFontFamily),
                        fontSize: `${activeTemplate.typography.emailBodySizePx}px`,
                        lineHeight: activeTemplate.typography.emailLineHeight,
                      }}
                    >
                      {liveRenderedBody}
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Full Email Body Override (edits stay strictly in dashboard — no Gmail edits needed)
                  </label>
                  <textarea
                    rows={15}
                    value={fullBody}
                    onChange={(e) => setFullBody(e.target.value)}
                    disabled={!canReview || activeDraft.status === 'SENT'}
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md font-mono text-xs text-slate-900 leading-relaxed disabled:bg-slate-50"
                  />
                </div>
              )}
            </div>

            {activeDraft.approvedBy && !hasUnsavedChanges && (
              <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md px-3 py-2">
                Approved by <strong>{activeDraft.approvedBy}</strong> (exact hash{' '}
                <span className="font-mono">{activeDraft.approvedHash}</span>). Any edit automatically invalidates
                approval.
              </div>
            )}

            {hasUnsavedChanges && (
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-3 py-2">
                Unsaved edits detected. Saving increments draft version and clears any previous approval.
              </div>
            )}

            {/* Action Bar */}
            <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => void handleSaveDraft()}
                  disabled={!canReview || !hasUnsavedChanges || activeDraft.status === 'SENT' || Boolean(busyAction)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                >
                  {busyAction === 'save' ? 'Saving…' : 'Save Draft'}
                </button>
                <button
                  onClick={() => setShowDisapproveModal(true)}
                  disabled={!canReview || activeDraft.status === 'SENT' || Boolean(busyAction)}
                  className="px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Disapprove
                </button>
                <button
                  onClick={() => void handleSkip()}
                  disabled={!canReview || activeDraft.status === 'SENT' || Boolean(busyAction)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  {busyAction === 'skip' ? 'Skipping…' : 'Skip'}
                </button>
                <button
                  onClick={handleCopyEmail}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => void handleApprove(false)}
                  disabled={!canReview || activeDraft.status === 'SENT' || Boolean(busyAction)}
                  className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-md hover:bg-emerald-100 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Check className="w-3.5 h-3.5" />
                  {busyAction === 'approve' ? 'Approving…' : 'Approve'}
                </button>
                <button
                  onClick={() => void handleApprove(true)}
                  disabled={!canReview || activeDraft.status === 'SENT' || Boolean(busyAction)}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 whitespace-nowrap"
                >
                  {busyAction === 'approve_next' ? 'Approving…' : 'Approve & Next'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Disapprove Modal */}
      {showDisapproveModal && activeDraft && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Disapprove Draft {activeDraft.id}</h3>
              <button onClick={() => setShowDisapproveModal(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              rows={3}
              value={disapproveReason}
              onChange={(e) => setDisapproveReason(e.target.value)}
              placeholder="Reason for disapproval (e.g., inaccurate website claim, wrong recipient site)..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowDisapproveModal(false)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleDisapprove()}
                disabled={busyAction === 'disapprove'}
                className="px-3 py-1.5 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-40"
              >
                {busyAction === 'disapprove' ? 'Disapproving…' : 'Confirm Disapproval'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
