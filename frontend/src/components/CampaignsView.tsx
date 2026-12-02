import { useMemo, useState } from 'react';
import {
  Copy,
  FlaskConical,
  Pause,
  Play,
  Plus,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  computeHubMetrics,
  formatDateShort,
  isCustomerEligible,
  maskEmailForRole,
} from '../../../shared/domain';
import type { Campaign, CampaignType } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface CampaignsViewProps {
  store: HubStore;
}

export function CampaignsView({ store }: CampaignsViewProps) {
  const { state, can } = store;
  const canManage = can('manage_campaigns');
  const canViewPii = can('view_pii');

  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | CampaignType>('ALL');
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(state.campaigns[0]?.id ?? '');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingCampaign, setCreatingCampaign] = useState(false);
  const [runningDryRun, setRunningDryRun] = useState(false);
  const [dryRunCampaign, setDryRunCampaign] = useState<Campaign | null>(null);

  // Create form state
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<CampaignType>('FEEDBACK_OUTREACH');
  const [newTemplateId, setNewTemplateId] = useState(state.templates[0]?.id ?? '');
  const [newSenderId, setNewSenderId] = useState(
    state.senderProfiles.find((s) => s.isDefault)?.id ?? state.senderProfiles[0]?.id ?? ''
  );
  const [newCap, setNewCap] = useState(15);

  const filteredCampaigns = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.campaigns.filter((c) => {
      if (typeFilter !== 'ALL' && c.campaignType !== typeFilter) return false;
      if (!q) return true;
      return c.id.toLowerCase().includes(q) || c.name.toLowerCase().includes(q);
    });
  }, [query, state.campaigns, typeFilter]);

  const activeCampaign =
    state.campaigns.find((c) => c.id === selectedCampaignId) ?? filteredCampaigns[0];

  // Unified Cross-Mapping rows: Customer ↔ Campaign ↔ Invitation ↔ Draft ↔ Message ↔ Gmail Thread ↔ Response
  const traceRows = useMemo(() => {
    if (!activeCampaign) return [];
    const campInvitations = state.invitations.filter((i) => i.campaignId === activeCampaign.id);
    return campInvitations.map((inv) => {
      const customer = state.customers.find((c) => c.id === inv.customerId);
      const draft = state.drafts.find((d) => d.invitationId === inv.id);
      const attempt = state.sendAttempts.find((a) => a.invitationId === inv.id && !a.isTestSend);
      const response = state.feedbackResponses.find((r) => r.invitationId === inv.id);
      const optOut = state.suppressions.find(
        (s) => s.active && s.normalizedEmail === inv.normalizedEmail
      );
      return { inv, customer, draft, attempt, response, optOut };
    });
  }, [activeCampaign, state]);

  const dryRunSummary = useMemo(() => {
    if (!dryRunCampaign) return null;
    let eligible = 0;
    let excluded = 0;
    let suppressed = 0;
    let duplicates = 0;
    const seenEmails = new Set<string>();
    for (const c of state.customers) {
      const check = isCustomerEligible(c, dryRunCampaign.campaignType, state.suppressions);
      if (!check.eligible) {
        excluded++;
        if (check.reasons.some((r) => r.startsWith('Suppressed'))) suppressed++;
      } else if (c.normalizedEmail && seenEmails.has(c.normalizedEmail)) {
        duplicates++;
      } else {
        if (c.normalizedEmail) seenEmails.add(c.normalizedEmail);
        eligible++;
      }
    }
    const approvedDrafts = state.drafts.filter(
      (d) => d.campaignId === dryRunCampaign.id && d.status === 'APPROVED'
    );
    const estDays = Math.max(1, Math.ceil(eligible / Math.max(1, dryRunCampaign.dailyCap)));
    return { eligible, excluded, suppressed, duplicates, approvedCount: approvedDrafts.length, estDays };
  }, [dryRunCampaign, state.customers, state.drafts, state.suppressions]);

  const handleCreate = async () => {
    if (!newName.trim() || creatingCampaign) return;
    setCreatingCampaign(true);
    try {
      const resolvedTemplateId = newTemplateId || state.templates[0]?.id || '';
      const resolvedSenderId =
        newSenderId ||
        state.senderProfiles.find((s) => s.isDefault)?.id ||
        state.senderProfiles[0]?.id ||
        '';
      await store.createCampaign({
        name: newName.trim(),
        campaignType: newType,
        templateVersionId: resolvedTemplateId,
        senderProfileId: resolvedSenderId,
        dailyCap: newCap,
        timezone: 'Asia/Kolkata',
      });
      setNewName('');
      setShowCreateModal(false);
    } finally {
      setCreatingCampaign(false);
    }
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
              placeholder="Search current & previous campaigns..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-indigo-500 outline-none"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md text-xs">
            {(
              [
                ['ALL', 'All Campaigns'],
                ['FEEDBACK_OUTREACH', 'Feedback Outreach'],
                ['PRODUCT_UPDATE_NEWSLETTER', 'Feature Newsletters'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setTypeFilter(k)}
                className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                  typeFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <button
          onClick={() => setShowCreateModal(true)}
          disabled={!canManage}
          className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" />
          New Campaign Cohort
        </button>
      </div>

      {/* Campaign Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {filteredCampaigns.map((camp) => {
          const metrics = computeHubMetrics(state, camp.id);
          const sender = state.senderProfiles.find((s) => s.id === camp.senderProfileId);
          const isSelected = camp.id === activeCampaign?.id;
          return (
            <div
              key={camp.id}
              onClick={() => setSelectedCampaignId(camp.id)}
              className={`bg-white border rounded-lg p-4 space-y-3 cursor-pointer transition-colors ${
                isSelected ? 'border-indigo-500 ring-1 ring-indigo-500/20' : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[11px] text-slate-500 font-mono">
                    <span>{camp.id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{camp.campaignType === 'PRODUCT_UPDATE_NEWSLETTER' ? 'Newsletter (Opt-In)' : 'Feedback'}</span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{camp.name}</h3>
                </div>
                <span
                  className={`text-xs font-semibold shrink-0 ${
                    camp.status === 'ACTIVE'
                      ? 'text-emerald-700'
                      : camp.status === 'PAUSED'
                      ? 'text-amber-800'
                      : camp.status === 'COMPLETED'
                      ? 'text-indigo-700'
                      : 'text-slate-500'
                  }`}
                >
                  {camp.status}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 py-2.5 border-y border-slate-200 text-xs">
                <div>
                  <p className="text-[11px] text-slate-500">Gmail Sent</p>
                  <p className="font-mono font-semibold tabular-nums text-slate-900">
                    {metrics.acceptedByGmail}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Response Rate</p>
                  <p className="font-mono font-semibold tabular-nums text-slate-900">
                    {metrics.uniqueResponseRate !== null ? `${metrics.uniqueResponseRate.toFixed(0)}%` : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Opt-Out Rate</p>
                  <p className="font-mono font-semibold tabular-nums text-slate-900">
                    {metrics.optOutRate !== null ? `${metrics.optOutRate.toFixed(0)}%` : '—'}
                  </p>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 space-y-0.5">
                <p className="truncate">
                  From: <span className="font-mono text-slate-700">{sender?.fromEmail ?? 'Default'}</span>
                </p>
                <p>
                  Cap: <span className="font-mono">{camp.dailyCap}/day</span> · {camp.timezone} · Created{' '}
                  {formatDateShort(camp.createdAt)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                <button
                  onClick={() => setDryRunCampaign(camp)}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <FlaskConical className="w-3.5 h-3.5 text-indigo-600" />
                  Dry Run
                </button>
                {camp.status === 'ACTIVE' ? (
                  <button
                    onClick={() => store.updateCampaignStatus(camp.id, 'PAUSED')}
                    disabled={!canManage}
                    className="px-2.5 py-1 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause
                  </button>
                ) : camp.status !== 'COMPLETED' && camp.status !== 'CANCELLED' ? (
                  <button
                    onClick={() => store.updateCampaignStatus(camp.id, 'ACTIVE')}
                    disabled={!canManage}
                    className="px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Start Campaign
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      {/* Unified Traceability Explorer: Campaign ↔ Message ↔ Gmail Thread ↔ Response */}
      {activeCampaign && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Unified Campaign Traceability — {activeCampaign.id} ({activeCampaign.name})
              </h3>
              <p className="text-xs text-slate-500">
                Every customer mapped to exact Draft Version, Message ID, Gmail Thread ID, Opt-out status, and Response ID
              </p>
            </div>
            <span className="text-xs font-mono text-slate-600 tabular-nums">
              {traceRows.length} linked invitation{traceRows.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Draft &amp; Approval</th>
                  <th className="py-2.5 px-3">Message / Gmail Thread ID</th>
                  <th className="py-2.5 px-3">Linked Response</th>
                  <th className="py-2.5 px-3">Suppression</th>
                  <th className="py-2.5 px-3 text-right">Draft Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-xs">
                {traceRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No invitations generated for this cohort yet. Run Dry Run to verify eligible recipients.
                    </td>
                  </tr>
                ) : (
                  traceRows.map(({ inv, customer, draft, attempt, response, optOut }) => (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 align-top">
                        <p className="font-medium text-slate-900">
                          {customer?.websiteTitle ?? inv.customerId}
                        </p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {inv.customerId} · {maskEmailForRole(inv.normalizedEmail, canViewPii)}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 align-top font-mono text-[11px]">
                        <div className="text-slate-900">
                          {draft ? `${draft.id} (v${draft.versionNumber})` : '—'}
                        </div>
                        <div className="text-slate-500">{draft?.status ?? 'Pending'}</div>
                      </td>
                      <td className="py-2.5 px-3 align-top font-mono text-[11px]">
                        <div className="text-slate-900">{attempt?.id ?? 'Not dispatched'}</div>
                        <div className="text-slate-500">{attempt?.gmailThreadId ?? '—'}</div>
                      </td>
                      <td className="py-2.5 px-3 align-top text-xs">
                        {response ? (
                          <div>
                            <span className="font-mono font-semibold text-indigo-700">{response.id}</span>
                            <span className="text-slate-500">
                              {' '}
                              · {response.satisfactionRating ? `${response.satisfactionRating}/5` : 'Unrated'} ·{' '}
                              {response.source === 'native_form' ? 'Form' : 'Gmail Reply'}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">No response yet</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-top text-xs">
                        {optOut ? (
                          <span className="text-red-700 font-medium">Opted out ({optOut.scope})</span>
                        ) : (
                          <span className="text-slate-500">Clear</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 align-top text-right">
                        {draft && (
                          <button
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(`Subject: ${draft.subject}\n\n${draft.renderedBody}`);
                                store.notify('info', `Copied draft ${draft.id} to clipboard.`);
                              } catch {
                                store.notify('warning', 'Clipboard unavailable in this browser context.');
                              }
                            }}
                            className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Copy className="w-3 h-3 text-indigo-600" />
                            Copy Draft
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Dry Run Modal */}
      {dryRunCampaign && dryRunSummary && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Pre-Launch Dry Run — {dryRunCampaign.id}
              </h3>
              <button onClick={() => setDryRunCampaign(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-950 flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                Dry Run checks eligibility, opt-in gates, global suppressions, duplicate email holds, and daily cap
                pacing without sending any emails.
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="border border-slate-200 rounded-md p-3">
                <p className="text-slate-500">Eligible Unique Recipients</p>
                <p className="text-lg font-mono font-semibold text-emerald-700 tabular-nums">
                  {dryRunSummary.eligible}
                </p>
              </div>
              <div className="border border-slate-200 rounded-md p-3">
                <p className="text-slate-500">Excluded / Unknown / Opt-Out</p>
                <p className="text-lg font-mono font-semibold text-red-700 tabular-nums">
                  {dryRunSummary.excluded} ({dryRunSummary.suppressed} suppressed)
                </p>
              </div>
              <div className="border border-slate-200 rounded-md p-3">
                <p className="text-slate-500">Shared-Email Duplicate Holds</p>
                <p className="text-lg font-mono font-semibold text-amber-800 tabular-nums">
                  {dryRunSummary.duplicates}
                </p>
              </div>
              <div className="border border-slate-200 rounded-md p-3">
                <p className="text-slate-500">Estimated Duration</p>
                <p className="text-lg font-mono font-semibold text-slate-900 tabular-nums">
                  ~{dryRunSummary.estDays} day{dryRunSummary.estDays === 1 ? '' : 's'} ({dryRunCampaign.dailyCap}/day)
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600">
              Currently <strong>{dryRunSummary.approvedCount}</strong> exact draft(s) approved in this cohort.
              {dryRunCampaign.campaignType === 'PRODUCT_UPDATE_NEWSLETTER' &&
                ' Feature Newsletter enforces strict separate newsletter opt-in verification.'}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setDryRunCampaign(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Close
              </button>
              <button
                disabled={!canManage || runningDryRun}
                onClick={async () => {
                  setRunningDryRun(true);
                  try {
                    await store.runLiveDryRun(dryRunCampaign.id);
                    setDryRunCampaign(null);
                  } finally {
                    setRunningDryRun(false);
                  }
                }}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {runningDryRun ? 'Verifying…' : 'Verify Live Dry-Run in Supabase'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Campaign Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Create Campaign Cohort</h3>
              <button onClick={() => setShowCreateModal(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Campaign Name</label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Pilot Cohort B — Pro Monthly Merchants"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Campaign Type</label>
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as CampaignType)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="FEEDBACK_OUTREACH">1-to-1 Feedback Outreach (V1)</option>
                  <option value="PRODUCT_UPDATE_NEWSLETTER">Feature Release Newsletter (Opt-In Only)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Template Version</label>
                <select
                  value={newTemplateId}
                  onChange={(e) => setNewTemplateId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  {state.templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (v{t.versionNumber})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Sender Profile (&ldquo;From&rdquo; Email)</label>
                <select
                  value={newSenderId}
                  onChange={(e) => setNewSenderId(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  {state.senderProfiles.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label} — {s.fromEmail}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Daily Send Cap (recommended 10–20 for personal Gmail pilot)
                </label>
                <input
                  type="number"
                  min={1}
                  max={state.settings.maxAppRolling24hCap}
                  value={newCap}
                  onChange={(e) => setNewCap(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setShowCreateModal(false)}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleCreate()}
                disabled={!newName.trim() || creatingCampaign}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {creatingCampaign ? 'Creating…' : 'Create Draft Cohort'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
