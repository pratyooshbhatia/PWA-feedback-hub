import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, X } from 'lucide-react';
import { formatDateTime, maskEmailForRole } from '../../../shared/domain';
import type { SendAttempt } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface SentErrorsViewProps {
  store: HubStore;
}

export function SentErrorsView({ store }: SentErrorsViewProps) {
  const { state, can } = store;
  const canViewPii = can('view_pii');
  const canManage = can('manage_campaigns');
  const [filter, setFilter] = useState<'ALL' | 'SENT' | 'DELIVERY_UNKNOWN' | 'TEST'>('ALL');
  const [snapshotModal, setSnapshotModal] = useState<SendAttempt | null>(null);

  const filtered = state.sendAttempts.filter((a) => {
    if (filter === 'SENT') return a.status === 'SENT' && !a.isTestSend;
    if (filter === 'DELIVERY_UNKNOWN') return a.status === 'DELIVERY_UNKNOWN';
    if (filter === 'TEST') return a.isTestSend;
    return true;
  });

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Sent History, Message IDs &amp; Ambiguous Holds</h2>
          <p className="text-xs text-slate-500">
            Gmail acceptance is not confirmed delivery. Timeout holds (<span className="font-mono">DELIVERY_UNKNOWN</span>) never auto-retry.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(
            [
              ['ALL', 'All Attempts'],
              ['SENT', 'Accepted by Gmail'],
              ['DELIVERY_UNKNOWN', 'Delivery Unknown'],
              ['TEST', 'Admin Test Sends'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                filter === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-3">Message / Campaign ID</th>
                <th className="py-2.5 px-3">Recipient (Single To)</th>
                <th className="py-2.5 px-3">Gmail Message &amp; Thread ID</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Timestamp</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No send attempts match this filter.
                  </td>
                </tr>
              ) : (
                filtered.map((attempt) => {
                  const linkedResp = state.feedbackResponses.find(
                    (r) => r.invitationId === attempt.invitationId && !attempt.isTestSend
                  );
                  return (
                    <tr key={attempt.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-3 align-top">
                        <p className="font-mono font-medium text-slate-900">{attempt.id}</p>
                        <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                          {attempt.campaignId} · {attempt.draftVersionId}
                          {attempt.isTestSend ? ' · TEST' : ''}
                        </p>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <p className="font-mono text-slate-800">
                          {maskEmailForRole(attempt.toEmail, canViewPii)}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">From: {attempt.fromEmail}</p>
                      </td>
                      <td className="py-3 px-3 align-top font-mono text-[11px] text-slate-700">
                        <div>Msg: {attempt.gmailMessageId ?? 'Pending reconciliation'}</div>
                        <div className="text-slate-500">Thr: {attempt.gmailThreadId ?? '—'}</div>
                        {linkedResp && (
                          <div className="text-indigo-700 mt-0.5">Linked Response: {linkedResp.id}</div>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top">
                        {attempt.status === 'SENT' ? (
                          <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Accepted by Gmail
                          </span>
                        ) : attempt.status === 'DELIVERY_UNKNOWN' ? (
                          <div className="space-y-1">
                            <span className="text-amber-800 font-semibold inline-flex items-center gap-1">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              DELIVERY_UNKNOWN
                            </span>
                            <p className="text-[11px] text-slate-600 max-w-[240px]">
                              {attempt.errorMessage}
                            </p>
                          </div>
                        ) : (
                          <span className="text-red-700 font-medium">FAILED_SAFE</span>
                        )}
                      </td>
                      <td className="py-3 px-3 align-top font-mono tabular-nums text-slate-600">
                        {formatDateTime(attempt.attemptedAt)}
                      </td>
                      <td className="py-3 px-3 align-top text-right space-y-1.5">
                        <button
                          onClick={() => setSnapshotModal(attempt)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Snapshot
                        </button>
                        {attempt.status === 'DELIVERY_UNKNOWN' && canManage && (
                          <div className="flex items-center justify-end gap-1.5 pt-1">
                            <button
                              onClick={() => store.reconcileDeliveryUnknown(attempt.id, 'SENT')}
                              className="px-2 py-1 text-[11px] font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 whitespace-nowrap"
                            >
                              Found in Sent
                            </button>
                            <button
                              onClick={() => store.reconcileDeliveryUnknown(attempt.id, 'FAILED_SAFE')}
                              className="px-2 py-1 text-[11px] font-medium text-red-800 bg-red-50 border border-red-200 rounded hover:bg-red-100 whitespace-nowrap"
                            >
                              Not Sent
                            </button>
                          </div>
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

      {snapshotModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Immutable Sent Snapshot — {snapshotModal.id}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  Approved hash: {snapshotModal.approvedHash}
                </p>
              </div>
              <button onClick={() => setSnapshotModal(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 space-y-1 border-y border-slate-200 py-2.5 font-mono">
              <div>From: {snapshotModal.fromEmail}</div>
              <div>To: {maskEmailForRole(snapshotModal.toEmail, canViewPii)} (1 recipient, no CC/BCC)</div>
              <div>Subject: {snapshotModal.subjectSnapshot}</div>
            </div>
            <pre className="text-xs font-mono whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-md p-3.5 max-h-80 overflow-y-auto text-slate-800">
              {snapshotModal.bodySnapshot}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
