import { useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckSquare,
  FileCode2,
  Globe,
  History,
  Menu,
  MessageSquareText,
  Send,
  Settings,
  ShieldOff,
  Users,
  X,
} from 'lucide-react';
import { useHubStore } from './demo/useHubStore';
import { ActivityLogView } from './components/ActivityLogView';
import { CampaignsView } from './components/CampaignsView';
import { CustomersView } from './components/CustomersView';
import { FeedbackView } from './components/FeedbackView';
import { OverviewView } from './components/OverviewView';
import { PublicFeedbackPage } from './components/PublicFeedbackPage';
import { PublicUnsubscribePage } from './components/PublicUnsubscribePage';
import { ResearchView } from './components/ResearchView';
import { ReviewQueueView } from './components/ReviewQueueView';
import { SentErrorsView } from './components/SentErrorsView';
import { SettingsView } from './components/SettingsView';
import { SuppressionView } from './components/SuppressionView';
import { TemplatesFormView } from './components/TemplatesFormView';

type NavId =
  | 'overview'
  | 'customers'
  | 'research'
  | 'review'
  | 'campaigns'
  | 'feedback'
  | 'templates'
  | 'sent'
  | 'suppression'
  | 'settings'
  | 'activity';

const NAV_ITEMS: { id: NavId; label: string; icon: typeof BarChart3 }[] = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'research', label: 'Research', icon: Globe },
  { id: 'review', label: 'Review Queue', icon: CheckSquare },
  { id: 'campaigns', label: 'Campaigns', icon: Send },
  { id: 'feedback', label: 'Feedback & Insights', icon: MessageSquareText },
  { id: 'templates', label: 'Templates & Form', icon: FileCode2 },
  { id: 'sent', label: 'Sent / Errors', icon: History },
  { id: 'suppression', label: 'Suppression & Opt-outs', icon: ShieldOff },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'activity', label: 'Activity Log', icon: Activity },
];

