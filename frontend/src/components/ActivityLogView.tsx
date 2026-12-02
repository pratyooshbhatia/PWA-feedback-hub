import { useState } from 'react';
import { Search } from 'lucide-react';
import { formatDateTime } from '../../../shared/domain';
import type { AuditEvent } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface ActivityLogViewProps {
  store: HubStore;
}

export function ActivityLogView({ store }: ActivityLogViewProps) {
  const { state } = store;
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'ALL' | AuditEvent['category']>('ALL');

  const filtered = state.auditEvents.filter((ev) => {
    if (category !== 'ALL' && ev.category !== category) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      ev.action.toLowerCase().includes(q) ||
      ev.summary.toLowerCase().includes(q) ||
      ev.actorName.toLowerCase().includes(q) ||
      ev.targetId.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search action, actor, or target ID..."
            className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-indigo-500 outline-none"
          />
        </div>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as 'ALL' | AuditEvent['category'])}
          className="px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
        >
          <option value="ALL">All categories</option>
          <option value="draft">Drafts &amp; Approvals</option>
          <option value="campaign">Campaigns &amp; Sends</option>
          <option value="feedback">Feedback</option>
          <option value="suppression">Suppression &amp; Opt-outs</option>
          <option value="import">Customer Imports</option>
          <option value="research">Research</option>
          <option value="team">Team &amp; RBAC</option>
          <option value="settings">Settings &amp; Tokens</option>
          <option value="backup">Backup &amp; Recovery</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
              <th className="py-2.5 px-4">Timestamp</th>
              <th className="py-2.5 px-4">Actor &amp; Role</th>
              <th className="py-2.5 px-4">Action</th>
              <th className="py-2.5 px-4">Target</th>
              <th className="py-2.5 px-4">Redacted Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 text-xs">
            {filtered.map((ev) => (
              <tr key={ev.id} className="hover:bg-slate-50/70">
                <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                  {formatDateTime(ev.at)}
                </td>
                <td className="py-2.5 px-4 whitespace-nowrap">
                  <span className="font-medium text-slate-900">{ev.actorName}</span>{' '}
                  <span className="text-slate-500">· {ev.actorRole}</span>
                </td>
                <td className="py-2.5 px-4 font-mono text-slate-800 whitespace-nowrap">{ev.action}</td>
                <td className="py-2.5 px-4 font-mono text-indigo-700 whitespace-nowrap">{ev.targetId}</td>
                <td className="py-2.5 px-4 text-slate-700">{ev.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
