import { useState, type ChangeEvent } from 'react';
import { ExternalLink, FileText, Image as ImageIcon, Trash2, Upload } from 'lucide-react';
import {
  formatBytes,
  getFontCssStack,
  renderEmailFromTemplate,
} from '../../../shared/domain';
import type { EmailFontFamily, MediaAsset, TypographyConfig } from '../../../shared/types';
import type { HubStore } from '../demo/useHubStore';

interface TemplatesFormViewProps {
  store: HubStore;
  onOpenPublicPreview: (mode: 'feedback' | 'unsubscribe', token: string) => void;
}

export function TemplatesFormView({ store, onOpenPublicPreview }: TemplatesFormViewProps) {
  const { state, can, notify } = store;
  const canEdit = can('manage_templates');

  const [selectedTplId, setSelectedTplId] = useState(state.templates[0]?.id ?? '');
  const activeTpl = state.templates.find((t) => t.id === selectedTplId) ?? state.templates[0];

  const [subject, setSubject] = useState(activeTpl.subject);
  const [fixedBody, setFixedBody] = useState(activeTpl.fixedBody);
  const [format, setFormat] = useState(activeTpl.format);
  const [includeOptOutUrl, setIncludeOptOutUrl] = useState(activeTpl.includeOptOutUrl);
  const [typography, setTypography] = useState<TypographyConfig>(activeTpl.typography);
  const [mediaIds, setMediaIds] = useState<string[]>(activeTpl.mediaAssetIds);
  const [previewSample, setPreviewSample] = useState<'fitness' | 'fashion' | 'travel'>('fitness');
  const [savingTemplate, setSavingTemplate] = useState(false);

  const switchTemplate = (id: string) => {
    const t = state.templates.find((x) => x.id === id);
    if (!t) return;
    setSelectedTplId(t.id);
    setSubject(t.subject);
    setFixedBody(t.fixedBody);
    setFormat(t.format);
    setIncludeOptOutUrl(t.includeOptOutUrl);
    setTypography(t.typography);
    setMediaIds(t.mediaAssetIds);
  };

  const sampleData = {
    fitness: {
      greeting: 'Hi Urban Fitness Team,',
      intro:
        'Your website publishes a weekly group class schedule alongside recurring class packs. Having an installable web app could give returning members a convenient way to check upcoming class times directly from their phone home screen.',
    },
    fashion: {
      greeting: 'Hi Maya,',
      intro:
        'Your storefront showcases small-batch seasonal linen releases and mobile product galleries. An installable web app could give returning customers a quick way to browse monthly restocks directly from their phone home screen.',
    },
    travel: {
      greeting: 'Hi Daniel,',
      intro:
        'Your website publishes day-by-day trail itineraries and seasonal packing checklists for upcoming guided trips. An installable web app could give travelers a handy shortcut to revisit trip details from their phone home screen.',
    },
  }[previewSample];

  const defaultSender = state.senderProfiles.find((s) => s.isDefault) ?? state.senderProfiles[0];
  const appOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://pwa-feedback-hub.vercel.app';
  const livePreview = renderEmailFromTemplate({
    template: {
      ...activeTpl,
      subject,
      fixedBody,
      format,
      includeOptOutUrl,
      typography,
      mediaAssetIds: mediaIds,
    },
    greeting: sampleData.greeting,
    personalizedIntro: sampleData.intro,
    sender: defaultSender,
    feedbackUrl: `${appOrigin}/feedback/<opaque-invitation-token>`,
    unsubscribeUrl: `${appOrigin}/unsubscribe/<opaque-unsubscribe-token>`,
  });

  const sampleLiveFeedbackToken =
    state.drafts
      .map((d) => d.renderedBody.match(/https?:\/\/[^\s]+\/feedback\/([^\s]+)/)?.[1])
      .find(Boolean) ?? null;
  const sampleLiveUnsubToken =
    state.drafts
      .map((d) => d.renderedBody.match(/https?:\/\/[^\s]+\/unsubscribe\/([^\s]+)/)?.[1])
      .find(Boolean) ?? null;

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>, usage: MediaAsset['usage']) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const allowed: MediaAsset['mimeType'][] = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type as MediaAsset['mimeType'])) {
      notify('error', 'Only PNG, JPG, WebP, or PDF assets are allowed.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      notify('error', 'File exceeds the 2 MB limit (protects Supabase Free storage & Gmail deliverability).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      store.addMediaAsset({
        filename: file.name,
        mimeType: file.type as MediaAsset['mimeType'],
        sizeBytes: file.size,
        usage,
        previewDataUrl: file.type.startsWith('image/') ? String(reader.result) : undefined,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-6">
      {/* Template & Typography Studio */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Email Template, Typography &amp; AI Writing Preferences
              </h2>
              <p className="text-xs text-slate-500">
                Typography, text sizes, and tone rules version with the template and pass to the mail composer &amp; AI stage.
              </p>
            </div>
            <select
              value={selectedTplId}
              onChange={(e) => switchTemplate(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            >
              {state.templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} (v{t.versionNumber})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Subject Line</label>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                disabled={!canEdit}
                className="w-full px-3 py-1.5 border border-slate-300 rounded-md"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Delivery Format</label>
                <select
                  value={format}
                  disabled={!canEdit}
                  onChange={(e) => setFormat(e.target.value as 'plain_text' | 'styled_html')}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  <option value="plain_text">Plain Text (Recommended for Gmail deliverability)</option>
                  <option value="styled_html">Clean Inline-Styled HTML (Applies chosen font/size)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">AI Opening Tone</label>
                <select
                  value={typography.writingTone}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTypography({
                      ...typography,
                      writingTone: e.target.value as TypographyConfig['writingTone'],
                    })
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md bg-white"
                >
                  <option value="neutral-friendly">Neutral &amp; Friendly (Default)</option>
                  <option value="concise-direct">Concise &amp; Direct</option>
                  <option value="warm-consultative">Warm &amp; Consultative</option>
                </select>
              </div>
            </div>

            {/* Font & Size Controls */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-md">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email Font</label>
                <select
                  value={typography.emailFontFamily}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setTypography({
                      ...typography,
                      emailFontFamily: e.target.value as EmailFontFamily,
                    })
                  }
                  className="w-full px-2 py-1 border border-slate-300 rounded bg-white text-xs"
                >
                  <option value="system-sans">System Sans</option>
                  <option value="public-sans">Public Sans</option>
                  <option value="georgia-serif">Georgia Serif</option>
                  <option value="ibm-mono">IBM Plex Mono</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Email Size (px)</label>
                <input
                  type="number"
                  min={13}
                  max={19}
                  disabled={!canEdit}
                  value={typography.emailBodySizePx}
                  onChange={(e) =>
                    setTypography({ ...typography, emailBodySizePx: Number(e.target.value) })
                  }
                  className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Form Heading (px)</label>
                <input
                  type="number"
                  min={20}
                  max={32}
                  disabled={!canEdit}
                  value={typography.formHeadingSizePx}
                  onChange={(e) =>
                    setTypography({ ...typography, formHeadingSizePx: Number(e.target.value) })
                  }
                  className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">Form Body (px)</label>
                <input
                  type="number"
                  min={13}
                  max={18}
                  disabled={!canEdit}
                  value={typography.formBodySizePx}
                  onChange={(e) =>
                    setTypography({ ...typography, formBodySizePx: Number(e.target.value) })
                  }
                  className="w-full px-2 py-1 border border-slate-300 rounded bg-white font-mono"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="font-medium text-slate-700">Master Template Body</label>
                <span className="font-mono text-[11px] text-slate-500">
                  Vars: {'{{greeting}} {{personalized_intro}} {{feedback_url}} {{signature}} {{opt_out_line}}'}
                </span>
              </div>
              <textarea
                rows={12}
                value={fixedBody}
                disabled={!canEdit}
                onChange={(e) => setFixedBody(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-md font-mono text-xs leading-relaxed"
              />
            </div>

            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={includeOptOutUrl}
                disabled={!canEdit}
                onChange={(e) => setIncludeOptOutUrl(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600"
              />
              Automatically include unique opaque Native Unsubscribe link in every outreach email
            </label>

            <div className="flex justify-end pt-2 border-t border-slate-200">
              <button
                disabled={!canEdit || savingTemplate}
                onClick={async () => {
                  setSavingTemplate(true);
                  try {
                    await store.updateTemplate(activeTpl.id, {
                      subject,
                      fixedBody,
                      format,
                      includeOptOutUrl,
                      typography,
                      mediaAssetIds: mediaIds,
                    });
                  } finally {
                    setSavingTemplate(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 disabled:opacity-40"
              >
                {savingTemplate ? 'Saving…' : 'Save New Template Version'}
              </button>
            </div>
          </div>
        </section>

        {/* Live Rendered Email Preview */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Live Template Preview</h3>
              <p className="text-xs text-slate-500">Sample copy preview · Zero unresolved placeholders</p>
            </div>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded text-[11px]">
              {(
                [
                  ['fitness', 'Fitness'],
                  ['fashion', 'Fashion'],
                  ['travel', 'Travel'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setPreviewSample(k)}
                  className={`px-2 py-1 rounded font-medium ${
                    previewSample === k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 text-xs font-mono text-slate-700">
              Subject: {subject}
            </div>
            <div
              className="p-4 whitespace-pre-wrap text-slate-800 bg-white max-h-[380px] overflow-y-auto"
              style={{
                fontFamily: getFontCssStack(typography.emailFontFamily),
                fontSize: `${typography.emailBodySizePx}px`,
                lineHeight: typography.emailLineHeight,
              }}
            >
              {livePreview}
            </div>
          </div>

          {/* Native Public Form & Unsubscribe Launcher */}
          <div className="pt-3 border-t border-slate-200 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-900">
              Native Branded Public Pages (Independent of Local n8n)
            </h3>
            <p className="text-xs text-slate-600">
              Open the isolated customer-facing surfaces directly using a live campaign invitation token (no admin nav,
              no PII in URL):
            </p>
            {sampleLiveFeedbackToken || sampleLiveUnsubToken ? (
              <div className="flex flex-wrap gap-2">
                {sampleLiveFeedbackToken && (
                  <button
                    onClick={() => onOpenPublicPreview('feedback', sampleLiveFeedbackToken)}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-indigo-600 rounded-md hover:bg-indigo-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    Open Native Feedback Form
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
                {sampleLiveUnsubToken && (
                  <button
                    onClick={() => onOpenPublicPreview('unsubscribe', sampleLiveUnsubToken)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    Open Native Unsubscribe Page
                    <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 italic">
                Create a campaign cohort with at least one verified eligible customer to generate live opaque invitation
                tokens for previewing the customer feedback and unsubscribe pages.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Media, Brand Logos & Bounded Attachments Manager */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Media, Brand Images &amp; Bounded Attachments
            </h2>
            <p className="text-xs text-slate-500">
              PNG/JPG/WebP/PDF strictly capped at ≤2 MB (stored in Supabase Storage, never raw Postgres blobs).
              Attachments default OFF on cold feedback emails to protect personal Gmail deliverability.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" />
              Upload Form / Newsletter Media
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                disabled={!canEdit}
                onChange={(e) => handleFileUpload(e, 'newsletter_attachment')}
                className="hidden"
              />
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {state.mediaAssets.map((asset) => {
            const attached = mediaIds.includes(asset.id);
            return (
              <div
                key={asset.id}
                className="border border-slate-200 rounded-md p-3 flex items-start justify-between gap-3 text-xs"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {asset.previewDataUrl ? (
                    <img
                      src={asset.previewDataUrl}
                      alt={asset.filename}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 object-cover rounded border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                      {asset.mimeType === 'application/pdf' ? (
                        <FileText className="w-4 h-4 text-slate-500" />
                      ) : (
                        <ImageIcon className="w-4 h-4 text-slate-500" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">{asset.filename}</p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      {formatBytes(asset.sizeBytes)} · {asset.usage.replaceAll('_', ' ')}
                    </p>
                    <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-700">
                      <input
                        type="checkbox"
                        checked={attached}
                        disabled={!canEdit}
                        onChange={(e) =>
                          setMediaIds((prev) =>
                            e.target.checked ? [...prev, asset.id] : prev.filter((id) => id !== asset.id)
                          )
                        }
                        className="rounded border-slate-300 text-indigo-600"
                      />
                      Attach to selected template
                    </label>
                  </div>
                </div>
                <button
                  onClick={() => store.deleteMediaAsset(asset.id)}
                  disabled={!canEdit}
                  className="p-1 text-slate-400 hover:text-red-600 disabled:opacity-40"
                  aria-label={`Delete ${asset.filename}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
