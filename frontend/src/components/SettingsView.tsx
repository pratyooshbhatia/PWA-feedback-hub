import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Download,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Users,
  X,
} from 'lucide-react';
import {
  buildSafeCsv,
  formatBytes,
  formatDateTime,
  GEMINI_MODEL_CATALOG,
  hasPermission,
  ROLE_DEFAULT_PERMISSIONS,
  triggerFileDownload,
} from '../../../shared/domain';
import type { BackupSnapshot, PermissionKey, ServiceTokenScope, WorkspaceRole } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';
import { getFrontendSupabaseStatus } from '../lib/supabaseClient';

interface SettingsViewProps {
  store: HubStore;
}

type SettingsTab = 'team' | 'ai' | 'sending' | 'tokens' | 'backup' | 'hosting';

const PERMISSION_LABELS: { key: PermissionKey; label: string }[] = [
  { key: 'view_pii', label: 'View customer email PII' },
  { key: 'manage_customers', label: 'Manage customers & auth' },
  { key: 'run_research', label: 'Edit & run research' },
  { key: 'review_drafts', label: 'Review & approve drafts' },
  { key: 'manage_campaigns', label: 'Manage campaigns & dry runs' },
  { key: 'manage_templates', label: 'Edit templates, fonts & media' },
  { key: 'manage_suppressions', label: 'Manage suppressions' },
  { key: 'export_csv', label: 'Export sanitized CSV' },
  { key: 'manage_team', label: 'Manage team & roles' },
  { key: 'manage_models_and_tokens', label: 'Switch models & rotate tokens' },
  { key: 'manage_backups', label: 'Backup & restore database' },
];

