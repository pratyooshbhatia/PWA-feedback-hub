import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Lock, ShieldAlert } from 'lucide-react';
import type { HubStore } from '../demo/useHubStore';
import { fetchLivePublicFeedback, getApiBaseUrl, postLivePublicFeedback } from '../lib/apiClient';

interface PublicFeedbackPageProps {
  store: HubStore;
  token: string;
  standalonePublicRoute?: boolean;
  onExitPreview: () => void;
}

const IMPROVEMENT_OPTIONS = [
  'Setup',
  'Installation experience',
  'Design & customization',
  'Performance',
  'Analytics',
  'Documentation & support',
  'Other',
  'Not sure',
];

const RATING_LABELS: { value: 1 | 2 | 3 | 4 | 5; label: string }[] = [
  { value: 1, label: 'Very dissatisfied' },
  { value: 2, label: 'Dissatisfied' },
  { value: 3, label: 'Neutral' },
  { value: 4, label: 'Satisfied' },
  { value: 5, label: 'Very satisfied' },
];

export function PublicFeedbackPage({
  store,
  token,
  standalonePublicRoute = false,
  onExitPreview,
}: PublicFeedbackPageProps) {
  const { state } = store;
  const isLiveBackendToken = Boolean(getApiBaseUrl()) && !token.startsWith('fbk_demo_');
  const inv = state.invitations.find((i) => i.feedbackToken === token);
  const existingSubmission = inv
    ? state.feedbackResponses.find((r) => r.invitationId === inv.id && r.source === 'native_form')
    : undefined;
  const [liveInvalid, setLiveInvalid] = useState(false);
  const [liveLoading, setLiveLoading] = useState(isLiveBackendToken);
  const isExpired = isLiveBackendToken
    ? liveInvalid
    : !inv || inv.revoked || new Date(inv.expiresAt).getTime() < Date.now();
  const activeTemplate = state.templates[0];

  const [ratingChoice, setRatingChoice] = useState<string>('');
  const [workingWell, setWorkingWell] = useState('');
  const [difficulties, setDifficulties] = useState('');
  const [areas, setAreas] = useState<string[]>([]);
  const [featureRequests, setFeatureRequests] = useState('');
  const [followUpConsent, setFollowUpConsent] = useState<'yes' | 'no' | 'unset'>('unset');
  const [contactEmail, setContactEmail] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedId, setSubmittedId] = useState<string | null>(existingSubmission?.id ?? null);

  useEffect(() => {
    if (!isLiveBackendToken) return;
    let cancelled = false;
    void fetchLivePublicFeedback(token).then((res) => {
      if (cancelled) return;
      setLiveLoading(false);
      if (!res || !res.ok) {
        setLiveInvalid(true);
      } else if (res.data?.alreadySubmitted) {
        setSubmittedId('ALREADY_RECORDED');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isLiveBackendToken, token]);

  const toggleArea = (area: string) => {
    setAreas((prev) => (prev.includes(area) ? prev.filter((a) => a !== area) : [...prev, area]));
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!ratingChoice) {
      setErrorMsg('Please select an overall satisfaction rating (or "Not used enough to rate").');
      return;
    }
    const isUnrated = ratingChoice === 'not_used_enough';
    const numericRating = isUnrated ? null : (Number(ratingChoice) as 1 | 2 | 3 | 4 | 5);

    if (isLiveBackendToken) {
      setSubmitting(true);
      try {
        const res = await postLivePublicFeedback(token, {
          satisfactionRating: numericRating,
          whatsWorking: workingWell,
          difficulties,
          featureRequests,
          improvementAreas: areas,
          followUpConsent: followUpConsent === 'yes',
        });
        if (!res || !res.ok) {
          setErrorMsg(res?.data?.error ?? 'Could not save your feedback. Please try again.');
          return;
        }
        setSubmittedId(res.data.responseId ?? 'SAVED');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const result = store.submitPublicFeedback({
      feedbackToken: token,
      satisfactionRating: numericRating,
      unratedReason: isUnrated ? 'not_used_enough' : null,
      workingWell,
      difficulties,
      improvementAreas: areas,
      featureRequests,
      followUpConsent,
      preferredContactEmail: followUpConsent === 'yes' && contactEmail.trim() ? contactEmail.trim() : null,
    });
    if (!result.ok) {
      setErrorMsg(result.error ?? 'Could not save your feedback. Please try again.');
      return;
    }
    setSubmittedId(result.responseId ?? 'SAVED');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {!standalonePublicRoute && (
        <div className="bg-slate-900 text-slate-100 px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-amber-300">PUBLIC FORM PREVIEW</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-slate-300">/feedback/{token}</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-300">Zero PII in URL · Independent of local n8n</span>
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

      {/* Isolated Mobile-Friendly Customer Form (Zero Admin Nav, Zero Customer PII Exposed) */}
      <main className="flex-1 flex items-start justify-center px-4 py-10">
        <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <header className="space-y-2 pb-5 border-b border-slate-200">
            <p className="text-xs font-semibold text-indigo-700">{state.settings.customerFacingBrand}</p>
            <h1
              className="font-semibold text-slate-900 tracking-tight"
              style={{ fontSize: `${activeTemplate.typography.formHeadingSizePx}px` }}
            >
              {state.formVersion.title}
            </h1>
            <p
              className="text-slate-600 leading-relaxed"
              style={{ fontSize: `${activeTemplate.typography.formBodySizePx}px` }}
            >
              {state.formVersion.intro}
            </p>
            <p className="text-xs text-slate-500 pt-1">
              {state.formVersion.attributionNotice}{' '}
              <a
                href={state.formVersion.privacyNoticeUrl}
                target="_blank"
                rel="noreferrer"
                className="text-indigo-700 underline"
              >
                Privacy notice
              </a>
            </p>
          </header>

          {liveLoading ? (
            <div className="p-6 text-center text-xs text-slate-500">Verifying secure feedback link…</div>
          ) : isExpired ? (
            <div className="p-5 bg-amber-50 border border-amber-200 rounded-lg space-y-2 text-sm text-amber-950">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert className="w-5 h-5 text-amber-700" />
                <span>This feedback link is no longer active</span>
              </div>
              <p className="text-xs text-amber-900 leading-relaxed">
                Your invitation link has expired or been revoked. You can still share honest feedback anytime by
                replying directly to the email you received from our team.
              </p>
            </div>
          ) : submittedId ? (
            <div className="p-6 bg-emerald-50 border border-emerald-200 rounded-lg space-y-3 text-center">
              <CheckCircle2 className="w-9 h-9 text-emerald-700 mx-auto" />
              <h2 className="text-lg font-semibold text-emerald-950">Thank you for your honest feedback</h2>
              <p className="text-sm text-emerald-900 max-w-md mx-auto">
                Your response has been saved (<span className="font-mono">{submittedId}</span>) and delivered directly
                to the product team. We read every submission to improve Convert to App (PWA).
              </p>
              {!standalonePublicRoute && (
                <div className="pt-2">
                  <button
                    onClick={onExitPreview}
                    className="px-4 py-2 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700"
                  >
                    Inspect Saved Response in Admin Dashboard
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-6 text-sm">
              {errorMsg && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-md text-xs text-red-800 font-medium">
                  {errorMsg}
                </div>
              )}

              {/* Q1: Satisfaction 1-5 + Not used enough */}
              <fieldset className="space-y-2.5">
                <legend className="font-medium text-slate-900">
                  1. How satisfied are you with the PWA app overall? <span className="text-red-600">*</span>
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                  {RATING_LABELS.map((item) => {
                    const selected = ratingChoice === String(item.value);
                    return (
                      <label
                        key={item.value}
                        className={`p-2.5 border rounded-md text-center cursor-pointer transition-colors ${
                          selected
                            ? 'border-indigo-600 bg-indigo-50 text-indigo-950 font-semibold'
                            : 'border-slate-200 hover:border-slate-300 text-slate-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name="rating"
                          value={item.value}
                          checked={selected}
                          onChange={(e) => setRatingChoice(e.target.value)}
                          className="sr-only"
                        />
                        <div className="font-mono text-base">{item.value}</div>
                        <div className="text-[11px] leading-tight mt-0.5">{item.label}</div>
                      </label>
                    );
                  })}
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 pt-1">
                  <input
                    type="radio"
                    name="rating"
                    value="not_used_enough"
                    checked={ratingChoice === 'not_used_enough'}
                    onChange={(e) => setRatingChoice(e.target.value)}
                    className="text-indigo-600"
                  />
                  Not used enough to rate
                </label>
              </fieldset>

              {/* Q2 */}
              <div>
                <label className="block font-medium text-slate-900 mb-1.5">
                  2. What is working well for you? <span className="text-xs font-normal text-slate-500">(Optional)</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={workingWell}
                  onChange={(e) => setWorkingWell(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:border-indigo-500 outline-none"
                  placeholder="Share anything that has been smooth or helpful..."
                />
              </div>

              {/* Q3 */}
              <div>
                <label className="block font-medium text-slate-900 mb-1.5">
                  3. What problems or difficulties have you experienced?{' '}
                  <span className="text-xs font-normal text-slate-500">(Optional)</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={difficulties}
                  onChange={(e) => setDifficulties(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:border-indigo-500 outline-none"
                  placeholder="Be candid — setup friction, missing options, or bugs..."
                />
              </div>

              {/* Q4 */}
              <fieldset className="space-y-2">
                <legend className="font-medium text-slate-900">
                  4. Which areas should we improve?{' '}
                  <span className="text-xs font-normal text-slate-500">(Optional)</span>
                </legend>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {IMPROVEMENT_OPTIONS.map((opt) => (
                    <label
                      key={opt}
                      className="flex items-center gap-2 p-2 border border-slate-200 rounded-md text-xs text-slate-800 hover:bg-slate-50 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={areas.includes(opt)}
                        onChange={() => toggleArea(opt)}
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      {opt}
                    </label>
                  ))}
                </div>
              </fieldset>

              {/* Q5 */}
              <div>
                <label className="block font-medium text-slate-900 mb-1.5">
                  5. What features or improvements would you like to see?{' '}
                  <span className="text-xs font-normal text-slate-500">(Optional)</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={featureRequests}
                  onChange={(e) => setFeatureRequests(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-md text-sm focus:border-indigo-500 outline-none"
                  placeholder="Ideas for future updates..."
                />
              </div>

              {/* Q6: Explicit Follow-up Permission (default unselected) */}
              <fieldset className="space-y-2 p-4 bg-slate-50 border border-slate-200 rounded-lg">
                <legend className="font-medium text-slate-900 text-sm">
                  6. Would you like us to contact you about your feedback?
                </legend>
                <p className="text-xs text-slate-600">
                  Optional — neither option is pre-selected. If you choose Yes, our team can reach out personally to
                  help resolve any issue you reported.
                </p>
                <div className="flex items-center gap-5 pt-1 text-xs">
                  <label className="inline-flex items-center gap-2 text-slate-800">
                    <input
                      type="radio"
                      name="followup"
                      checked={followUpConsent === 'yes'}
                      onChange={() => setFollowUpConsent('yes')}
                      className="text-indigo-600"
                    />
                    Yes, please reach out to me
                  </label>
                  <label className="inline-flex items-center gap-2 text-slate-800">
                    <input
                      type="radio"
                      name="followup"
                      checked={followUpConsent === 'no'}
                      onChange={() => setFollowUpConsent('no')}
                      className="text-indigo-600"
                    />
                    No follow-up needed
                  </label>
                </div>
                {followUpConsent === 'yes' && (
                  <div className="pt-2">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Preferred reply email (optional — leave blank to use your store invitation email)
                    </label>
                    <input
                      type="email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      placeholder="optional@yourdomain.com"
                      className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-md text-xs font-mono"
                    />
                  </div>
                )}
              </fieldset>

              <div className="flex items-center justify-between gap-4 pt-2">
                <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
                  <Lock className="w-3.5 h-3.5" />
                  No trackers · POST-only submission
                </span>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 text-sm font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-50 transition-colors"
                >
                  {submitting ? 'Submitting…' : 'Submit Feedback'}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
