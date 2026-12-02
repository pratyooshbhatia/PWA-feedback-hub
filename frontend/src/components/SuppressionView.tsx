import { useMemo, useState } from 'react';
import { Download, Plus, RotateCcw, Search, ShieldOff, X } from 'lucide-react';
import {
  buildSafeCsv,
  formatDateTime,
  getOptOutScopeLabel,
  maskEmailForRole,
  triggerFileDownload,
} from '../../../shared/domain';
import type { OptOutScope, SuppressionRecord } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface SuppressionViewProps {
  store: HubStore;
}

export function SuppressionView({ store }: SuppressionViewProps) {
  const { state, can, notify } = store;
  const canManage = can('manage_suppressions');
  const canViewPii = can('view_pii');

  const [query, setQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | OptOutScope>('ALL');
  const [showAddModal, setShowAddModal] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newScope, setNewScope] = useState<OptOutScope>('all');
  const [newReason, setNewReason] = useState('');

  const [restoreTarget, setRestoreTarget] = useState<SuppressionRecord | null>(null);
  const [consentProof, setConsentProof] = useState('');
  const [historyTarget, setHistoryTarget] = useState<SuppressionRecord | null>(null);
  const [savingSuppression, setSavingSuppression] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.suppressions.filter((s) => {
      if (scopeFilter !== 'ALL' && s.scope !== scopeFilter) return false;
      if (!q) return true;
      const cust = state.customers.find((c) => c.id === s.customerId);
      return (
        s.normalizedEmail.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        (cust?.websiteTitle ?? '').toLowerCase().includes(q)
      );
    });
  }, [query, scopeFilter, state.customers, state.suppressions]);

  const handleExportCsv = () => {
    if (!can('export_csv')) {
      notify('error', 'Your role does not permit CSV exports.');
      return;
    }
    const headers = [
      'Suppression ID',
      'Normalized Email',
      'Customer ID',
      'Scope',
      'Source',
      'Campaign ID',
      'Active',
      'Created At',
      'Updated At',
      'Reason',
      'Consent Restoration Note',
    ];
    const rows = filtered.map((s) => [
      s.id,
      s.normalizedEmail,
      s.customerId ?? '',
      s.scope,
      s.source,
      s.campaignId ?? '',
      s.active ? 'Active' : 'Restored with Consent',
      s.createdAt,
      s.updatedAt,
      s.reason,
      s.consentRestorationNote ?? '',
    ]);
    triggerFileDownload(
      'pwa-feedback-hub-suppressions.csv',
      buildSafeCsv(headers, rows),
      'text/csv;charset=utf-8'
    );
    notify('success', `Exported ${filtered.length} suppression records safely.`);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search suppressed email or business..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-indigo-500 outline-none"
            />
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md text-xs">
            {(
              [
                ['ALL', 'All Scopes'],
                ['all', 'All Comms'],
                ['feedback', 'Feedback Only'],
                ['newsletter', 'Newsletter Only'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setScopeFilter(k)}
                className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                  scopeFilter === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowAddModal(true)}
            disabled={!canManage}
            className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Suppression
          </button>
          <button
            onClick={handleExportCsv}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Safe CSV
          </button>
        </div>
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-xs text-slate-700 flex items-start gap-2.5">
        <ShieldOff className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
        <span>
          Suppression records immediately block future campaigns—including previously approved and queued drafts—are
          revalidated immediately before every Gmail dispatch, and survive Google Sheet re-imports and database
          restores. Restoring eligibility requires documented customer consent.
        </span>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-3">Email &amp; Customer</th>
                <th className="py-2.5 px-3">Opt-Out Scope</th>
                <th className="py-2.5 px-3">Source &amp; Campaign</th>
                <th className="py-2.5 px-3">State</th>
                <th className="py-2.5 px-3">Updated</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No suppression records match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const cust = state.customers.find((c) => c.id === s.customerId);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3 align-top">
                        <p className="font-mono font-medium text-slate-900">
                          {maskEmailForRole(s.normalizedEmail, canViewPii)}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {cust ? `${cust.websiteTitle ?? cust.id} (${cust.id})` : 'External / unmapped email'}
                        </p>
                      </td>
                      <td className="py-3 px-3 align-top font-medium text-slate-800">
                        {getOptOutScopeLabel(s.scope)}
                      </td>
                      <td className="py-3 px-3 align-top text-slate-600">
                        <div>{s.source.replaceAll('_', ' ')}</div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {s.campaignId ?? 'Global'}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <span className={s.active ? 'text-red-700 font-semibold' : 'text-emerald-700 font-medium'}>
                          {s.active ? 'Suppressed (Active)' : 'Restored w/ Consent'}
                        </span>
                      </td>
                      <td className="py-3 px-3 align-top font-mono tabular-nums text-slate-500">
                        {formatDateTime(s.updatedAt)}
                      </td>
                      <td className="py-3 px-3 align-top text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() => setHistoryTarget(s)}
                          className="px-2.5 py-1 text-xs border border-slate-200 rounded bg-white hover:bg-slate-50 text-slate-700"
                        >
                          Audit ({s.history.length})
                        </button>
                        {s.active && (
                          <button
                            disabled={!canManage}
                            onClick={() => {
                              setRestoreTarget(s);
                              setConsentProof('');
                            }}
                            className="px-2.5 py-1 text-xs border border-amber-200 rounded bg-amber-50 hover:bg-amber-100 text-amber-900 disabled:opacity-40 inline-flex items-center gap-1"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Restore w/ Consent
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Manual Suppression Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Add Email to Suppression List</h3>
              <button onClick={() => setShowAddModal(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Email Address</label>
              <input
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="customer@example.com"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Suppression Scope</label>
              <select
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as OptOutScope)}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white"
              >
                <option value="all">All communications from this platform</option>
                <option value="feedback">Feedback outreach only</option>
                <option value="newsletter">Product newsletters only</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Reason / Source</label>
              <input
                value={newReason}
                onChange={(e) => setNewReason(e.target.value)}
                placeholder="e.g., Customer replied via Gmail asking not to receive emails"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setShowAddModal(false)}
                className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700"
              >
                Cancel
              </button>
              <button
                disabled={!newEmail.trim() || savingSuppression}
                onClick={async () => {
                  if (savingSuppression) return;
                  setSavingSuppression(true);
                  try {
                    await store.addManualSuppression(newEmail, newScope, 'manual_admin', newReason);
                    setNewEmail('');
                    setNewReason('');
                    setShowAddModal(false);
                  } finally {
                    setSavingSuppression(false);
                  }
                }}
                className="px-3.5 py-1.5 font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-40"
              >
                {savingSuppression ? 'Saving…' : 'Suppress Immediately'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Consent-Gated Restore Modal */}
      {restoreTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Restore Eligibility (Documented Consent Required)
              </h3>
              <button onClick={() => setRestoreTarget(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600">
              Automatic resubscription is disabled. Record explicit proof that{' '}
              <strong className="font-mono">{maskEmailForRole(restoreTarget.normalizedEmail, canViewPii)}</strong>{' '}
              requested to receive communications again.
            </p>
            <textarea
              rows={3}
              value={consentProof}
              onChange={(e) => setConsentProof(e.target.value)}
              placeholder="e.g., Customer emailed support on 2026-12-02 requesting to rejoin product updates (Ticket #412)."
              className="w-full px-3 py-2 border border-slate-300 rounded-md"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setRestoreTarget(null)}
                className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700"
              >
                Cancel
              </button>
              <button
                disabled={consentProof.trim().length < 10 || savingSuppression}
                onClick={async () => {
                  if (savingSuppression) return;
                  setSavingSuppression(true);
                  try {
                    await store.restoreSuppressionWithConsent(restoreTarget.id, consentProof);
                    setRestoreTarget(null);
                  } finally {
                    setSavingSuppression(false);
                  }
                }}
                className="px-3.5 py-1.5 font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {savingSuppression ? 'Restoring…' : 'Record Consent & Restore'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Suppression Audit History — {historyTarget.id}
              </h3>
              <button onClick={() => setHistoryTarget(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-slate-200">
              {historyTarget.history.map((h, i) => (
                <div key={i} className="py-2.5 space-y-0.5">
                  <div className="flex items-center justify-between font-mono text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-800">{h.action}</span>
                    <span>{formatDateTime(h.at)}</span>
                  </div>
                  <p className="text-slate-700">{h.note}</p>
                  <p className="text-[11px] text-slate-500">Actor: {h.actor}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
