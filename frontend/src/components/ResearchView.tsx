import { useState } from 'react';
import { AlertCircle, ExternalLink, Pencil, RefreshCw, Shield } from 'lucide-react';
import { formatDateTime, resolveGreeting } from '../../../shared/domain';
import type { HubStore } from '../demo/useHubStore';

interface ResearchViewProps {
  store: HubStore;
}

export function ResearchView({ store }: ResearchViewProps) {
  const { state, can } = store;
  const canEdit = can('run_research');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    state.researchResults[0]?.customerId ?? state.customers[0]?.id ?? ''
  );
  const [editing, setEditing] = useState(false);
  const [runningResearch, setRunningResearch] = useState(false);
  const [savingManual, setSavingManual] = useState(false);
  const [bizName, setBizName] = useState('');
  const [bizCat, setBizCat] = useState('');
  const [bizSummary, setBizSummary] = useState('');
  const [obsFact, setObsFact] = useState('');
  const [obsExcerpt, setObsExcerpt] = useState('');

  const selectedCustomer = state.customers.find((c) => c.id === selectedCustomerId) ?? state.customers[0];
  const selectedResearch = selectedCustomer
    ? state.researchResults.find((r) => r.customerId === selectedCustomer.id)
    : undefined;

  const startManualEdit = () => {
    setBizName(selectedResearch?.businessName ?? selectedCustomer?.websiteTitle ?? '');
    setBizCat(selectedResearch?.businessCategory ?? '');
    setBizSummary(selectedResearch?.businessSummary ?? '');
    setObsFact(selectedResearch?.observations[0]?.fact ?? '');
    setObsExcerpt(selectedResearch?.observations[0]?.excerpt ?? '');
    setEditing(true);
  };

  const saveManualEdit = async () => {
    if (!selectedCustomer || savingManual) return;
    setSavingManual(true);
    try {
      await store.updateResearchManual(selectedCustomer.id, {
        businessName: bizName,
        businessCategory: bizCat,
        businessSummary: bizSummary,
        observationFact: obsFact,
        observationExcerpt: obsExcerpt,
      });
      setEditing(false);
    } finally {
      setSavingManual(false);
    }
  };

  const handleRunLiveResearch = async () => {
    if (!selectedCustomer || runningResearch) return;
    setRunningResearch(true);
    try {
      await store.runLiveWebsiteResearch([selectedCustomer.id]);
    } finally {
      setRunningResearch(false);
    }
  };

  const greeting = selectedCustomer
    ? resolveGreeting(
        selectedCustomer.ownerName,
        selectedResearch?.businessName ?? null,
        selectedCustomer.websiteTitle,
        selectedCustomer.websiteUrl
      )
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left List */}
      <div className="lg:col-span-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
          <h2 className="text-sm font-semibold text-slate-900">Website Research Cache</h2>
          <p className="text-xs text-slate-500">
            Zero customer PII or credentials sent to Gemini · Public pages only
          </p>
        </div>
        <div className="divide-y divide-slate-200 max-h-[640px] overflow-y-auto">
          {state.customers.map((c) => {
            const res = state.researchResults.find((r) => r.customerId === c.id);
            const active = c.id === selectedCustomerId;
            return (
              <button
                key={c.id}
                onClick={() => {
                  setSelectedCustomerId(c.id);
                  setEditing(false);
                }}
                className={`w-full text-left px-4 py-3 transition-colors ${
                  active ? 'bg-indigo-50/70' : 'hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 truncate">
                    {res?.businessName || c.websiteTitle || c.id}
                  </span>
                  <span
                    className={`text-[11px] font-medium shrink-0 ${
                      res?.researchStatus === 'RESEARCHED'
                        ? 'text-emerald-700'
                        : res?.researchStatus === 'FAILED_FALLBACK'
                        ? 'text-amber-800'
                        : 'text-slate-500'
                    }`}
                  >
                    {res ? res.researchStatus.replaceAll('_', ' ') : 'Not started'}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 flex items-center gap-1.5 truncate">
                  <span className="font-mono">{c.id}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{c.websiteUrl ?? 'No website URL'}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Right Detail */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-5 space-y-5">
        {!selectedCustomer ? (
          <p className="text-sm text-slate-500">Select a customer to inspect research provenance.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {selectedResearch?.businessName ?? selectedCustomer.websiteTitle ?? selectedCustomer.id}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                  <span>{selectedResearch?.businessCategory ?? 'Uncategorized'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">
                    {selectedResearch?.modelVersion ?? state.settings.activeGeminiModel}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {selectedResearch ? `${selectedResearch.tokensUsed} tokens` : '0 tokens'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {formatDateTime(selectedResearch?.researchedAt ?? null)}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => void handleRunLiveResearch()}
                  disabled={!canEdit || !selectedCustomer.websiteUrl || runningResearch}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${runningResearch ? 'animate-spin' : ''}`} />
                  {runningResearch ? 'Researching…' : 'Run Live Research'}
                </button>
                <button
                  onClick={startManualEdit}
                  disabled={!canEdit}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Manual Edit (Quota Fallback)
                </button>
              </div>
            </div>

            {selectedResearch?.errorMessage && (
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-md flex items-start gap-2.5 text-xs text-amber-950">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Fetch failure — honest fallback applied</p>
                  <p className="mt-0.5 text-amber-900">{selectedResearch.errorMessage}</p>
                </div>
              </div>
            )}

            {/* Deterministic Greeting Audit Box */}
            {greeting && (
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Deterministic Greeting Resolution</span>
                  <span className="font-mono text-indigo-700 font-medium">{greeting.greeting}</span>
                </div>
                <p className="text-slate-600">
                  Source: <span className="font-mono">{greeting.source}</span> · Raw Sheet Owner:{' '}
                  <span className="font-mono">{selectedCustomer.ownerName ?? '(blank)'}</span> (source field never
                  overwritten by AI)
                </p>
                {greeting.warning && <p className="text-amber-800 font-medium">{greeting.warning}</p>}
              </div>
            )}

            {editing ? (
              <div className="space-y-3 text-xs border border-indigo-200 bg-indigo-50/30 rounded-md p-4">
                <p className="font-semibold text-slate-900">
                  Manual Research Entry (Preserved whenever Gemini free-tier quota is exhausted)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Verified Business Name</label>
                    <input
                      value={bizName}
                      onChange={(e) => setBizName(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">Business Category</label>
                    <input
                      value={bizCat}
                      onChange={(e) => setBizCat(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md text-slate-900"
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Summary</label>
                  <textarea
                    rows={2}
                    value={bizSummary}
                    onChange={(e) => setBizSummary(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Observed Public Fact</label>
                  <input
                    value={obsFact}
                    onChange={(e) => setObsFact(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md text-slate-900"
                    placeholder="e.g. Publishes weekly class schedule on homepage"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Supporting Excerpt</label>
                  <input
                    value={obsExcerpt}
                    onChange={(e) => setObsExcerpt(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md text-slate-900"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    onClick={() => setEditing(false)}
                    className="px-3 py-1.5 bg-white border border-slate-300 rounded-md text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={() => void saveManualEdit()}
                    disabled={savingManual}
                    className="px-3 py-1.5 bg-indigo-600 text-white font-medium rounded-md hover:bg-indigo-700 disabled:opacity-40"
                  >
                    {savingManual ? 'Saving…' : 'Save Manual Research'}
                  </button>
                </div>
              </div>
            ) : selectedResearch ? (
              <div className="space-y-4 text-sm">
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-1">Observed Business Summary</h3>
                  <p className="text-slate-800">{selectedResearch.businessSummary}</p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-2">
                    Verified Public Evidence Excerpts ({selectedResearch.observations.length})
                  </h3>
                  {selectedResearch.observations.length === 0 ? (
                    <p className="text-xs text-slate-500 italic">
                      No verified excerpts extracted. Neutral fallback intro must be used until reviewed.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedResearch.observations.map((obs, idx) => (
                        <div key={idx} className="p-3 border border-slate-200 rounded-md space-y-1 text-xs">
                          <p className="font-medium text-slate-900">
                            [{idx}] {obs.fact}
                          </p>
                          <p className="text-slate-600 italic">“{obs.excerpt}”</p>
                          <p className="text-slate-500 font-mono inline-flex items-center gap-1">
                            {obs.sourceUrl}
                            <ExternalLink className="w-3 h-3" />
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-1">
                    Potential Installable-PWA Use Cases (Inferred — Verified Product Scope Only)
                  </h3>
                  <ul className="list-disc pl-5 text-xs text-slate-700 space-y-1">
                    {selectedResearch.potentialPwaUseCases.length > 0 ? (
                      selectedResearch.potentialPwaUseCases.map((u, i) => <li key={i}>{u}</li>)
                    ) : (
                      <li className="text-slate-500">None inferred — fallback applies.</li>
                    )}
                  </ul>
                </div>

                <div className="pt-3 border-t border-slate-200 flex items-center gap-2 text-xs text-slate-500">
                  <Shield className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    Privacy boundary: only cleaned public HTML excerpts are sent to Gemini; customer email,
                    owner name, tokens, and private feedback are never transmitted to unpaid AI models.
                  </span>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md space-y-2">
                <p>No website research cached yet for this customer.</p>
                <p className="text-xs">
                  Use <strong>Manual Edit</strong> above to enter verified public notes without spending Gemini quota.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
