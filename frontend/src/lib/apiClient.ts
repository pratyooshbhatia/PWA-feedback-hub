import type { OptOutScope } from '../../../shared/types';
import { getBrowserSupabaseClient } from './supabaseClient';

/**
 * Returns configured external backend base URL (e.g. Render URL when frontend is on Vercel/Cloudflare),
 * or '' (same-origin) when running behind our integrated full-stack server.
 */
export function getApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (!raw) return '';
  return raw.replace(/\/+$/, '');
}

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const client = getBrowserSupabaseClient();
  if (!client) return {};
  const { data } = await client.auth.getSession();
  const accessToken = data.session?.access_token;
  return accessToken ? { Authorization: `Bearer ${accessToken}` } : {};
}

export interface BackendHealthPayload {
  ok: boolean;
  service: string;
  phase: string;
  productionSendingEnabled: boolean;
  testModeDefault: boolean;
  integrations: {
    supabaseConfigured: boolean;
    supabaseKeyMode: string;
    supabaseJwksReady: boolean;
    supabaseDatabaseUrlConfigured: boolean;
    geminiConfigured: boolean;
    sanitizedSheetConfigured: boolean;
    n8nBridgeConfigured: boolean;
  };
}

export async function fetchBackendHealth(): Promise<BackendHealthPayload | null> {
  const base = getApiBaseUrl();
  try {
    const res = await fetch(`${base}/api/health`, { method: 'GET' });
    if (!res.ok) return null;
    return (await res.json()) as BackendHealthPayload;
  } catch {
    return null;
  }
}

export async function fetchLivePublicFeedback(token: string) {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/public/feedback/${encodeURIComponent(token)}`);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

export async function postLivePublicFeedback(
  token: string,
  payload: {
    satisfactionRating: number | null;
    whatsWorking: string;
    difficulties: string;
    featureRequests: string;
    improvementAreas: string[];
    followUpConsent: boolean;
  }
) {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/public/feedback/${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    responseId?: string;
    error?: string;
  };
  return { ok: res.ok, data };
}

export async function fetchLivePublicUnsubscribe(token: string) {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/public/unsubscribe/${encodeURIComponent(token)}`);
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

export async function postLivePublicUnsubscribe(token: string, scope: OptOutScope) {
  const base = getApiBaseUrl();
  const res = await fetch(`${base}/api/public/unsubscribe/${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmed: true, scope }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    blockedDraftsCount?: number;
  };
  return { ok: res.ok, data };
}

export async function callAuthenticatedAdminApi<T = Record<string, unknown>>(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = 'POST',
  body?: unknown
): Promise<{ ok: boolean; status: number; data: T }> {
  const base = getApiBaseUrl();
  const authHeaders = await getAdminAuthHeaders();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 55_000);
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const isAbort = err instanceof DOMException && err.name === 'AbortError';
    const message = isAbort
      ? `Backend (${base || origin}) timed out after 55s while waking from Render Free sleep. Click Retry Sync.`
      : `Unable to reach backend API (${base || origin}). Confirm CORS_ALLOWED_ORIGINS on Render includes ${origin} (no trailing slash) and that Render is awake.`;
    return {
      ok: false,
      status: 0,
      data: { error: message } as T,
    };
  } finally {
    window.clearTimeout(timer);
  }
}
