import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckSquare,
  FileCode2,
  Globe,
  History,
  LogOut,
  Menu,
  MessageSquareText,
  RefreshCw,
  Send,
  Settings,
  ShieldOff,
  Users,
  X,
} from 'lucide-react';
import { useHubStore } from './demo/useHubStore';
import { getBrowserSupabaseClient, getFrontendSupabaseStatus } from './lib/supabaseClient';
import { ActivityLogView } from './components/ActivityLogView';
import { AdminAuthGate } from './components/AdminAuthGate';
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

function parseDirectPublicRoute(): { mode: 'feedback' | 'unsubscribe'; token: string; standalone: true } | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname;
  const fbMatch = path.match(/^\/feedback\/([^/?#]+)$/);
  if (fbMatch?.[1]) {
    return { mode: 'feedback', token: decodeURIComponent(fbMatch[1]), standalone: true };
  }
  const unsMatch = path.match(/^\/unsubscribe\/([^/?#]+)$/);
  if (unsMatch?.[1]) {
    return { mode: 'unsubscribe', token: decodeURIComponent(unsMatch[1]), standalone: true };
  }
  return null;
}

export function AppShell() {
  const supabaseStatus = getFrontendSupabaseStatus();
  const [authReady, setAuthReady] = useState(!supabaseStatus.configured);
  const [authEmail, setAuthEmail] = useState<string | null>(null);
  const [forceDemoPreview, setForceDemoPreview] = useState(false);

  const isLiveAuthenticated = supabaseStatus.configured && Boolean(authEmail) && !forceDemoPreview;
  const store = useHubStore({ liveMode: isLiveAuthenticated, authEmail });

  const [activeNav, setActiveNav] = useState<NavId>('overview');
  const [campaignFilter, setCampaignFilter] = useState<string>('ALL');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [publicPreview, setPublicPreview] = useState<{
    mode: 'feedback' | 'unsubscribe';
    token: string;
    standalone?: boolean;
  } | null>(() => parseDirectPublicRoute());

  useEffect(() => {
    const client = getBrowserSupabaseClient();
    if (!client) {
      setAuthReady(true);
      return;
    }
    let mounted = true;
    void client.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setAuthEmail(data.session?.user?.email ?? null);
      setAuthReady(true);
    });
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      setAuthEmail(session?.user?.email ?? null);
      setAuthReady(true);
    });
    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const handleSignOut = async () => {
    const client = getBrowserSupabaseClient();
    if (client) {
      await client.auth.signOut();
    }
    setAuthEmail(null);
    setForceDemoPreview(false);
  };

  // Render completely isolated public customer surfaces (never blocked by admin login!)
  if (publicPreview?.mode === 'feedback') {
    return (
      <PublicFeedbackPage
        store={store}
        token={publicPreview.token}
        standalonePublicRoute={Boolean(publicPreview.standalone)}
        onExitPreview={() => setPublicPreview(null)}
      />
    );
  }
  if (publicPreview?.mode === 'unsubscribe') {
    return (
      <PublicUnsubscribePage
        store={store}
        token={publicPreview.token}
        standalonePublicRoute={Boolean(publicPreview.standalone)}
        onExitPreview={() => setPublicPreview(null)}
      />
    );
  }

  // When Supabase keys are configured, open directly into Live Auth (NOT Demo Mode)
  if (supabaseStatus.configured && !forceDemoPreview) {
    if (!authReady) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center text-xs text-slate-600">
          Checking Supabase workspace session…
        </div>
      );
    }
    if (!authEmail) {
      return <AdminAuthGate onEnterDemoPreview={() => setForceDemoPreview(true)} />;
    }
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
      {/* Mode & Safety Banner */}
      <div
        className={`${
          isLiveAuthenticated ? 'bg-slate-900 text-slate-100 border-slate-800' : 'bg-amber-950 text-amber-50 border-amber-900'
        } px-4 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 border-b`}
      >
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className={`font-semibold tracking-tight ${isLiveAuthenticated ? 'text-emerald-300' : 'text-amber-200'}`}>
            {isLiveAuthenticated ? 'LIVE SUPABASE WORKSPACE' : 'DEMO MODE (ADD SUPABASE KEYS FOR LIVE)'}
          </span>
          <span aria-hidden="true">·</span>
          <span>
            {isLiveAuthenticated
              ? `Signed in as ${authEmail}`
              : 'Fictional data persisted locally'}
          </span>
          <span aria-hidden="true">·</span>
          <span className={`font-mono ${isLiveAuthenticated ? 'text-slate-300' : 'text-amber-200'}`}>
            TEST MODE ON · PRODUCTION SENDING LOCKED
          </span>
          <span aria-hidden="true">·</span>
          <span>₹0 Budget</span>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {isLiveAuthenticated ? (
            <>
              <button
                onClick={() => void store.refreshLiveWorkspace()}
                className="text-slate-200 hover:text-white inline-flex items-center gap-1 whitespace-nowrap"
              >
                <RefreshCw className={`w-3 h-3 ${store.liveLoading ? 'animate-spin' : ''}`} />
                Sync Live DB
              </button>
              <button
                onClick={() => void handleSignOut()}
                className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <LogOut className="w-3 h-3" />
                Sign Out
              </button>
            </>
          ) : (
            <>
              {supabaseStatus.configured && (
                <button
                  onClick={() => setForceDemoPreview(false)}
                  className="text-emerald-300 hover:text-white underline whitespace-nowrap"
                >
                  Sign In to Live DB
                </button>
              )}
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
            </>
          )}
        </div>
      </div>

      {/* Live Supabase Migration / Error Callout (when authenticated before SQL migration is run) */}
      {isLiveAuthenticated && store.liveError && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>Live Supabase Connection Notice:</strong> {store.liveError}
          </div>
          <button
            onClick={() => void store.refreshLiveWorkspace()}
            className="px-2.5 py-1 bg-white border border-amber-300 rounded font-medium hover:bg-amber-100 whitespace-nowrap"
          >
            Retry Sync
          </button>
        </div>
      )}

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

          {/* Authenticated Live Account OR Demo RBAC Persona Footer */}
          <div className="p-3.5 border-t border-slate-200 space-y-1.5 text-xs">
            {isLiveAuthenticated ? (
              <>
                <p className="text-[11px] font-medium text-emerald-700">Authenticated Account</p>
                <p className="font-semibold text-slate-900 truncate">
                  {store.activeMember?.name ?? authEmail}
                </p>
                <p className="font-mono text-[11px] text-slate-500 truncate">
                  {store.activeMember?.role ?? 'OWNER'} · {authEmail}
                </p>
              </>
            ) : (
              <>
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
              </>
            )}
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
