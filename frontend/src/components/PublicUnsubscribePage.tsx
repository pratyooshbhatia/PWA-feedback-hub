import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { OptOutScope } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';
import { fetchLivePublicUnsubscribe, getApiBaseUrl, postLivePublicUnsubscribe } from '../lib/apiClient';

interface PublicUnsubscribePageProps {
  store: HubStore;
  token: string;
  standalonePublicRoute?: boolean;
  onExitPreview: () => void;
}

export function PublicUnsubscribePage({
  store,
  token,
  standalonePublicRoute = false,
  onExitPreview,
}: PublicUnsubscribePageProps) {
  const { state } = store;
  const isLiveBackendToken = Boolean(getApiBaseUrl()) && !token.startsWith('uns_demo_');
  const inv = state.invitations.find((i) => i.unsubscribeToken === token);
  const [liveInvalid, setLiveInvalid] = useState(false);
  const [liveLoading, setLiveLoading] = useState(isLiveBackendToken);
  const isExpired = isLiveBackendToken
    ? liveInvalid
    : !inv || inv.revoked || new Date(inv.expiresAt).getTime() < Date.now();

  const [scope, setScope] = useState<OptOutScope>('feedback');
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isLiveBackendToken) return;
    let cancelled = false;
    void fetchLivePublicUnsubscribe(token).then((res) => {
      if (cancelled) return;
      setLiveLoading(false);
      if (!res || !res.ok) setLiveInvalid(true);
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveBackendToken, token]);

  const handleConfirm = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (isLiveBackendToken) {
      setSubmitting(true);
      try {
        const res = await postLivePublicUnsubscribe(token, scope);
        if (!res || !res.ok) {
          setErrorMsg(res?.data?.error ?? 'Could not update your preferences.');
          return;
        }
        setConfirmed(true);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const result = store.confirmPublicOptOut(token, scope);
    if (!result.ok) {
      setErrorMsg(result.error ?? 'Could not update your preferences.');
      return;
    }
    setConfirmed(true);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {!standalonePublicRoute && (
        <div className="bg-slate-900 text-slate-100 px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-amber-300">PUBLIC UNSUBSCRIBE PREVIEW</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-300">/unsubscribe/{token}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-300">Scanner-Safe Read-Only GET · Explicit POST Confirmation</span>
          </div>
          <button
            onClick={onExitPreview}
            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-white inline-flex items-center gap-1 whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Return to Admin Dashboard
          </button>
        </div>
      )}

      <main className="flex-1 flex items-start justify-center px-4 py-12">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <header className="space-y-2 pb-4 border-b border-slate-200">
            <p className="text-xs font-semibold text-indigo-700">{state.settings.customerFacingBrand}</p>
            <h1 className="text-xl font-semibold text-slate-900">Manage Email Communication Preferences</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Opening this page does <strong>not</strong> change your preferences automatically. Please choose which
              emails you want to stop receiving and click Confirm below.
            </p>
          </header>

          {liveLoading ? (
            <div className="p-6 text-center text-xs text-slate-500">Checking preference link…</div>
          ) : isExpired ? (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg space-y-1.5 text-xs text-amber-950">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <ShieldAlert className="w-4 h-4 text-amber-700" />
                <span>This unsubscribe link is invalid or expired</span>
              </div>
              <p>
                Please reply directly to the email you received and let us know you would like to opt out—we honor all
                opt-out requests promptly.
              </p>
            </div>
          ) : confirmed ? (
            <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-lg text-center space-y-3">
              <CheckCircle2 className="w-9 h-9 text-emerald-700 mx-auto" />
              <h2 className="text-base font-semibold text-emerald-950">Your opt-out preference is saved</h2>
              <p className="text-xs text-emerald-900 leading-relaxed">
                You have been immediately unsubscribed from{' '}
                <strong>
                  {scope === 'all'
                    ? 'all communications from this platform'
                    : scope === 'feedback'
                    ? 'feedback outreach emails'
                    : 'product update newsletters'}
                </strong>
                . Any queued or approved emails matching this scope have been automatically blocked.
              </p>
              {!standalonePublicRoute && (
                <button
                  onClick={onExitPreview}
                  className="px-4 py-2 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700"
                >
                  Verify in Suppression &amp; Opt-outs Dashboard
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={(e) => void handleConfirm(e)} className="space-y-5 text-sm">
              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800">{errorMsg}</div>
              )}

              <fieldset className="space-y-2.5">
                <legend className="text-xs font-semibold text-slate-700">Select opt-out scope:</legend>
                {(
                  [
                    [
                      'feedback',
                      'Unsubscribe from feedback outreach only',
                      'Stop receiving 1-to-1 product feedback invitations.',
                    ],
                    [
                      'newsletter',
                      'Unsubscribe from product newsletters only',
                      'Stop receiving feature release announcements.',
                    ],
                    [
                      'all',
                      'Unsubscribe from all communications from this platform',
                      'Stop both feedback outreach and product newsletters permanently.',
                    ],
                  ] as const
                ).map(([value, title, desc]) => (
                  <label
                    key={value}
                    className={`block p-3.5 border rounded-lg cursor-pointer transition-colors ${
                      scope === value
                        ? 'border-indigo-600 bg-indigo-50/50'
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="radio"
                        name="optOutScope"
                        value={value}
                        checked={scope === value}
                        onChange={() => setScope(value)}
                        className="mt-1 text-indigo-600"
                      />
                      <div>
                        <p className="font-medium text-slate-900 text-sm">{title}</p>
                        <p className="text-xs text-slate-600 mt-0.5">{desc}</p>
                      </div>
                    </div>
                  </label>
                ))}
              </fieldset>

              <div className="flex items-center justify-between gap-3 pt-2">
                <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Zero PII exposed · Immediate enforcement
                </span>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {submitting ? 'Updating…' : 'Confirm Unsubscribe'}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
