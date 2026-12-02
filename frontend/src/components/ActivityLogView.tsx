import { useMemo, useState } from 'react';
import { Download, RefreshCw, Search } from 'lucide-react';
import { buildSafeCsv, formatDateTime, triggerFileDownload } from '../../../shared/domain';
import type { AuditActorRole, AuditCategory } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface ActivityLogViewProps {
  store: HubStore;
}

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  auth: 'Auth & Security',
  import: 'Customers & Imports',
  research: 'Website Research',
  draft: 'Drafts & Approvals',
  campaign: 'Campaigns & Sends',
  feedback: 'Feedback & Backlog',
  suppression: 'Suppression & Opt-outs',
  team: 'Team & RBAC',
  settings: 'Settings & Tokens',
  backup: 'Backup & Recovery',
  export: 'Exports & Copies',
};

const ROLE_BADGE_STYLES: Record<AuditActorRole, string> = {
  OWNER: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  ADMIN: 'bg-slate-100 text-slate-800 border-slate-200',
  REVIEWER: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  ANALYST: 'bg-sky-50 text-sky-800 border-sky-200',
  N8N_WORKER: 'bg-amber-50 text-amber-900 border-amber-200',
  CUSTOMER_PUBLIC: 'bg-violet-50 text-violet-800 border-violet-200',
  SYSTEM: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function ActivityLogView({ store }: ActivityLogViewProps) {
  const { state, notify } = store;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'ALL' | AuditCategory>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | AuditActorRole>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.auditEvents.filter((ev) => {
      if (category !== 'ALL' && ev.category !== category) return false;
      if (roleFilter !== 'ALL' && ev.actorRole !== roleFilter) return false;
      if (!q) return true;
      return (
        ev.action.toLowerCase().includes(q) ||
        ev.summary.toLowerCase().includes(q) ||
        ev.actorName.toLowerCase().includes(q) ||
        ev.actorRole.toLowerCase().includes(q) ||
        ev.targetId.toLowerCase().includes(q)
      );
    });
  }, [category, query, roleFilter, state.auditEvents]);

  const handleExportCsv = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const csv = buildSafeCsv(
      ['Event ID', 'Timestamp', 'Actor', 'Role', 'Category', 'Action', 'Target ID', 'Summary'],
      filtered.map((ev) => [
        ev.id,
        ev.at,
        ev.actorName,
        ev.actorRole,
        ev.category,
        ev.action,
        ev.targetId,
        ev.summary,
      ])
    );
    triggerFileDownload(`pwa-feedback-hub-activity-log-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
    void store.logClientAction(
      'AUDIT_LOG_EXPORTED',
      'audit_events',
      `csv:${filtered.length}`,
      `Exported ${filtered.length} activity log event(s) to CSV.`
    );
    notify('success', `Exported ${filtered.length} audit event(s) to CSV.`);
  };

  const handleExportJson = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    triggerFileDownload(
      `pwa-feedback-hub-activity-log-${stamp}.json`,
      JSON.stringify({ exportedAt: new Date().toISOString(), count: filtered.length, events: filtered }, null, 2),
      'application/json'
    );
    void store.logClientAction(
      'AUDIT_LOG_EXPORTED',
      'audit_events',
      `json:${filtered.length}`,
      `Exported ${filtered.length} activity log event(s) to JSON.`
    );
    notify('success', `Exported ${filtered.length} audit event(s) to JSON.`);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search action, actor, target ID, details..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-indigo-500 outline-none"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as 'ALL' | AuditCategory)}
            aria-label="Filter by category"
            className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">All categories ({state.auditEvents.length})</option>
            {(Object.keys(CATEGORY_LABELS) as AuditCategory[]).map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as 'ALL' | AuditActorRole)}
            aria-label="Filter by actor role"
            className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">All roles</option>
            <option value="OWNER">OWNER</option>
            <option value="ADMIN">ADMIN</option>
            <option value="REVIEWER">REVIEWER</option>
            <option value="ANALYST">ANALYST</option>
            <option value="N8N_WORKER">N8N_WORKER</option>
            <option value="CUSTOMER_PUBLIC">CUSTOMER_PUBLIC</option>
            <option value="SYSTEM">SYSTEM</option>
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            onClick={() => void store.refreshLiveWorkspace(true)}
            disabled={store.liveLoading}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${store.liveLoading ? 'animate-spin' : ''}`} />
            {store.liveLoading ? 'Refreshing…' : 'Refresh Logs'}
          </button>
          <button
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          <button
            onClick={handleExportJson}
            disabled={filtered.length === 0}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-2 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Showing <strong>{filtered.length}</strong> of <strong>{state.auditEvents.length}</strong> recorded events
            (latest 500 persisted in Supabase)
          </span>
          <span className="text-[11px] text-slate-500">All credentials &amp; opaque tokens automatically redacted</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Actor &amp; Role</th>
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Target</th>
                <th className="py-2.5 px-4">Redacted Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No activity events match your current filters.
                  </td>
                </tr>
              ) : (
                filtered.map((ev) => (
                  <tr key={ev.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatDateTime(ev.at)}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-slate-900">{ev.actorName}</span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-mono border rounded ${
                            ROLE_BADGE_STYLES[ev.actorRole] ?? ROLE_BADGE_STYLES.SYSTEM
                          }`}
                        >
                          {ev.actorRole}
                        </span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap">
                      {CATEGORY_LABELS[ev.category] ?? ev.category}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-800 whitespace-nowrap">{ev.action}</td>
                    <td className="py-2.5 px-4 font-mono text-indigo-700 whitespace-nowrap">{ev.targetId || '—'}</td>
                    <td className="py-2.5 px-4 text-slate-700">{ev.summary}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
