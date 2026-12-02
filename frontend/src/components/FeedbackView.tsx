import { useMemo, useState } from 'react';
import { Download, MailPlus, Plus, Search, X } from 'lucide-react';
import {
  buildSafeCsv,
  formatDateTime,
  maskEmailForRole,
  triggerFileDownload,
} from '../../../shared/domain';
import type { FeedbackResponse, FeedbackTag, TriageStatus } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface FeedbackViewProps {
  store: HubStore;
}

const ALL_TAGS: FeedbackTag[] = [
  'bug',
  'feature_request',
  'setup',
  'ux',
  'analytics',
  'support',
  'praise',
  'other',
];

export function FeedbackView({ store }: FeedbackViewProps) {
  const { state, can, notify } = store;
  const canViewPii = can('view_pii');
  const canTriage = can('review_drafts');

  const [query, setQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'native_form' | 'email'>('ALL');
  const [triageFilter, setTriageFilter] = useState<'ALL' | TriageStatus>('ALL');
  const [selectedId, setSelectedId] = useState<string>(state.feedbackResponses[0]?.id ?? '');
  const [notesDraft, setNotesDraft] = useState('');

  // Manual Gmail Reply modal
  const [showReplyModal, setShowReplyModal] = useState(false);
  const [replyCustomerId, setReplyCustomerId] = useState(state.customers[0]?.id ?? '');
  const [replyCampaignId, setReplyCampaignId] = useState(state.campaigns[0]?.id ?? '');
  const [replyRating, setReplyRating] = useState<string>('3');
  const [replyWell, setReplyWell] = useState('');
  const [replyDiff, setReplyDiff] = useState('');
  const [replyFeat, setReplyFeat] = useState('');
  const [replyFollowUp, setReplyFollowUp] = useState<'yes' | 'no' | 'unset'>('yes');

  // New backlog item modal
  const [showBacklogModal, setShowBacklogModal] = useState(false);
  const [newBacklogTitle, setNewBacklogTitle] = useState('');
  const [newBacklogCat, setNewBacklogCat] = useState<FeedbackTag>('feature_request');
  const [newBacklogPriority, setNewBacklogPriority] = useState<'high' | 'medium' | 'low'>('medium');
  const [savingNote, setSavingNote] = useState(false);
  const [savingReply, setSavingReply] = useState(false);
  const [savingBacklog, setSavingBacklog] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.feedbackResponses.filter((r) => {
      if (sourceFilter === 'native_form' && r.source !== 'native_form') return false;
      if (sourceFilter === 'email' && r.source === 'native_form') return false;
      if (triageFilter !== 'ALL' && r.triageStatus !== triageFilter) return false;
      if (!q) return true;
      const cust = state.customers.find((c) => c.id === r.customerId);
      return (
        r.id.toLowerCase().includes(q) ||
        (cust?.websiteTitle ?? '').toLowerCase().includes(q) ||
        r.workingWell.toLowerCase().includes(q) ||
        r.difficulties.toLowerCase().includes(q) ||
        r.featureRequests.toLowerCase().includes(q)
      );
    });
  }, [query, sourceFilter, state.customers, state.feedbackResponses, triageFilter]);

  const activeResponse: FeedbackResponse | undefined =
    state.feedbackResponses.find((r) => r.id === selectedId) ?? filtered[0];
  const activeCustomer = activeResponse
    ? state.customers.find((c) => c.id === activeResponse.customerId)
    : undefined;

  const selectResponse = (resp: FeedbackResponse) => {
    setSelectedId(resp.id);
    setNotesDraft(resp.analystNotes);
  };

  const toggleTag = (tag: FeedbackTag) => {
    if (!activeResponse) return;
    const next = activeResponse.tags.includes(tag)
      ? activeResponse.tags.filter((t) => t !== tag)
      : [...activeResponse.tags, tag];
    store.updateFeedbackTriage(activeResponse.id, { tags: next });
  };

  const handleExportCsv = () => {
    if (!can('export_csv')) {
      notify('error', 'Your role does not permit CSV exports.');
      return;
    }
    const headers = [
      'Response ID',
      'Submitted At',
      'Source',
      'Campaign ID',
      'Customer ID',
      'Business',
      'Contact Email',
      'Gmail Thread ID',
      'Rating (1-5)',
      'Working Well',
      'Difficulties',
      'Improvement Areas',
      'Feature Requests',
      'Follow-Up Consent',
      'Triage Status',
      'Tags',
      'Backlog Item',
    ];
    const rows = filtered.map((r) => {
      const cust = state.customers.find((c) => c.id === r.customerId);
      return [
        r.id,
        r.submittedAt,
        r.source,
        r.campaignId ?? '',
        r.customerId ?? '',
        cust?.websiteTitle ?? '',
        cust?.email ?? '',
        r.gmailThreadId ?? '',
        r.satisfactionRating ?? 'Unrated',
        r.workingWell,
        r.difficulties,
        r.improvementAreas.join('; '),
        r.featureRequests,
        r.followUpConsent,
        r.triageStatus,
        r.tags.join('; '),
        r.backlogItemId ?? '',
      ];
    });
    triggerFileDownload(
      'pwa-feedback-hub-responses.csv',
      buildSafeCsv(headers, rows),
      'text/csv;charset=utf-8'
    );
    void store.logClientAction(
      'DATA_EXPORTED',
      'feedback_responses',
      `csv:${filtered.length}`,
      `Exported ${filtered.length} feedback response(s) to sanitized CSV.`
    );
    notify('success', `Exported ${filtered.length} responses with formula-injection protection.`);
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search feedback text, site, ID..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-indigo-500 outline-none"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md text-xs">
            {(
              [
                ['ALL', 'All Sources'],
                ['native_form', 'Native Form'],
                ['email', 'Direct Gmail Replies'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setSourceFilter(k)}
                className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                  sourceFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            value={triageFilter}
            onChange={(e) => setTriageFilter(e.target.value as 'ALL' | TriageStatus)}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">All triage states</option>
            <option value="NEW">New</option>
            <option value="NEEDS_FOLLOW_UP">Needs follow-up</option>
            <option value="REVIEWED">Reviewed</option>
            <option value="PLANNED">Planned</option>
            <option value="RESOLVED">Resolved</option>
            <option value="ARCHIVED">Archived</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowReplyModal(true)}
            disabled={!canTriage}
            className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <MailPlus className="w-3.5 h-3.5" />
            Log Gmail Reply
          </button>
          <button
            onClick={handleExportCsv}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Safe CSV
          </button>
        </div>
      </div>

      {/* Main Split: Inbox + Detail Drawer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
            <span className="font-semibold text-slate-900">Response Inbox ({filtered.length})</span>
            <span>v2 Gmail Thread Sync: {state.settings.v2GmailReplySyncEnabled ? 'Enabled' : 'Disabled (v1 Manual)'}</span>
          </div>
          <div className="divide-y divide-slate-200 max-h-[600px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No feedback responses match your filters.
              </div>
            ) : (
              filtered.map((r) => {
                const cust = state.customers.find((c) => c.id === r.customerId);
                const selected = r.id === activeResponse?.id;
                return (
                  <button
                    key={r.id}
                    onClick={() => selectResponse(r)}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      selected ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 truncate">
                        {cust?.websiteTitle ?? 'Linked Customer'}
                      </span>
                      <span className="font-mono text-xs font-semibold tabular-nums text-slate-900 shrink-0">
                        {r.satisfactionRating ? `${r.satisfactionRating} / 5` : 'Unrated'}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      <span className="font-mono">{r.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{r.source === 'native_form' ? 'Native Form' : 'Direct Gmail Reply'}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          r.triageStatus === 'NEEDS_FOLLOW_UP'
                            ? 'text-red-700 font-medium'
                            : r.triageStatus === 'RESOLVED'
                            ? 'text-emerald-700 font-medium'
                            : ''
                        }
                      >
                        {r.triageStatus.replaceAll('_', ' ')}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-slate-700 line-clamp-2">
                      {r.difficulties || r.workingWell || r.featureRequests || 'No text response'}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          {!activeResponse ? (
            <p className="text-sm text-slate-500 text-center py-8">Select a feedback record to inspect and triage.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    {activeCustomer?.websiteTitle ?? activeResponse.customerId ?? 'Customer Response'}
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                    <span className="font-mono">{activeResponse.id}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{activeResponse.campaignId ?? 'Unlinked'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeResponse.source === 'native_form' ? 'Native Form (Opaque Token)' : 'Direct Gmail Reply'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{formatDateTime(activeResponse.submittedAt)}</span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-lg font-mono font-semibold tabular-nums text-slate-900">
                    {activeResponse.satisfactionRating ? `${activeResponse.satisfactionRating} / 5` : 'Unrated'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {activeResponse.unratedReason ? 'Not used enough to rate' : 'Overall satisfaction'}
                  </div>
                </div>
              </div>

              {/* Personal Follow-up Customer Context */}
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <span className="text-slate-500">Customer Contact:</span>{' '}
                  <span className="font-mono text-slate-900">
                    {maskEmailForRole(
                      activeResponse.preferredContactEmail ?? activeCustomer?.email ?? null,
                      canViewPii
                    )}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Follow-up Consent:</span>{' '}
                  <strong
                    className={
                      activeResponse.followUpConsent === 'yes' ? 'text-indigo-700' : 'text-slate-700'
                    }
                  >
                    {activeResponse.followUpConsent.toUpperCase()}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">Plan &amp; Status:</span>{' '}
                  <span className="text-slate-800">
                    {activeCustomer?.subscriptionPlan ?? 'Unknown'} · PWA {activeCustomer?.pwaLiveStatus ?? 'Unknown'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Gmail Thread ID:</span>{' '}
                  <span className="font-mono text-slate-700">{activeResponse.gmailThreadId ?? '—'}</span>
                </div>
              </div>

              {/* Raw Customer Answers (never altered) */}
              <div className="space-y-3 text-xs">
                <div>
                  <p className="font-semibold text-slate-500 mb-1">What is working well</p>
                  <p className="text-slate-800 bg-slate-50/70 border border-slate-200 rounded p-2.5">
                    {activeResponse.workingWell || '—'}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-slate-500 mb-1">Problems or difficulties</p>
                  <p className="text-slate-800 bg-slate-50/70 border border-slate-200 rounded p-2.5">
                    {activeResponse.difficulties || '—'}
                  </p>
                </div>
                <div>
                  <p className="font-semibold text-slate-500 mb-1">Feature requests &amp; improvements</p>
                  <p className="text-slate-800 bg-slate-50/70 border border-slate-200 rounded p-2.5">
                    {activeResponse.featureRequests || '—'}
                  </p>
                </div>
                {activeResponse.improvementAreas.length > 0 && (
                  <p className="text-slate-600">
                    <strong className="text-slate-700">Selected areas:</strong>{' '}
                    {activeResponse.improvementAreas.join(' · ')}
                  </p>
                )}
              </div>

              {/* Triage & Backlog Controls */}
              <div className="pt-4 border-t border-slate-200 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Triage Status</label>
                    <select
                      value={activeResponse.triageStatus}
                      disabled={!canTriage}
                      onChange={(e) =>
                        store.updateFeedbackTriage(activeResponse.id, {
                          triageStatus: e.target.value as TriageStatus,
                        })
                      }
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
                    >
                      <option value="NEW">New</option>
                      <option value="REVIEWED">Reviewed</option>
                      <option value="NEEDS_FOLLOW_UP">Needs Follow-Up</option>
                      <option value="PLANNED">Planned</option>
                      <option value="RESOLVED">Resolved</option>
                      <option value="ARCHIVED">Archived</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Linked Product Backlog Item</label>
                    <select
                      value={activeResponse.backlogItemId ?? ''}
                      disabled={!canTriage}
                      onChange={(e) =>
                        store.updateFeedbackTriage(activeResponse.id, {
                          backlogItemId: e.target.value || null,
                        })
                      }
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white disabled:bg-slate-50"
                    >
                      <option value="">Not linked to backlog</option>
                      {state.backlogItems.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.id}: {b.title}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <p className="font-medium text-slate-700 mb-1.5">Category Tags (toggle)</p>
                  <div className="flex flex-wrap gap-1.5">
                    {ALL_TAGS.map((tag) => {
                      const active = activeResponse.tags.includes(tag);
                      return (
                        <button
                          key={tag}
                          disabled={!canTriage}
                          onClick={() => toggleTag(tag)}
                          className={`px-2.5 py-1 rounded border text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {tag.replaceAll('_', ' ')}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">Internal Analyst Notes</label>
                  <div className="flex gap-2">
                    <input
                      value={notesDraft || activeResponse.analystNotes}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      disabled={!canTriage}
                      placeholder="Add internal follow-up notes..."
                      className="flex-1 px-3 py-1.5 border border-slate-300 rounded-md"
                    />
                    <button
                      disabled={!canTriage || savingNote}
                      onClick={async () => {
                        setSavingNote(true);
                        try {
                          await store.updateFeedbackTriage(activeResponse.id, { analystNotes: notesDraft });
                        } finally {
                          setSavingNote(false);
                        }
                      }}
                      className="px-3 py-1.5 font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
                    >
                      {savingNote ? 'Saving…' : 'Save Note'}
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Product Improvement Backlog (counts distinct linked responses) */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Product Improvement Backlog</h3>
            <p className="text-xs text-slate-500">
              Counts distinct linked feedback responses (never double-counted by multiple tags)
            </p>
          </div>
          <button
            onClick={() => setShowBacklogModal(true)}
            disabled={!canTriage}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Backlog Item
          </button>
        </div>

        <div className="divide-y divide-slate-200 text-xs">
          {state.backlogItems.map((item) => {
            const distinctCount = new Set(
              state.feedbackResponses
                .filter((r) => r.backlogItemId === item.id)
                .map((r) => r.id)
            ).size;
            return (
              <div key={item.id} className="py-2.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <span className="font-mono text-slate-500 mr-2">{item.id}</span>
                  <span className="font-medium text-slate-900">{item.title}</span>
                  <span className="text-slate-500 ml-2">
                    · {item.category} · priority {item.priority}
                  </span>
                </div>
                <span className="font-mono tabular-nums font-semibold text-indigo-700 shrink-0">
                  {distinctCount} distinct response{distinctCount === 1 ? '' : 's'}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Manual Gmail Reply Modal */}
      {showReplyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Log Direct Customer Gmail Reply (v1 Manual Ingestion)
              </h3>
              <button onClick={() => setShowReplyModal(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Records a customer reply received directly in Gmail and maps it to their Customer ID, Campaign ID, and
              Gmail Thread ID without requiring full personal inbox read permissions.
            </p>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Customer</label>
                  <select
                    value={replyCustomerId}
                    onChange={(e) => setReplyCustomerId(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {state.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.websiteTitle ?? c.id} ({c.id})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Campaign</label>
                  <select
                    value={replyCampaignId}
                    onChange={(e) => setReplyCampaignId(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    {state.campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.id}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Inferred / Stated Rating</label>
                  <select
                    value={replyRating}
                    onChange={(e) => setReplyRating(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="">Unrated</option>
                    <option value="5">5 — Very satisfied</option>
                    <option value="4">4 — Satisfied</option>
                    <option value="3">3 — Neutral</option>
                    <option value="2">2 — Dissatisfied</option>
                    <option value="1">1 — Very dissatisfied</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Requested Follow-Up?</label>
                  <select
                    value={replyFollowUp}
                    onChange={(e) => setReplyFollowUp(e.target.value as 'yes' | 'no' | 'unset')}
                    className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                  >
                    <option value="yes">Yes — Reach out</option>
                    <option value="no">No</option>
                    <option value="unset">Not stated</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">What&apos;s working well</label>
                <textarea
                  rows={2}
                  value={replyWell}
                  onChange={(e) => setReplyWell(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Problems / difficulties mentioned</label>
                <textarea
                  rows={2}
                  value={replyDiff}
                  onChange={(e) => setReplyDiff(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Feature requests</label>
                <input
                  value={replyFeat}
                  onChange={(e) => setReplyFeat(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setShowReplyModal(false)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md text-slate-700"
              >
                Cancel
              </button>
              <button
                disabled={savingReply}
                onClick={async () => {
                  setSavingReply(true);
                  try {
                    await store.logManualEmailReply({
                      customerId: replyCustomerId,
                      campaignId: replyCampaignId,
                      rating: replyRating ? (Number(replyRating) as 1 | 2 | 3 | 4 | 5) : null,
                      workingWell: replyWell,
                      difficulties: replyDiff,
                      featureRequests: replyFeat,
                      followUpConsent: replyFollowUp,
                    });
                    setReplyWell('');
                    setReplyDiff('');
                    setReplyFeat('');
                    setShowReplyModal(false);
                  } finally {
                    setSavingReply(false);
                  }
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {savingReply ? 'Saving…' : 'Save Gmail Reply'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Backlog Item Modal */}
      {showBacklogModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Create Product Backlog Item</h3>
              <button onClick={() => setShowBacklogModal(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Title</label>
              <input
                value={newBacklogTitle}
                onChange={(e) => setNewBacklogTitle(e.target.value)}
                placeholder="e.g., Add automatic PNG-to-512px icon resizer"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Category</label>
                <select
                  value={newBacklogCat}
                  onChange={(e) => setNewBacklogCat(e.target.value as FeedbackTag)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  {ALL_TAGS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Priority</label>
                <select
                  value={newBacklogPriority}
                  onChange={(e) => setNewBacklogPriority(e.target.value as 'high' | 'medium' | 'low')}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setShowBacklogModal(false)}
                className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700"
              >
                Cancel
              </button>
              <button
                disabled={!newBacklogTitle.trim() || savingBacklog}
                onClick={async () => {
                  setSavingBacklog(true);
                  try {
                    await store.createBacklogItem(newBacklogTitle, newBacklogCat, newBacklogPriority);
                    setNewBacklogTitle('');
                    setShowBacklogModal(false);
                  } finally {
                    setSavingBacklog(false);
                  }
                }}
                className="px-3.5 py-1.5 font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {savingBacklog ? 'Creating…' : 'Create Item'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