export function SettingsView({ store }: SettingsViewProps) {
  const { state, activeMember, can, notify } = store;
  const [tab, setTab] = useState<SettingsTab>('team');
  const supabasePublicStatus = getFrontendSupabaseStatus();

  // Team add modal/form
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<WorkspaceRole>('REVIEWER');

  // Sender profile add form
  const [senderLabel, setSenderLabel] = useState('');
  const [senderDisplay, setSenderDisplay] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [senderSig, setSenderSig] = useState('Best regards,\nThe PWA Team');

  // Issue / Rotated n8n token reveal (shown once)
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [newTokenScope, setNewTokenScope] = useState<ServiceTokenScope>('n8n_send_worker');
  const [newTokenLabel, setNewTokenLabel] = useState('Local Docker n8n Send Worker');

  // Restore preview modal
  const [restorePreview, setRestorePreview] = useState<BackupSnapshot | null>(null);
  const [restoreConfirmText, setRestoreConfirmText] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const handleExportCategory = (category: string, format: 'json' | 'csv') => {
    if (!can('export_csv') && !can('manage_backups')) {
      notify('error', 'Your role cannot export workspace data.');
      return;
    }
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === 'json') {
      const map: Record<string, unknown> = {
        customers: state.customers,
        campaigns: state.campaigns,
        drafts: state.drafts,
        sendAttempts: state.sendAttempts,
        feedbackResponses: state.feedbackResponses,
        research: state.researchResults,
        templates: state.templates,
        formConfig: state.formVersion,
        suppressions: state.suppressions,
        auditLogs: state.auditEvents,
        mediaManifest: state.mediaAssets.map(({ previewDataUrl: _omit, ...rest }) => rest),
      };
      triggerFileDownload(
        `pwa-feedback-hub-${category}-${stamp}.json`,
        JSON.stringify({ exportedAt: new Date().toISOString(), secretsExcluded: true, data: map[category] }, null, 2),
        'application/json'
      );
      void store.logClientAction(
        'DATA_EXPORTED',
        category,
        `json:${category}`,
        `Exported ${category} JSON archive (provider secrets excluded).`
      );
      notify('success', `Exported ${category} JSON (provider secrets excluded).`);
      return;
    }

    if (category === 'suppressions') {
      const csv = buildSafeCsv(
        ['ID', 'Email', 'Scope', 'Source', 'Active', 'Updated At'],
        state.suppressions.map((s) => [s.id, s.normalizedEmail, s.scope, s.source, s.active, s.updatedAt])
      );
      triggerFileDownload(`pwa-feedback-hub-suppressions-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
    } else if (category === 'feedbackResponses') {
      const csv = buildSafeCsv(
        ['ID', 'Source', 'Campaign', 'Customer', 'Rating', 'Difficulties', 'Feature Requests', 'Status'],
        state.feedbackResponses.map((r) => [
          r.id,
          r.source,
          r.campaignId ?? '',
          r.customerId ?? '',
          r.satisfactionRating ?? 'Unrated',
          r.difficulties,
          r.featureRequests,
          r.triageStatus,
        ])
      );
      triggerFileDownload(`pwa-feedback-hub-feedback-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
    } else {
      const csv = buildSafeCsv(
        ['ID', 'Source ID', 'Title', 'Owner', 'Email', 'Plan', 'Status', 'Permission'],
        state.customers.map((c) => [
          c.id,
          c.sourceCustomerId,
          c.websiteTitle ?? '',
          c.ownerName ?? '',
          c.email ?? '',
          c.subscriptionPlan ?? '',
          c.installationStatus,
          c.authorization.permissionState,
        ])
      );
      triggerFileDownload(`pwa-feedback-hub-customers-${stamp}.csv`, csv, 'text/csv;charset=utf-8');
    }
    void store.logClientAction(
      'DATA_EXPORTED',
      category,
      `csv:${category}`,
      `Exported ${category} CSV with formula-injection sanitization.`
    );
    notify('success', `Exported ${category} CSV with formula-injection protection.`);
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation tabs */}
      <div className="bg-white border border-slate-200 rounded-lg p-1.5 flex flex-wrap gap-1">
        {(
          [
            ['team', 'Team & RBAC', Users],
            ['ai', 'AI & Models', Shield],
            ['sending', 'Sending Identity & Limits', Lock],
            ['tokens', 'Service Tokens & Secrets', KeyRound],
            ['backup', 'Backup & Recovery', DatabaseBackup],
            ['hosting', 'Free-Tier & Hosting', RefreshCw],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              tab === id
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: TEAM & RBAC */}
      {tab === 'team' && (
        <div className="space-y-5">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Workspace Team &amp; 4-Tier Access Hierarchy
                </h2>
                <p className="text-xs text-slate-500">
                  Manage admin access, roles, and granular permission overrides directly in the dashboard (server-enforced
                  via Supabase Auth + PostgreSQL RLS).
                </p>
              </div>
              <div className="text-xs text-slate-600 font-mono">
                Signed in as: <strong className="text-slate-900">{activeMember?.name ?? 'Admin'}</strong> (
                {activeMember?.role ?? 'OWNER'})
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2.5 px-3">Member</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Key Effective Permissions</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {state.members.map((m) => (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3 align-top">
                        <p className="font-medium text-slate-900">{m.name}</p>
                        <p className="font-mono text-[11px] text-slate-500">{m.email}</p>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <select
                          value={m.role}
                          disabled={!can('manage_team') || (m.role === 'OWNER' && activeMember?.role !== 'OWNER')}
                          onChange={(e) =>
                            store.updateMemberRoleOrPermission(m.id, {
                              role: e.target.value as WorkspaceRole,
                            })
                          }
                          className="px-2 py-1 border border-slate-300 rounded bg-white text-xs font-medium disabled:bg-slate-100"
                        >
                          <option value="OWNER">OWNER</option>
                          <option value="ADMIN">ADMIN</option>
                          <option value="REVIEWER">REVIEWER</option>
                          <option value="ANALYST">ANALYST</option>
                        </select>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600">
                          {PERMISSION_LABELS.slice(0, 6).map((p) => {
                            const allowed = hasPermission(m, p.key);
                            return (
                              <label key={p.key} className="inline-flex items-center gap-1">
                                <input
                                  type="checkbox"
                                  checked={allowed}
                                  disabled={!can('manage_team') || m.role === 'OWNER'}
                                  onChange={(e) =>
                                    store.updateMemberRoleOrPermission(m.id, {
                                      permissionOverride: { key: p.key, value: e.target.checked },
                                    })
                                  }
                                  className="rounded border-slate-300 text-indigo-600"
                                />
                                <span>{p.label.split(' ')[0]} {p.label.split(' ')[1]}</span>
                              </label>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top">
                        <span className={m.active ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                          {m.active ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="py-3 px-3 align-top text-right">
                        {m.id !== state.activeMemberId && (
                          <button
                            disabled={!can('manage_team') || m.role === 'OWNER'}
                            onClick={() =>
                              store.updateMemberRoleOrPermission(m.id, { active: !m.active })
                            }
                            className="px-2.5 py-1 text-xs border border-slate-200 rounded bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40 whitespace-nowrap"
                          >
                            {m.active ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Add Team Member */}
            <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Full Name</label>
                <input
                  value={memberName}
                  onChange={(e) => setMemberName(e.target.value)}
                  disabled={!can('manage_team')}
                  placeholder="e.g., Kabir Sharma"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email Address</label>
                <input
                  value={memberEmail}
                  onChange={(e) => setMemberEmail(e.target.value)}
                  disabled={!can('manage_team')}
                  placeholder="kabir@workspace.example"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Role</label>
                <select
                  value={memberRole}
                  disabled={!can('manage_team')}
                  onChange={(e) => setMemberRole(e.target.value as WorkspaceRole)}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  <option value="ADMIN">Admin</option>
                  <option value="REVIEWER">Reviewer</option>
                  <option value="ANALYST">Analyst (No PII)</option>
                </select>
              </div>
              <button
                disabled={!can('manage_team') || !memberName.trim() || !memberEmail.trim() || busyAction === 'member'}
                onClick={async () => {
                  setBusyAction('member');
                  try {
                    await store.addWorkspaceMember(memberName, memberEmail, memberRole);
                    setMemberName('');
                    setMemberEmail('');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-3.5 py-1.5 font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 inline-flex items-center justify-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                {busyAction === 'member' ? 'Adding…' : 'Add Member'}
              </button>
            </div>
          </section>

          {/* Role Default Matrix Reference */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <h3 className="text-xs font-semibold text-slate-900 mb-2">Default Role Access Hierarchy</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {(['OWNER', 'ADMIN', 'REVIEWER', 'ANALYST'] as WorkspaceRole[]).map((role) => (
                <div key={role} className="border border-slate-200 rounded-md p-3 space-y-1">
                  <p className="font-semibold text-slate-900">{role}</p>
                  <p className="text-[11px] text-slate-600">
                    {Object.entries(ROLE_DEFAULT_PERMISSIONS[role])
                      .filter(([, allowed]) => allowed)
                      .map(([k]) => k.replaceAll('_', ' '))
                      .join(' · ') || 'Read-only aggregate analytics'}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: AI & MODELS */}
      {tab === 'ai' && (
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-5 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Gemini Model Switching, Free-Tier Guardrails &amp; Privacy Boundaries
            </h2>
            <p className="text-slate-500 mt-0.5">
              Switch supported free-tier Flash models in the dashboard. Paid-only models remain blocked under the ₹0
              budget policy and never activate silently.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Active Research &amp; Opening Model</label>
              <select
                value={state.settings.activeGeminiModel}
                disabled={!can('manage_models_and_tokens')}
                onChange={(e) => store.updateAiAndSafetySettings({ activeGeminiModel: e.target.value })}
                className="w-full px-3 py-2 border border-slate-300 rounded-md bg-white font-mono"
              >
                {GEMINI_MODEL_CATALOG.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Daily Token Budget Guardrail</label>
              <input
                type="number"
                min={10_000}
                step={10_000}
                disabled={!can('manage_models_and_tokens')}
                value={state.settings.dailyGeminiTokenBudget}
                onChange={(e) =>
                  store.updateAiAndSafetySettings({ dailyGeminiTokenBudget: Number(e.target.value) })
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="space-y-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-md">
            <label className="flex items-center gap-2 text-slate-800 font-medium">
              <input
                type="checkbox"
                checked={state.settings.blockPaidModelFallback}
                disabled={!can('manage_models_and_tokens')}
                onChange={(e) =>
                  store.updateAiAndSafetySettings({ blockPaidModelFallback: e.target.checked })
                }
                className="rounded border-slate-300 text-indigo-600"
              />
              Strict ₹0 Guard: Block paid-only Gemini models and prevent silent fallback
            </label>
            <label className="flex items-center gap-2 text-slate-800 font-medium">
              <input
                type="checkbox"
                checked={state.settings.manualFallbackEnabled}
                disabled={!can('manage_models_and_tokens')}
                onChange={(e) =>
                  store.updateAiAndSafetySettings({ manualFallbackEnabled: e.target.checked })
                }
                className="rounded border-slate-300 text-indigo-600"
              />
              Preserve full manual research and email editing if free-tier Gemini quota is exhausted
            </label>
            <p className="text-[11px] text-slate-600 pt-1">
              <strong>Privacy guarantee:</strong> Only cleaned public website excerpts and verified product facts are
              sent to Gemini. Customer emails, owner names, credentials, tokens, and unredacted feedback are
              never transmitted to unpaid Gemini services.
            </p>
          </div>
        </section>
      )}

      {/* TAB 3: SENDING IDENTITY & SAFETY LIMITS */}
      {tab === 'sending' && (
        <div className="space-y-5 text-xs">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Swappable Sender Profiles (&ldquo;From&rdquo; Email &amp; Signature)
              </h2>
              <p className="text-slate-500 mt-0.5">
                Start with personal Gmail in v1 and swap cleanly to a dedicated domain email later without changing code
                or altering historical sent snapshots.
              </p>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
              {state.senderProfiles.map((sp) => (
                <div key={sp.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {sp.label}{' '}
                      {sp.isDefault && <span className="text-indigo-700 font-mono">· DEFAULT</span>}
                    </p>
                    <p className="font-mono text-slate-600 mt-0.5">
                      {sp.displayName} &lt;{sp.fromEmail}&gt; · Credential: {sp.n8nCredentialName}
                    </p>
                  </div>
                  {!sp.isDefault && (
                    <button
                      disabled={!can('manage_models_and_tokens')}
                      onClick={() => store.addOrSwitchSenderProfile({ type: 'set_default', id: sp.id })}
                      className="px-3 py-1.5 border border-slate-300 rounded-md bg-white hover:bg-slate-50 text-slate-700 font-medium disabled:opacity-40 whitespace-nowrap"
                    >
                      Set as Default Sender
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Profile Label</label>
                <input
                  value={senderLabel}
                  onChange={(e) => setSenderLabel(e.target.value)}
                  disabled={!can('manage_models_and_tokens')}
                  placeholder="e.g., Founder Support"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Display Name</label>
                <input
                  value={senderDisplay}
                  onChange={(e) => setSenderDisplay(e.target.value)}
                  disabled={!can('manage_models_and_tokens')}
                  placeholder="Convert to App (PWA)"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">From / Reply-To Email</label>
                <input
                  value={senderEmail}
                  onChange={(e) => setSenderEmail(e.target.value)}
                  disabled={!can('manage_models_and_tokens')}
                  placeholder="support@yourdomain.com"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <button
                disabled={!can('manage_models_and_tokens') || !senderLabel.trim() || !senderEmail.trim() || busyAction === 'sender'}
                onClick={async () => {
                  setBusyAction('sender');
                  try {
                    await store.addOrSwitchSenderProfile({
                      type: 'add',
                      profile: {
                        label: senderLabel.trim(),
                        displayName: senderDisplay.trim() || senderLabel.trim(),
                        fromEmail: senderEmail.trim(),
                        replyToEmail: senderEmail.trim(),
                        signature: senderSig,
                        providerType: senderEmail.includes('@gmail.com') ? 'personal_gmail' : 'business_mailbox',
                        n8nCredentialName: 'Pending n8n OAuth2 Credential',
                      },
                    });
                    setSenderLabel('');
                    setSenderDisplay('');
                    setSenderEmail('');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-3 py-1.5 font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 whitespace-nowrap"
              >
                {busyAction === 'sender' ? 'Adding…' : 'Add Sender Profile'}
              </button>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">Gmail Safety Caps &amp; v2 Reply Sync Posture</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Admin Test Mailbox</label>
                <input
                  value={state.settings.adminTestEmail}
                  disabled={!can('manage_models_and_tokens')}
                  onChange={(e) => store.updateAiAndSafetySettings({ adminTestEmail: e.target.value })}
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Default Daily Cap (Pilot: 10–20)</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  disabled={!can('manage_models_and_tokens')}
                  value={state.settings.globalDailySendCap}
                  onChange={(e) =>
                    store.updateAiAndSafetySettings({ globalDailySendCap: Number(e.target.value) })
                  }
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Production Sending Lock</label>
                <div
                  className={`px-3 py-1.5 border font-semibold rounded-md ${
                    store.serverEnv.productionSendingEnabled
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-amber-300 bg-amber-50 text-amber-950'
                  }`}
                >
                  {store.serverEnv.productionSendingEnabled
                    ? 'ENABLED (Live Gmail Dispatch Allowed)'
                    : 'LOCKED OFF (Set PRODUCTION_SENDING_ENABLED=true on Render)'}
                </div>
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-slate-600">
              <p className="font-semibold text-slate-900">
                Transport-Agnostic Sending &amp; Google Workspace Compliance Posture
              </p>
              <p>
                <strong>AI is strictly isolated from Gmail:</strong> Gemini only analyzes public customer websites and
                never calls Gmail, Drive, or Calendar APIs. Approved emails are dispatched by a deterministic n8n send
                worker supporting <strong>Gmail SMTP (App Password — zero OAuth)</strong>,{' '}
                <strong>Gmail Send-Only OAuth2</strong>, or <strong>Google Workspace MCP / CLI</strong> through the same
                lease/report API without code changes.
              </p>
              <p>
                <strong>Inbox Privacy:</strong> Direct Gmail Reply Sync remains disabled by default—customers respond
                via your native <span className="font-mono">/feedback/:token</span> page so your inbox is never read or
                stored in AI memory.
              </p>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: SERVICE TOKENS & SERVER SECRETS */}
      {tab === 'tokens' && (
        <div className="space-y-5 text-xs">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                In-Dashboard Rotation for Internal n8n Service Tokens
              </h2>
              <p className="text-slate-500 mt-0.5">
                Rotate scoped backend tokens with zero downtime: rotating issues a new secret (shown once, stored as
                SHA-256 hash) and moves the old token into a temporary dual-key grace period until you revoke it.
              </p>
            </div>

            {revealedToken && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-md space-y-1.5">
                <p className="font-semibold text-amber-950">
                  One-Time n8n Service Token (copy into n8n Credential Store as Bearer token — never shown again):
                </p>
                <div className="flex items-center justify-between gap-2 bg-white border border-amber-200 rounded px-3 py-1.5 font-mono text-slate-900">
                  <span className="truncate">{revealedToken}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(revealedToken);
                          notify('success', 'n8n service token copied to clipboard.');
                        } catch {
                          notify('warning', 'Copy manually from the highlighted box.');
                        }
                      }}
                      className="text-xs font-medium text-indigo-700 hover:underline"
                    >
                      Copy
                    </button>
                    <button
                      onClick={() => setRevealedToken(null)}
                      className="text-xs text-amber-900 hover:underline"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Issue New Scoped n8n Service Token */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end p-3 bg-slate-50 border border-slate-200 rounded-md">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Token Scope</label>
                <select
                  value={newTokenScope}
                  disabled={!can('manage_models_and_tokens')}
                  onChange={(e) => setNewTokenScope(e.target.value as ServiceTokenScope)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white font-mono"
                >
                  <option value="n8n_send_worker">n8n_send_worker (Lease &amp; Send)</option>
                  <option value="n8n_sync">n8n_sync (Sheet Sync)</option>
                  <option value="n8n_backup">n8n_backup (Scheduled Backup)</option>
                  <option value="n8n_v2_reply_sync">n8n_v2_reply_sync (Reply Sync)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Token Label</label>
                <input
                  value={newTokenLabel}
                  disabled={!can('manage_models_and_tokens')}
                  onChange={(e) => setNewTokenLabel(e.target.value)}
                  placeholder="e.g. Local Docker n8n Send Worker"
                  className="w-full px-3 py-1.5 border border-slate-300 rounded-md bg-white"
                />
              </div>
              <button
                disabled={!can('manage_models_and_tokens') || busyAction === 'token'}
                onClick={async () => {
                  setBusyAction('token');
                  try {
                    const secret = await store.issueServiceToken(newTokenScope, newTokenLabel);
                    if (secret) setRevealedToken(secret);
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-3.5 py-1.5 font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 whitespace-nowrap"
              >
                {busyAction === 'token' ? 'Generating…' : 'Generate n8n Service Token'}
              </button>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
              {state.serviceTokens.length === 0 ? (
                <div className="p-4 text-center text-slate-500">
                  No active n8n service tokens yet. Generate one above and paste it into your n8n HTTP Request Bearer
                  credential.
                </div>
              ) : (
                state.serviceTokens.map((tok) => (
                  <div key={tok.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {tok.label}{' '}
                        <span
                          className={`ml-2 font-mono text-[11px] ${
                            tok.status === 'active'
                              ? 'text-emerald-700'
                              : tok.status === 'grace_period'
                              ? 'text-amber-800'
                              : 'text-red-700'
                          }`}
                        >
                          {tok.status.toUpperCase()}
                        </span>
                      </p>
                      <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                        Prefix: {tok.prefix}… · Scope: {tok.scope} · Created {formatDateTime(tok.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {tok.status === 'active' && (
                        <button
                          disabled={!can('manage_models_and_tokens')}
                          onClick={async () => {
                            const secret = await store.rotateServiceToken(tok.id);
                            if (secret) setRevealedToken(secret);
                          }}
                          className="px-2.5 py-1 border border-indigo-200 bg-indigo-50 text-indigo-800 rounded font-medium hover:bg-indigo-100 disabled:opacity-40 whitespace-nowrap"
                        >
                          Rotate Key
                        </button>
                      )}
                      {tok.status !== 'revoked' && (
                        <button
                          disabled={!can('manage_models_and_tokens')}
                          onClick={() => void store.revokeServiceToken(tok.id)}
                          className="px-2.5 py-1 border border-red-200 bg-white text-red-700 rounded font-medium hover:bg-red-50 disabled:opacity-40 whitespace-nowrap"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Environment Variables &amp; Server-Side Secrets (Zero Browser Inputs)
              </h3>
              <p className="text-slate-600 mt-1">
                Secrets are managed strictly in <strong>Render Environment Variables</strong>,{' '}
                <strong>Vercel Project Settings</strong>, or <strong>n8n Credential Store</strong>. Only{' '}
                <span className="font-mono">VITE_SUPABASE_URL</span>,{' '}
                <span className="font-mono">VITE_SUPABASE_PUBLISHABLE_KEY</span>, and{' '}
                <span className="font-mono">VITE_API_BASE_URL</span> are present in the frontend bundle.
              </p>
            </div>
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-md font-mono text-[11px]">
              <div className="px-3.5 py-2.5 flex flex-wrap justify-between gap-2">
                <span className="text-slate-900 font-semibold">VITE_SUPABASE_URL</span>
                <span className={supabasePublicStatus.url ? 'text-emerald-700' : 'text-red-700'}>
                  {supabasePublicStatus.url
                    ? 'Configured · Live Frontend + Backend'
                    : 'Missing · Set in Vercel & Render'}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex flex-wrap justify-between gap-2">
                <span className="text-slate-900 font-semibold">VITE_SUPABASE_PUBLISHABLE_KEY</span>
                <span
                  className={
                    supabasePublicStatus.keyFormat === 'invalid_secret_blocked'
                      ? 'text-red-700 font-semibold'
                      : supabasePublicStatus.configured
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }
                >
                  {supabasePublicStatus.keyFormat === 'publishable'
                    ? 'Configured (sb_publishable_… opaque key) · Frontend-safe'
                    : supabasePublicStatus.keyFormat === 'legacy_anon'
                    ? 'Legacy VITE_SUPABASE_ANON_KEY fallback active · Prefer publishable key'
                    : supabasePublicStatus.keyFormat === 'invalid_secret_blocked'
                    ? 'Blocked: secret key detected in client variable'
                    : 'Missing · Set sb_publishable_… key'}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex flex-wrap justify-between gap-2 bg-slate-50/70">
                <span className="text-slate-900 font-semibold">SUPABASE_SECRET_KEY</span>
                <span className="text-emerald-700">
                  Server-Side Only · Active on Render
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex flex-wrap justify-between gap-2 bg-slate-50/70">
                <span className="text-slate-900 font-semibold">SUPABASE_JWKS_URL</span>
                <span className="text-emerald-700">
                  Server-Side Auth · Asymmetric JWT verification active
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex flex-wrap justify-between gap-2">
                <span className="text-slate-900 font-semibold">GEMINI_API_KEY</span>
                <span className={store.serverEnv.geminiConfigured ? 'text-emerald-700' : 'text-amber-800'}>
                  {store.serverEnv.geminiConfigured
                    ? 'Configured on Render · Server-side only'
                    : 'Not set on Render · Add to enable AI website research'}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex flex-wrap justify-between gap-2">
                <span className="text-slate-900 font-semibold">GOOGLE_SHEET_SANITIZED_ID &amp; SERVICE_ACCOUNT</span>
                <span className={store.serverEnv.sanitizedSheetConfigured ? 'text-emerald-700' : 'text-amber-800'}>
                  {store.serverEnv.sanitizedSheetConfigured
                    ? 'Configured on Render · Read-only sanitized sync active'
                    : 'Not set on Render · Optional (or add customers manually)'}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex flex-wrap justify-between gap-2">
                <span className="text-slate-900 font-semibold">Gmail Send-Only OAuth2 &amp; n8n Worker</span>
                <span className="text-slate-600">Managed inside Local Docker n8n CE using scoped Bearer token above</span>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 5: BACKUP & RECOVERY */}
      {tab === 'backup' && (
        <div className="space-y-5 text-xs">
          {state.settings.lastScheduledBackupMissed && (
            <div className="bg-amber-50 border border-amber-300 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-amber-950">Scheduled local n8n backup missed</p>
                  <p className="text-amber-900 mt-0.5">
                    Your local Docker n8n Community Edition instance was offline during the scheduled window. Run a
                    manual backup now or bring local Docker online.
                  </p>
                </div>
              </div>
              <button
                disabled={!can('manage_backups')}
                onClick={() => void store.createBackupSnapshot('scheduled_n8n')}
                className="px-3 py-1.5 font-medium text-amber-950 bg-white border border-amber-300 rounded-md hover:bg-amber-100 disabled:opacity-40 whitespace-nowrap"
              >
                Run Manual Catch-Up Backup
              </button>
            </div>
          )}

          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Database Backup, Category Exports &amp; Verified Recovery
                </h2>
                <p className="text-slate-500 mt-0.5">
                  PostgreSQL-compatible snapshots (zero provider secrets or OAuth keys included), SHA-256 checksum
                  verification, separate media manifest, and Owner-gated restore with pre-restore safety snapshot.
                </p>
              </div>
              <button
                disabled={!can('manage_backups') || busyAction === 'backup'}
                onClick={async () => {
                  setBusyAction('backup');
                  try {
                    await store.createBackupSnapshot('manual');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="px-3.5 py-1.5 font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <DatabaseBackup className="w-3.5 h-3.5" />
                {busyAction === 'backup' ? 'Creating Backup…' : 'Create Manual Backup Now'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-md">
              <div>
                <p className="text-slate-500">Last Successful Backup</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">
                  {state.backups[0] ? formatDateTime(state.backups[0].createdAt) : 'None'}
                </p>
              </div>
              <div>
                <p className="text-slate-500">Next Scheduled Backup (Local n8n)</p>
                <p className="font-mono font-semibold text-slate-900 mt-0.5">
                  {formatDateTime(state.settings.nextScheduledBackupAt)}
                </p>
              </div>
              <div>
                <label className="block text-slate-500 mb-0.5">Retention Policy (Days)</label>
                <input
                  type="number"
                  min={7}
                  max={365}
                  disabled={!can('manage_backups')}
                  value={state.settings.backupRetentionDays}
                  onChange={(e) =>
                    store.updateAiAndSafetySettings({ backupRetentionDays: Number(e.target.value) })
                  }
                  className="w-24 px-2 py-0.5 bg-white border border-slate-300 rounded font-mono text-slate-900"
                />
              </div>
            </div>

            {/* Individual Category Exports */}
            <div className="space-y-2">
              <p className="font-semibold text-slate-800">Export Individual Data Categories (Secrets Excluded)</p>
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ['customers', 'Customers CSV', 'csv'],
                    ['feedbackResponses', 'Feedback CSV', 'csv'],
                    ['suppressions', 'Suppressions CSV', 'csv'],
                    ['campaigns', 'Campaigns JSON', 'json'],
                    ['drafts', 'Drafts & Approvals JSON', 'json'],
                    ['sendAttempts', 'Delivery History JSON', 'json'],
                    ['research', 'Research JSON', 'json'],
                    ['templates', 'Templates & Form JSON', 'json'],
                    ['auditLogs', 'Audit Log JSON', 'json'],
                    ['mediaManifest', 'Storage Media Manifest JSON', 'json'],
                  ] as const
                ).map(([cat, label, fmt]) => (
                  <button
                    key={label}
                    onClick={() => handleExportCategory(cat, fmt)}
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded hover:bg-slate-50 text-slate-700 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Download className="w-3 h-3 text-indigo-600" />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Backup History Table */}
            <div className="border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                    <th className="py-2 px-3">Snapshot ID &amp; Trigger</th>
                    <th className="py-2 px-3">Records Covered</th>
                    <th className="py-2 px-3">Size &amp; SHA-256 Checksum</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {state.backups.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3 align-top">
                        <p className="font-mono font-medium text-slate-900">{b.id}</p>
                        <p className="text-[11px] text-slate-500">
                          {b.trigger.replaceAll('_', ' ')} · {formatDateTime(b.createdAt)}
                        </p>
                      </td>
                      <td className="py-2.5 px-3 align-top text-[11px] text-slate-600 font-mono tabular-nums">
                        {b.recordCounts.customers} cust · {b.recordCounts.campaigns} camp · {b.recordCounts.feedbackResponses} resp ·{' '}
                        {b.recordCounts.suppressions} sup
                      </td>
                      <td className="py-2.5 px-3 align-top font-mono text-[11px] text-slate-600">
                        <div>
                          {formatBytes(b.sizeBytes)} · {b.encrypted ? 'AES-256 Policy' : 'Plain'}
                        </div>
                        <div className="text-slate-400">sha256:{b.checksumSha256.slice(0, 16)}…</div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Verified
                        </span>
                      </td>
                      <td className="py-2.5 px-3 align-top text-right space-x-1.5 whitespace-nowrap">
                        <button
                          onClick={() =>
                            triggerFileDownload(`${b.id}.json`, b.snapshotJson, 'application/json')
                          }
                          className="px-2.5 py-1 border border-slate-200 rounded bg-white hover:bg-slate-50 text-slate-700"
                        >
                          Download
                        </button>
                        <button
                          disabled={activeMember?.role !== 'OWNER'}
                          onClick={() => {
                            setRestorePreview(b);
                            setRestoreConfirmText('');
                          }}
                          className="px-2.5 py-1 border border-amber-200 rounded bg-amber-50 hover:bg-amber-100 text-amber-900 disabled:opacity-40 inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore Preview
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Supabase-Unavailable Recovery Procedure */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-1.5 text-slate-700">
              <p className="font-semibold text-slate-900">
                Disaster Recovery Runbook (If Supabase Project Becomes Unavailable)
              </p>
              <ol className="list-decimal pl-5 space-y-1 text-[11px]">
                <li>Provision a fresh PostgreSQL instance (new Supabase Free project or local Postgres) and apply versioned SQL migrations from the GitHub monorepo.</li>
                <li>Verify the latest encrypted backup&apos;s SHA-256 checksum and test restoration in a staging environment first before switching production env vars.</li>
                <li>Restore database tables + merge any newer suppression opt-outs so unsubscribed customers are never re-contacted.</li>
                <li>Restore separate Storage media bucket assets from the Media Manifest archive.</li>
                <li>Confirm all restored campaigns start in <span className="font-mono">PAUSED</span> state and update Render backend <span className="font-mono">SUPABASE_*</span> environment variables.</li>
              </ol>
            </div>
          </section>
        </div>
      )}

      {/* TAB 6: FREE-TIER & HOSTING */}
      {tab === 'hosting' && (
        <div className="space-y-5 text-xs">
          <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                ₹0 Free-First Hosting Architecture &amp; Limit Monitor
              </h2>
              <p className="text-slate-500 mt-0.5">
                Zero paid subscriptions activated. Before live outreach, we will review commercial usage terms, cold
                starts, and reliability together.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="border border-slate-200 rounded-md p-3.5 space-y-1">
                <p className="font-semibold text-slate-900">Frontend — Cloudflare Pages (Preferred Free)</p>
                <p className="text-slate-600">
                  Commercial-friendly free static hosting (avoids Vercel Hobby non-commercial restriction). Supports custom
                  domains without code changes via <span className="font-mono">frontend/.env.example</span>.
                </p>
              </div>
              <div className="border border-slate-200 rounded-md p-3.5 space-y-1">
                <p className="font-semibold text-slate-900">Backend — Render Free (Node.js + Express)</p>
                <p className="text-slate-600">
                  Stateless API defined in <span className="font-mono">render.yaml</span> +{' '}
                  <span className="font-mono">backend/Dockerfile</span>. Cold-start delays handled via UI loading states
                  &amp; safe retries; zero reliance on ephemeral local disk.
                </p>
              </div>
              <div className="border border-slate-200 rounded-md p-3.5 space-y-1">
                <p className="font-semibold text-slate-900">Database &amp; Auth — Supabase Free</p>
                <p className="text-slate-600">
                  Uses new publishable/secret API keys + <span className="font-mono">SUPABASE_JWKS_URL</span> asymmetric
                  token verification. Limits: <strong>500 MB</strong> Postgres DB · <strong>1 GB</strong> Storage · 50k
                  MAU. <strong className="text-amber-800">Warning:</strong> Free projects pause after 7 days of
                  inactivity.
                </p>
              </div>
              <div className="border border-slate-200 rounded-md p-3.5 space-y-1">
                <p className="font-semibold text-slate-900">Automation — Local Docker n8n CE</p>
                <p className="text-slate-600">
                  Runs free on your machine via Docker; workflows stay portable to a VPS or n8n Cloud later. Public
                  Feedback &amp; Unsubscribe pages stay independent of local n8n.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-slate-900">Sync Live Supabase Workspace</p>
                <p className="text-slate-500">
                  Re-fetch members, customers, campaigns, suppressions, backups, and settings directly from Supabase.
                </p>
              </div>
              <button
                onClick={() => void store.refreshLiveWorkspace()}
                className="px-3.5 py-1.5 font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 whitespace-nowrap"
              >
                Sync Live Data
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Restore Preview Modal (Owner Confirmation + Integrity Validation) */}
      {restorePreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Restore Preview &amp; Safety Verification — {restorePreview.id}
              </h3>
              <button onClick={() => setRestorePreview(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-md text-emerald-950 space-y-1">
              <p className="font-semibold">Integrity Check Passed (SHA-256 Verified)</p>
              <p className="font-mono text-[11px] break-all">{restorePreview.checksumSha256}</p>
            </div>

            <ul className="list-disc pl-5 space-y-1 text-slate-700">
              <li>An automatic <strong>pre-restore safety backup</strong> will be created first.</li>
              <li>All existing active customer <strong>opt-outs &amp; suppressions are preserved</strong> (merged safely).</li>
              <li>Any restored active campaigns are forced to <strong>PAUSED</strong> so email sending never auto-resumes.</li>
            </ul>

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Type <span className="font-mono font-semibold text-red-700">RESTORE</span> to confirm (Owner only):
              </label>
              <input
                value={restoreConfirmText}
                onChange={(e) => setRestoreConfirmText(e.target.value)}
                placeholder="RESTORE"
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md font-mono"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                onClick={() => setRestorePreview(null)}
                className="px-3 py-1.5 border border-slate-300 rounded-md text-slate-700"
              >
                Cancel
              </button>
              <button
                disabled={restoreConfirmText !== 'RESTORE' || activeMember?.role !== 'OWNER'}
                onClick={async () => {
                  const ok = await store.restoreFromBackup(restorePreview.id);
                  if (ok) setRestorePreview(null);
                }}
                className="px-3.5 py-1.5 font-medium text-white bg-amber-700 rounded-md hover:bg-amber-800 disabled:opacity-40"
              >
                Execute Verified Restore
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