export function AppShell() {
  const store = useHubStore();
  const [activeNav, setActiveNav] = useState<NavId>('overview');
  const [campaignFilter, setCampaignFilter] = useState<string>('ALL');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [publicPreview, setPublicPreview] = useState<{
    mode: 'feedback' | 'unsubscribe';
    token: string;
  } | null>(null);

  // Render completely isolated public customer surfaces when previewing them
  if (publicPreview?.mode === 'feedback') {
    return (
      <PublicFeedbackPage
        store={store}
        token={publicPreview.token}
        onExitPreview={() => setPublicPreview(null)}
      />
    );
  }
  if (publicPreview?.mode === 'unsubscribe') {
    return (
      <PublicUnsubscribePage
        store={store}
        token={publicPreview.token}
        onExitPreview={() => setPublicPreview(null)}
      />
    );
  }

  const pendingReviewCount = store.state.drafts.filter(
    (d) => d.status === 'READY_FOR_REVIEW' || d.status === 'INVALIDATED'
  ).length;
  const openFeedbackCount = store.state.feedbackResponses.filter(
    (r) => r.triageStatus === 'NEW' || r.triageStatus === 'NEEDS_FOLLOW_UP'
  ).length;

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activeNav)?.label ?? 'Overview';

  const openPublicPreview = (mode: 'feedback' | 'unsubscribe', token: string) => {
    setPublicPreview({ mode, token });
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Conspicuous DEMO & TEST MODE Banner */}
      <div className="bg-amber-950 text-amber-50 px-4 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 border-b border-amber-900">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className="font-semibold tracking-tight text-amber-200">
            PHASE 1 INTERACTIVE DEMO
          </span>
          <span aria-hidden="true">·</span>
          <span>Fictional data persisted locally</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-amber-200">TEST MODE ON · PRODUCTION SENDING DISABLED</span>
          <span aria-hidden="true">·</span>
          <span>₹0 Budget</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => openPublicPreview('feedback', 'fbk_demo_urban_9f3a8c72e1')}
            className="text-amber-200 hover:text-white underline whitespace-nowrap"
          >
            Test Public Form
          </button>
          <button
            onClick={() => openPublicPreview('unsubscribe', 'uns_demo_urban_4c8e1a29b0')}
            className="text-amber-200 hover:text-white underline whitespace-nowrap"
          >
            Test Opt-Out Page
          </button>
          <button
            onClick={store.resetDemoData}
            className="px-2 py-0.5 bg-amber-900 hover:bg-amber-800 border border-amber-700 rounded text-amber-100 whitespace-nowrap"
          >
            Reset Demo
          </button>
        </div>
      </div>

      <div className="flex-1 flex min-h-0">
        {/* Desktop Sidebar (248px) */}
        <aside className="hidden lg:flex w-[248px] shrink-0 bg-white border-r border-slate-200 flex-col justify-between">
          <div>
            <div className="h-14 px-5 flex items-center border-b border-slate-200">
              <span className="font-display font-bold text-base tracking-tight text-slate-900 whitespace-nowrap">
                PWA Feedback Hub
              </span>
            </div>
            <nav className="p-3 space-y-0.5" aria-label="Primary admin navigation">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeNav === item.id;
                const count =
                  item.id === 'review'
                    ? pendingReviewCount
                    : item.id === 'feedback'
                    ? openFeedbackCount
                    : null;
                return (
                  <button
                    key={item.id}
                    onClick={() => setActiveNav(item.id)}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-md transition-colors ${
                      active
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100/70'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 truncate">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {count !== null && count > 0 && (
                      <span className="font-mono text-[11px] tabular-nums text-indigo-700 font-semibold">
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Active RBAC Persona Footer */}
          <div className="p-3.5 border-t border-slate-200 space-y-1.5 text-xs">
            <label className="block text-[11px] font-medium text-slate-500">
              Active Demo Role (RBAC)
            </label>
            <select
              value={store.state.activeMemberId}
              onChange={(e) => store.switchActiveMember(e.target.value)}
              className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-medium text-slate-900"
            >
              {store.state.members
                .filter((m) => m.active)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.role})
                  </option>
                ))}
            </select>
            <p className="text-[11px] text-slate-500 truncate">
              {store.state.settings.customerFacingBrand}
            </p>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div className="fixed inset-0 bg-slate-900/40" onClick={() => setMobileMenuOpen(false)} />
            <div className="relative w-64 bg-white border-r border-slate-200 flex flex-col justify-between z-10">
              <div>
                <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200">
                  <span className="font-display font-bold text-sm text-slate-900">PWA Feedback Hub</span>
                  <button onClick={() => setMobileMenuOpen(false)} className="p-1 text-slate-500">
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <nav className="p-3 space-y-0.5">
                  {NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          setActiveNav(item.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-md ${
                          activeNav === item.id
                            ? 'bg-indigo-50 text-indigo-700'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </nav>
              </div>
            </div>
          </div>
        )}

        {/* Main Viewport */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Clean Top Context Bar */}
          <header className="h-14 bg-white border-b border-slate-200 px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-md"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-400 hidden sm:inline whitespace-nowrap">Workspace</span>
                <span className="text-slate-300 hidden sm:inline">/</span>
                <h1 className="font-semibold text-slate-900 truncate">{currentNavLabel}</h1>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {activeNav === 'overview' && (
                <select
                  value={campaignFilter}
                  onChange={(e) => setCampaignFilter(e.target.value)}
                  aria-label="Filter overview by campaign"
                  className="px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 max-w-[220px]"
                >
                  <option value="ALL">All campaigns</option>
                  {store.state.campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id} · {c.name}
                    </option>
                  ))}
                </select>
              )}
              <button
                onClick={() => setActiveNav('review')}
                className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 transition-colors whitespace-nowrap shrink-0"
              >
                Review Queue ({pendingReviewCount})
              </button>
            </div>
          </header>

          {/* Active Section Content */}
          <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
            {activeNav === 'overview' && (
              <OverviewView
                store={store}
                campaignFilter={campaignFilter}
                onNavigate={(tab) => setActiveNav(tab as NavId)}
              />
            )}
            {activeNav === 'customers' && <CustomersView store={store} />}
            {activeNav === 'research' && <ResearchView store={store} />}
            {activeNav === 'review' && (
              <ReviewQueueView store={store} onOpenPublicPreview={openPublicPreview} />
            )}
            {activeNav === 'campaigns' && <CampaignsView store={store} />}
            {activeNav === 'feedback' && <FeedbackView store={store} />}
            {activeNav === 'templates' && (
              <TemplatesFormView store={store} onOpenPublicPreview={openPublicPreview} />
            )}
            {activeNav === 'sent' && <SentErrorsView store={store} />}
            {activeNav === 'suppression' && (
              <SuppressionView store={store} onOpenPublicPreview={openPublicPreview} />
            )}
            {activeNav === 'settings' && <SettingsView store={store} />}
            {activeNav === 'activity' && <ActivityLogView store={store} />}
          </main>
        </div>
      </div>

      {/* Non-blocking Toast Notifications */}
      {store.toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full px-4 sm:px-0">
          {store.toasts.map((t) => (
            <div
              key={t.id}
              className={`px-3.5 py-2.5 rounded-lg border shadow-sm text-xs flex items-start justify-between gap-2 ${
                t.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-900'
                  : t.tone === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-950'
                  : t.tone === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : 'bg-white border-slate-200 text-slate-800'
              }`}
            >
              <span>{t.message}</span>
              <button
                onClick={() => store.dismissToast(t.id)}
                className="text-current opacity-60 hover:opacity-100 shrink-0"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
