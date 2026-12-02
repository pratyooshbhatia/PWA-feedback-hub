import { ArrowRight, AlertTriangle, CheckCircle2, Clock, ShieldAlert } from 'lucide-react';
import { computeHubMetrics, formatDateTime, maskEmailForRole } from '../../../shared/domain';
import type { HubStore } from '../demo/useHubStore';

interface OverviewViewProps {
  store: HubStore;
  campaignFilter: string;
  onNavigate: (tab: string) => void;
}

export function OverviewView({ store, campaignFilter, onNavigate }: OverviewViewProps) {
  const { state, can } = store;
  const metrics = computeHubMetrics(state, campaignFilter);
  const canViewPii = can('view_pii');

  const funnelSteps = [
    { label: 'Imported', value: metrics.imported },
    { label: 'Eligible', value: metrics.eligible },
    { label: 'Researched', value: metrics.researched },
    { label: 'Approved / Sent', value: metrics.approved + metrics.queued + metrics.acceptedByGmail },
    { label: 'Accepted by Gmail', value: metrics.acceptedByGmail },
    { label: 'Unique Responses', value: metrics.uniqueLinkedResponders },
  ];
  const funnelMax = Math.max(...funnelSteps.map((s) => s.value), 1);
  const ratingMax = Math.max(...metrics.ratingDistribution.map((r) => r.count), 1);

  const recentFeedback = state.feedbackResponses
    .filter((r) => campaignFilter === 'ALL' || r.campaignId === campaignFilter)
    .slice(0, 4);

  const pendingDraftsCount = metrics.awaitingReview;
  const activeCampaign =
    campaignFilter === 'ALL'
      ? state.campaigns.find((c) => c.status === 'ACTIVE' || c.status === 'PAUSED') ?? state.campaigns[0]
      : state.campaigns.find((c) => c.id === campaignFilter);

  const tokenPct = Math.min(
    100,
    Math.round((state.settings.tokensUsedToday / state.settings.dailyGeminiTokenBudget) * 100)
  );

  return (
    <div className="space-y-6">
      {/* Attention Banner for real operational states */}
      {(metrics.deliveryUnknown > 0 || state.settings.lastScheduledBackupMissed) && (
        <div className="bg-white border border-amber-300 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div className="text-sm text-slate-800 space-y-1">
              <p className="font-medium text-slate-900">Operational checks requiring review</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                {metrics.deliveryUnknown > 0 && (
                  <span>
                    <strong className="text-amber-800 tabular-nums">{metrics.deliveryUnknown}</strong> send attempt held in{' '}
                    <span className="font-mono">DELIVERY_UNKNOWN</span> (never auto-retried)
                  </span>
                )}
                {metrics.deliveryUnknown > 0 && state.settings.lastScheduledBackupMissed && (
                  <span aria-hidden="true">·</span>
                )}
                {state.settings.lastScheduledBackupMissed && (
                  <span>Scheduled local Docker n8n backup missed while workstation was offline</span>
                )}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {metrics.deliveryUnknown > 0 && (
              <button
                onClick={() => onNavigate('sent')}
                className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md hover:bg-amber-100 transition-colors whitespace-nowrap"
              >
                Reconcile Delivery
              </button>
            )}
            {state.settings.lastScheduledBackupMissed && (
              <button
                onClick={() => onNavigate('settings')}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                Open Backup &amp; Recovery
              </button>
            )}
          </div>
        </div>
      )}

      {/* Primary KPI Grid — Reconciled strictly to real records */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Eligible Customers</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.eligible}
            <span className="text-sm font-normal text-slate-400"> / {metrics.imported}</span>
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {metrics.excludedOrUnknown} excluded, unknown, or suppressed
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Awaiting Human Review</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.awaitingReview}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            <span className="text-emerald-700 font-medium tabular-nums">{metrics.approved}</span> approved ·{' '}
            <span className="tabular-nums">{metrics.queued}</span> queued
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Accepted by Gmail</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.acceptedByGmail}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Not confirmed delivery · {metrics.deliveryUnknown} unknown
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Unique Response Rate</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.uniqueResponseRate !== null ? `${metrics.uniqueResponseRate.toFixed(1)}%` : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {metrics.uniqueLinkedResponders} / {metrics.responseRateDenominator} invited ({metrics.formResponses} form · {metrics.emailReplies} email)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Avg Satisfaction (1–5)</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.avgSatisfaction !== null ? metrics.avgSatisfaction.toFixed(2) : '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            n={metrics.ratedResponsesCount} rated · {metrics.unratedResponsesCount} unrated excluded
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Opt-Outs &amp; Suppression</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.activeSuppressions}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Campaign opt-out rate:{' '}
            {metrics.optOutRate !== null ? `${metrics.optOutRate.toFixed(1)}%` : '—'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Open Feedback Issues</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.openIssuesCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            New or needing personal follow-up
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Daily Cap &amp; Posture</p>
          <p className="mt-1.5 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {metrics.acceptedByGmail} / {activeCampaign?.dailyCap ?? state.settings.globalDailySendCap}
          </p>
          <p className="mt-1 text-xs text-emerald-700 font-medium">
            {activeCampaign ? `${activeCampaign.status} · Live` : 'Ready · Live Workspace'}
          </p>
        </div>
      </div>

      {/* Charts Row: Outreach Funnel + Satisfaction Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Outreach Funnel</h2>
              <p className="text-xs text-slate-500">Reconciled counts from current workspace records</p>
            </div>
            <span className="text-xs text-slate-500 font-mono">
              {campaignFilter === 'ALL' ? 'All campaigns' : campaignFilter}
            </span>
          </div>

          <div className="space-y-3">
            {funnelSteps.map((step) => {
              const widthPct = Math.max(4, Math.round((step.value / funnelMax) * 100));
              return (
                <div key={step.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-700 font-medium">{step.label}</span>
                    <span className="font-mono tabular-nums text-slate-900">{step.value}</span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-sm overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 rounded-sm transition-all duration-200"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Satisfaction Distribution &amp; Top Areas</h2>
              <p className="text-xs text-slate-500">
                1–5 ratings (n={metrics.ratedResponsesCount}) · {metrics.unratedResponsesCount} unrated
              </p>
            </div>
            <button
              onClick={() => onNavigate('feedback')}
              className="text-xs font-medium text-indigo-600 hover:text-indigo-800 inline-flex items-center gap-1 whitespace-nowrap"
            >
              View inbox <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-2.5 mb-5">
            {metrics.ratingDistribution.map((row) => {
              const pct = Math.round((row.count / ratingMax) * 100);
              return (
                <div key={row.rating} className="flex items-center gap-3 text-xs">
                  <span className="w-14 font-mono tabular-nums text-slate-600">{row.rating} / 5</span>
                  <div className="flex-1 h-2 bg-slate-100 rounded-sm overflow-hidden">
                    <div
                      className={`h-full rounded-sm ${
                        row.rating >= 4
                          ? 'bg-emerald-600'
                          : row.rating === 3
                          ? 'bg-amber-500'
                          : 'bg-red-600'
                      }`}
                      style={{ width: `${row.count > 0 ? Math.max(8, pct) : 0}%` }}
                    />
                  </div>
                  <span className="w-6 text-right font-mono tabular-nums text-slate-800">
                    {row.count}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pt-4 border-t border-slate-200">
            <p className="text-xs font-medium text-slate-700 mb-2">Most requested improvement areas</p>
            {metrics.categoryCounts.length === 0 ? (
              <p className="text-xs text-slate-500">No improvement areas reported yet.</p>
            ) : (
              <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs">
                {metrics.categoryCounts.slice(0, 6).map((item) => (
                  <div key={item.label} className="flex items-center justify-between py-0.5">
                    <span className="text-slate-600 truncate pr-2">{item.label}</span>
                    <span className="font-mono tabular-nums text-slate-900 font-medium">
                      {item.count}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Bottom Row: Recent Feedback + Next Action & Honest Integration Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section className="lg:col-span-2 bg-white border border-slate-200 rounded-lg p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Recent Customer Feedback</h2>
              <p className="text-xs text-slate-500">
                Direct customer mapping enables personal follow-up on issues
              </p>
            </div>
            <button
              onClick={() => onNavigate('review')}
              className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 transition-colors whitespace-nowrap"
            >
              Review Next Draft ({pendingDraftsCount})
            </button>
          </div>

          {recentFeedback.length === 0 ? (
            <div className="py-8 text-center text-sm text-slate-500 border border-dashed border-slate-200 rounded-md">
              No feedback responses recorded for this campaign filter yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {recentFeedback.map((resp) => {
                const customer = state.customers.find((c) => c.id === resp.customerId);
                return (
                  <div key={resp.id} className="py-3.5 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500">
                        <span className="font-semibold text-slate-900">
                          {customer?.websiteTitle ?? customer?.ownerName ?? 'Linked Customer'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{resp.id}</span>
                        <span aria-hidden="true">·</span>
                        <span>{resp.source === 'native_form' ? 'Native Form' : 'Direct Gmail Reply'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{formatDateTime(resp.submittedAt)}</span>
                      </div>
                      <p className="text-sm text-slate-700 line-clamp-2">
                        {resp.difficulties || resp.workingWell || resp.featureRequests || 'No text comments provided.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500">
                        <span>
                          Contact: <span className="font-mono">{maskEmailForRole(customer?.email ?? null, canViewPii)}</span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Follow-up consent:{' '}
                          <strong className={resp.followUpConsent === 'yes' ? 'text-indigo-700' : 'text-slate-600'}>
                            {resp.followUpConsent}
                          </strong>
                        </span>
                      </div>
                    </div>
                    <div className="shrink-0 text-right space-y-1">
                      <p className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                        {resp.satisfactionRating ? `${resp.satisfactionRating} / 5` : 'Unrated'}
                      </p>
                      <p
                        className={`text-xs font-medium ${
                          resp.triageStatus === 'NEEDS_FOLLOW_UP'
                            ? 'text-red-700'
                            : resp.triageStatus === 'RESOLVED'
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {resp.triageStatus.replaceAll('_', ' ')}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Integration &amp; Free-Tier Health</h2>
            <p className="text-xs text-slate-500">Live workspace services connected via Render &amp; Supabase</p>
          </div>

          <div className="divide-y divide-slate-200 text-xs">
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium">Supabase (DB &amp; Auth)</span>
              {store.liveError ? (
                <span className="text-amber-800 font-medium">Needs Attention</span>
              ) : (
                <span className="text-emerald-700 font-medium">Connected · Live</span>
              )}
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium">Sanitized Google Sheet</span>
              <span
                className={`font-mono tabular-nums ${
                  store.serverEnv.sanitizedSheetConfigured ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {store.serverEnv.sanitizedSheetConfigured
                  ? state.customers.length > 0
                    ? `Connected · ${formatDateTime(state.settings.lastSheetSyncAt)}`
                    : 'Connected · Ready to sync'
                  : 'Not set on Render'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium">Gemini Research API</span>
              <span
                className={`font-mono ${
                  store.serverEnv.geminiConfigured ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {store.serverEnv.geminiConfigured ? state.settings.activeGeminiModel : 'API key not set'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium">Local Docker n8n CE</span>
              <span className="text-slate-600 inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-slate-500" />
                {state.serviceTokens.some((t) => t.status === 'active')
                  ? 'Token issued'
                  : store.serverEnv.n8nBridgeConfigured
                  ? 'Bridge ready'
                  : 'Issue token in Settings'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium">Production Sending Lock</span>
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  store.serverEnv.productionSendingEnabled ? 'text-emerald-700' : 'text-amber-800'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                {store.serverEnv.productionSendingEnabled ? 'Enabled (Live)' : 'Locked Off on Render'}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-2">
              <span className="text-slate-700 font-medium">Last Verified Backup</span>
              <span className="text-emerald-700 inline-flex items-center gap-1 font-mono tabular-nums">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {state.backups[0]?.id ?? 'None yet'}
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-200 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-600">Daily Gemini token guardrail</span>
              <span className="font-mono tabular-nums text-slate-800">
                {state.settings.tokensUsedToday.toLocaleString()} /{' '}
                {state.settings.dailyGeminiTokenBudget.toLocaleString()}
              </span>
            </div>
            <div className="h-1.5 bg-slate-100 rounded-sm overflow-hidden">
              <div className="h-full bg-indigo-600" style={{ width: `${tokenPct}%` }} />
            </div>
            <p className="text-[11px] text-slate-500">
              Paid model fallback blocked · ₹0 budget enforced
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
