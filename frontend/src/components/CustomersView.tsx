import { useMemo, useState } from 'react';
import { Download, Plus, RefreshCw, Search, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  ALLOWLISTED_SHEET_HEADERS,
  buildSafeCsv,
  EXCLUDED_SENSITIVE_HEADERS,
  isCustomerEligible,
  isSubscriptionExpired,
  maskEmailForRole,
  resolveGreeting,
  triggerFileDownload,
} from '../../../shared/domain';
import type { ContactPermissionState, Customer } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface CustomersViewProps {
  store: HubStore;
}

const PAGE_SIZE = 8;

export function CustomersView({ store }: CustomersViewProps) {
  const { state, can, notify } = store;
  const canViewPii = can('view_pii');
  const canManage = can('manage_customers');

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ELIGIBLE' | 'BLOCKED' | 'EXPIRED' | 'REMOVED' | 'DUPLICATES'>('ALL');
  const [planFilter, setPlanFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showImportModal, setShowImportModal] = useState(false);
  const [syncingSheet, setSyncingSheet] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [newSiteTitle, setNewSiteTitle] = useState('');
  const [newSiteUrl, setNewSiteUrl] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newOwner, setNewOwner] = useState('');
  const [newPlan, setNewPlan] = useState('Starter');
  const [newPerm, setNewPerm] = useState<ContactPermissionState>('VERIFIED_FEEDBACK');
  const [newNewsletter, setNewNewsletter] = useState(false);
  const [newNotes, setNewNotes] = useState('');
  const [authModalCustomer, setAuthModalCustomer] = useState<Customer | null>(null);
  const [authState, setAuthState] = useState<ContactPermissionState>('VERIFIED_FEEDBACK');
  const [authNewsletter, setAuthNewsletter] = useState(false);
  const [authNotes, setAuthNotes] = useState('');
  const [savingAuth, setSavingAuth] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<
    | { mode: 'single'; customer: Customer }
    | { mode: 'bulk'; ids: string[] }
    | { mode: 'dedupe'; count: number }
    | null
  >(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const duplicateExtraCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of state.customers) {
      const email = (c.normalizedEmail || '').trim().toLowerCase();
      const url = (c.websiteUrl || '').trim().replace(/\/+$/, '').toLowerCase();
      if (!email && !url) continue;
      const key = `${email}|${url}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let extras = 0;
    for (const count of counts.values()) {
      if (count > 1) extras += count - 1;
    }
    return extras;
  }, [state.customers]);

  const plans = useMemo(() => {
    const set = new Set<string>();
    state.customers.forEach((c) => {
      if (c.subscriptionPlan) set.add(c.subscriptionPlan);
    });
    return Array.from(set).sort();
  }, [state.customers]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.customers.filter((c) => {
      const elig = isCustomerEligible(c, 'FEEDBACK_OUTREACH', state.suppressions);
      if (statusFilter === 'ELIGIBLE' && !elig.eligible) return false;
      if (statusFilter === 'BLOCKED' && elig.eligible) return false;
      if (statusFilter === 'EXPIRED' && !isSubscriptionExpired(c.expiryDate)) return false;
      if (statusFilter === 'REMOVED' && c.removalStatus !== 'REMOVED') return false;
      if (statusFilter === 'DUPLICATES' && !c.duplicateEmailGroup) return false;
      if (planFilter !== 'ALL' && c.subscriptionPlan !== planFilter) return false;
      if (!q) return true;
      const research = state.researchResults.find((r) => r.customerId === c.id);
      const hay = [
        c.id,
        c.sourceCustomerId,
        c.websiteTitle ?? '',
        research?.businessName ?? '',
        c.ownerName ?? '',
        canViewPii ? c.email ?? '' : '',
        c.websiteUrl ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [canViewPii, planFilter, query, state.customers, state.researchResults, state.suppressions, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const openAuthEditor = (customer: Customer) => {
    setAuthModalCustomer(customer);
    setAuthState(customer.authorization.permissionState);
    setAuthNewsletter(customer.authorization.newsletterOptIn);
    setAuthNotes(customer.authorization.notes);
  };

  const handleSaveAuth = async () => {
    if (!authModalCustomer || savingAuth) return;
    setSavingAuth(true);
    try {
      const ok = await store.updateCustomerAuthorization(
        authModalCustomer.id,
        authState,
        authNewsletter,
        authNotes
      );
      if (ok) setAuthModalCustomer(null);
    } finally {
      setSavingAuth(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirm || deletingBusy) return;
    setDeletingBusy(true);
    try {
      if (deleteConfirm.mode === 'single') {
        const ok = await store.deleteCustomer(deleteConfirm.customer.id);
        if (ok) {
          setSelectedIds((prev) => prev.filter((x) => x !== deleteConfirm.customer.id));
          setDeleteConfirm(null);
        }
      } else if (deleteConfirm.mode === 'bulk') {
        const ok = await store.bulkDeleteCustomers(deleteConfirm.ids);
        if (ok) {
          setSelectedIds([]);
          setDeleteConfirm(null);
        }
      } else if (deleteConfirm.mode === 'dedupe') {
        const ok = await store.deduplicateCustomers();
        if (ok) {
          setSelectedIds([]);
          setDeleteConfirm(null);
        }
      }
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleExportCsv = () => {
    if (!can('export_csv')) {
      notify('error', 'Your current role does not have CSV export permission.');
      return;
    }
    const headers = [
      'Customer ID',
      'Source ID',
      'Website Title',
      'Owner',
      'Email',
      'Website URL',
      'Plan',
      'Status',
      'Permission',
      'Newsletter Opt-In',
      'Eligible (Feedback)',
    ];
    const rows = filtered.map((c) => {
      const elig = isCustomerEligible(c, 'FEEDBACK_OUTREACH', state.suppressions);
      return [
        c.id,
        c.sourceCustomerId,
        c.websiteTitle ?? '',
        c.ownerName ?? '',
        c.email ?? '',
        c.websiteUrl ?? '',
        c.subscriptionPlan ?? '',
        c.installationStatus,
        c.authorization.permissionState,
        c.authorization.newsletterOptIn ? 'Yes' : 'No',
        elig.eligible ? 'Eligible' : elig.reasons.join('; '),
      ];
    });
    triggerFileDownload('pwa-feedback-hub-customers.csv', buildSafeCsv(headers, rows), 'text/csv;charset=utf-8');
    void store.logClientAction(
      'DATA_EXPORTED',
      'customers',
      `csv:${filtered.length}`,
      `Exported ${filtered.length} customer record(s) to sanitized CSV.`
    );
    notify('success', `Exported ${filtered.length} customers with CSV formula-injection sanitization.`);
  };

  const handleAddCustomer = async () => {
    if (savingCustomer) return;
    setAddError(null);
    setSavingCustomer(true);
    try {
      const result = await store.addCustomer({
        websiteTitle: newSiteTitle.trim(),
        websiteUrl: newSiteUrl.trim(),
        email: newEmail.trim(),
        ownerName: newOwner.trim(),
        subscriptionPlan: newPlan.trim() || 'Starter',
        permissionState: newPerm,
        newsletterOptIn: newNewsletter,
        notes: newNotes.trim(),
      });
      if (result.ok) {
        setNewSiteTitle('');
        setNewSiteUrl('');
        setNewEmail('');
        setNewOwner('');
        setNewNotes('');
        setAddError(null);
        setShowAddModal(false);
      } else {
        setAddError(result.error || 'Could not save customer record.');
      }
    } finally {
      setSavingCustomer(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[260px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search site, owner, ID..."
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-indigo-500 outline-none"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md flex-wrap">
            {(
              [
                ['ALL', 'All'],
                ['ELIGIBLE', 'Eligible'],
                ['BLOCKED', 'Blocked'],
                ['EXPIRED', 'Expired'],
                ['REMOVED', 'Removed'],
                ['DUPLICATES', 'Shared Email'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => {
                  setStatusFilter(key);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  statusFilter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            value={planFilter}
            onChange={(e) => {
              setPlanFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by plan"
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-700"
          >
            <option value="ALL">All plans</option>
            {plans.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {duplicateExtraCount > 0 && (
            <button
              onClick={() => setDeleteConfirm({ mode: 'dedupe', count: duplicateExtraCount })}
              disabled={!canManage}
              className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 disabled:opacity-40 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove Duplicates ({duplicateExtraCount})
            </button>
          )}
          <button
            onClick={() => {
              setAddError(null);
              setShowAddModal(true);
            }}
            disabled={!canManage}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Customer
          </button>
          <button
            onClick={() => setShowImportModal(true)}
            className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sanitized Sheet Sync
          </button>
          <button
            onClick={handleExportCsv}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Safe CSV
          </button>
        </div>
      </div>

      {/* Explicit Selection Count Bar (never selects all silently) */}
      {selectedIds.length > 0 && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-indigo-950 font-medium tabular-nums">
            {selectedIds.length} customer{selectedIds.length === 1 ? '' : 's'} explicitly selected across pages
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                const ids = [...selectedIds];
                setSelectedIds([]);
                void store.runLiveWebsiteResearch(ids);
              }}
              className="px-2.5 py-1 bg-indigo-600 text-white font-medium rounded hover:bg-indigo-700 whitespace-nowrap"
            >
              Run Live Research ({selectedIds.length})
            </button>
            <button
              onClick={() => setDeleteConfirm({ mode: 'bulk', ids: [...selectedIds] })}
              disabled={!canManage}
              className="px-2.5 py-1 bg-red-600 text-white font-medium rounded hover:bg-red-700 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" />
              Delete Selected ({selectedIds.length})
            </button>
            <button
              onClick={() => setSelectedIds([])}
              className="px-2 py-1 text-indigo-800 hover:underline whitespace-nowrap"
            >
              Clear selection
            </button>
          </div>
        </div>
      )}

      {/* High-Density Customer Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-3 w-8">
                  <span className="sr-only">Select</span>
                </th>
                <th className="py-2.5 px-3">Customer &amp; Site</th>
                <th className="py-2.5 px-3">Resolved Greeting</th>
                <th className="py-2.5 px-3">Email</th>
                <th className="py-2.5 px-3">Plan &amp; Status</th>
                <th className="py-2.5 px-3">Eligibility &amp; Auth</th>
                <th className="py-2.5 px-3 text-right">Usage</th>
                <th className="py-2.5 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 text-xs">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500">
                    No customers match your current filter.
                  </td>
                </tr>
              ) : (
                pageRows.map((c) => {
                  const research = state.researchResults.find((r) => r.customerId === c.id);
                  const greeting = resolveGreeting(
                    c.ownerName,
                    research?.businessName ?? null,
                    c.websiteTitle,
                    c.websiteUrl
                  );
                  const elig = isCustomerEligible(c, 'FEEDBACK_OUTREACH', state.suppressions);
                  const isChecked = selectedIds.includes(c.id);

                  return (
                    <tr key={c.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3 align-top">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelect(c.id)}
                          aria-label={`Select ${c.websiteTitle ?? c.id}`}
                          className="mt-1 rounded border-slate-300 text-indigo-600"
                        />
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <p className="font-medium text-slate-900">
                          {c.websiteTitle || research?.businessName || (
                            <span className="text-slate-400 italic">Untitled site</span>
                          )}
                        </p>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-1.5 mt-0.5">
                          <span className="font-mono">{c.sourceCustomerId}</span>
                          <span aria-hidden="true">·</span>
                          <span>Owner: {c.ownerName ?? 'Blank'}</span>
                          {c.expiryDate && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className={isSubscriptionExpired(c.expiryDate) ? 'text-red-700 font-medium' : ''}>
                                {isSubscriptionExpired(c.expiryDate) ? `Expired ${c.expiryDate}` : `Exp ${c.expiryDate}`}
                              </span>
                            </>
                          )}
                          {c.duplicateEmailGroup && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-amber-700 font-medium">Shared email</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <p className="font-mono text-slate-900">{greeting.greeting}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {greeting.source.replaceAll('_', ' ')}
                          {greeting.warning ? ' · Review' : ''}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 align-top font-mono text-slate-700">
                        {maskEmailForRole(c.email, canViewPii)}
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <p className="text-slate-900 font-medium">{c.subscriptionPlan ?? 'Unknown'}</p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Install: {c.installationStatus} · PWA: {c.pwaLiveStatus}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <p className={`font-medium ${elig.eligible ? 'text-emerald-700' : 'text-red-700'}`}>
                          {elig.eligible ? 'Eligible (Feedback)' : 'Blocked'}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 max-w-[220px]">
                          {elig.eligible
                            ? c.authorization.newsletterOptIn
                              ? 'Verified · Newsletter opt-in'
                              : 'Verified · Feedback only'
                            : elig.reasons.join(' · ')}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 align-top text-right font-mono tabular-nums text-slate-700">
                        <div>{c.installCount !== null ? `${c.installCount} inst` : 'Unknown'}</div>
                        <div className="text-[11px] text-slate-500">
                          {c.openCount !== null ? `${c.openCount} opens` : '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => openAuthEditor(c)}
                            disabled={!canManage}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap inline-flex items-center gap-1"
                          >
                            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                            Auth
                          </button>
                          <button
                            onClick={() => setDeleteConfirm({ mode: 'single', customer: c })}
                            disabled={!canManage}
                            title={`Delete ${c.websiteTitle ?? c.id}`}
                            aria-label={`Delete ${c.websiteTitle ?? c.id}`}
                            className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 border border-slate-200 rounded disabled:opacity-40 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span className="tabular-nums">
            Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of{' '}
            {filtered.length} records
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage <= 1}
              className="px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="font-mono tabular-nums">
              Page {safePage} / {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={safePage >= totalPages}
              className="px-2.5 py-1 bg-white border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Sanitized Sheet Sync Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Sanitized Google Sheet Sync
              </h3>
              <button
                onClick={() => setShowImportModal(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close import modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Connects read-only to your sanitized Google Sheet copy via the backend service account. All sensitive
              token, credential, purchase, and device columns are stripped at read time. Re-importing syncs by stable{' '}
              <span className="font-mono">ID</span> and <strong>never overwrites</strong> existing feedback,
              approvals, campaign history, or suppression opt-outs.
            </p>
            {!store.serverEnv.sanitizedSheetConfigured && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-950">
                Configure <span className="font-mono">GOOGLE_SHEET_SANITIZED_ID</span> and{' '}
                <span className="font-mono">GOOGLE_SERVICE_ACCOUNT_JSON_B64</span> in your Render backend environment
                variables to enable live Google Sheet pulls. You can also add customers directly using{' '}
                <strong>Add Customer</strong>.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="border border-slate-200 rounded-md p-3">
                <p className="font-semibold text-emerald-800 mb-1.5">
                  Allowlisted Columns ({ALLOWLISTED_SHEET_HEADERS.length})
                </p>
                <p className="font-mono text-[11px] text-slate-600 leading-relaxed">
                  {ALLOWLISTED_SHEET_HEADERS.join(', ')}
                </p>
              </div>
              <div className="border border-red-200 bg-red-50/40 rounded-md p-3">
                <p className="font-semibold text-red-800 mb-1.5">
                  Hard-Excluded Sensitive Columns
                </p>
                <p className="font-mono text-[11px] text-red-900/80 leading-relaxed">
                  {EXCLUDED_SENSITIVE_HEADERS.join(', ')} (+ any unknown columns)
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setShowImportModal(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  setSyncingSheet(true);
                  const ok = await store.syncSanitizedSheet();
                  setSyncingSheet(false);
                  if (ok) setShowImportModal(false);
                }}
                disabled={!canManage || syncingSheet}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {syncingSheet ? 'Syncing Sheet…' : 'Sync Google Sheet Now'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Customer Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddCustomer();
            }}
            className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Add Customer Record</h3>
              <button
                type="button"
                onClick={() => {
                  setAddError(null);
                  setShowAddModal(false);
                }}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close add customer modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {addError && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">
                {addError}
              </div>
            )}
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Website Title / Business Name</label>
                <input
                  value={newSiteTitle}
                  onChange={(e) => setNewSiteTitle(e.target.value)}
                  placeholder="e.g. Harbor Bakery"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Public Website URL</label>
                <input
                  type="text"
                  value={newSiteUrl}
                  onChange={(e) => setNewSiteUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Owner Name</label>
                  <input
                    value={newOwner}
                    onChange={(e) => setNewOwner(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Plan</label>
                  <input
                    value={newPlan}
                    onChange={(e) => setNewPlan(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Contact Email (required)</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="owner@business.com"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Contact Permission</label>
                <select
                  value={newPerm}
                  onChange={(e) => setNewPerm(e.target.value as ContactPermissionState)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white"
                >
                  <option value="VERIFIED_FEEDBACK">VERIFIED_FEEDBACK (1-to-1 feedback eligible)</option>
                  <option value="UNKNOWN">UNKNOWN (Blocked until verified)</option>
                  <option value="DENIED">DENIED (Blocked permanently)</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={newNewsletter}
                  onChange={(e) => setNewNewsletter(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Explicit opt-in for Product Update Newsletters
              </label>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Authorization Notes</label>
                <input
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Source of contact authorization"
                  className="w-full px-3 py-2 border border-slate-300 rounded-md"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setAddError(null);
                  setShowAddModal(false);
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!newEmail.trim() || savingCustomer}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {savingCustomer ? 'Saving…' : 'Save Customer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Contact Authorization Modal */}
      {authModalCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                Contact Authorization — {authModalCustomer.websiteTitle ?? authModalCustomer.id}
              </h3>
              <button
                onClick={() => setAuthModalCustomer(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close authorization modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Having an email in Google Sheets is not proof of contact permission. Record explicit authorization
              criteria per Wix App Market guidelines before enabling outreach.
            </p>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Permission State</label>
                <select
                  value={authState}
                  onChange={(e) => setAuthState(e.target.value as ContactPermissionState)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white text-slate-900"
                >
                  <option value="VERIFIED_FEEDBACK">VERIFIED_FEEDBACK (1-to-1 feedback eligible)</option>
                  <option value="VERIFIED_ALL">VERIFIED_ALL (Feedback + opted-in updates)</option>
                  <option value="UNKNOWN">UNKNOWN (Blocked from outreach)</option>
                  <option value="DENIED">DENIED (Blocked permanently)</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={authNewsletter}
                  onChange={(e) => setAuthNewsletter(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600"
                />
                Explicit opt-in documented for future Product Update Newsletters
              </label>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Verification Notes</label>
                <textarea
                  rows={3}
                  value={authNotes}
                  onChange={(e) => setAuthNotes(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-slate-900"
                  placeholder="Document source and purpose..."
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setAuthModalCustomer(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleSaveAuth()}
                disabled={savingAuth}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {savingAuth ? 'Saving…' : 'Save Authorization'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete / Remove Duplicates Modal */}
      {deleteConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">
                {deleteConfirm.mode === 'dedupe'
                  ? `Remove ${deleteConfirm.count} Duplicate Record${deleteConfirm.count === 1 ? '' : 's'}?`
                  : deleteConfirm.mode === 'bulk'
                  ? `Delete ${deleteConfirm.ids.length} Selected Customer${deleteConfirm.ids.length === 1 ? '' : 's'}?`
                  : 'Delete Customer Record?'}
              </h3>
              <button
                onClick={() => setDeleteConfirm(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close delete confirmation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {deleteConfirm.mode === 'dedupe'
                ? 'For each group of duplicate records sharing the same email and website URL, the app will automatically keep the most complete or already-researched record and remove the extra copies. Suppression opt-outs and submitted feedback are preserved.'
                : deleteConfirm.mode === 'bulk'
                ? `This permanently removes ${deleteConfirm.ids.length} selected customer record(s) and their unsubmitted drafts from Supabase. Suppression opt-outs and submitted feedback are preserved.`
                : `This permanently removes "${deleteConfirm.customer.websiteTitle || deleteConfirm.customer.email || deleteConfirm.customer.id}" (${deleteConfirm.customer.id}) from Supabase. Suppression opt-outs and submitted feedback are preserved.`}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setDeleteConfirm(null)}
                disabled={deletingBusy}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleConfirmDelete()}
                disabled={deletingBusy}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 disabled:opacity-40"
              >
                {deletingBusy
                  ? 'Deleting…'
                  : deleteConfirm.mode === 'dedupe'
                  ? `Remove ${deleteConfirm.count} Duplicates`
                  : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
