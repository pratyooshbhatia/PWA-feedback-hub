import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface FrontendSupabaseStatus {
  configured: boolean;
  keyFormat: 'publishable' | 'legacy_anon' | 'invalid_secret_blocked' | 'missing';
  url: string | null;
}

let browserClient: SupabaseClient | null = null;

/**
 * Inspects strictly public client-safe Supabase environment variables.
 * Only VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (with optional legacy
 * VITE_SUPABASE_ANON_KEY fallback) are ever read in the frontend bundle.
 * Never treats the publishable API key as a JWT and blocks accidental secret keys.
 */
export function getFrontendSupabaseStatus(): FrontendSupabaseStatus {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || null;
  const publishable = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || '';
  const legacyAnon = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
  const candidate = publishable || legacyAnon;

  if (!url || !candidate) {
    return { configured: false, keyFormat: 'missing', url };
  }
  if (candidate.startsWith('sb_secret_')) {
    return { configured: false, keyFormat: 'invalid_secret_blocked', url };
  }
  if (candidate.startsWith('sb_publishable_')) {
    return { configured: true, keyFormat: 'publishable', url };
  }
  return {
    configured: true,
    keyFormat: publishable ? 'publishable' : 'legacy_anon',
    url,
  };
}

/**
 * Returns a browser-safe Supabase client when configured for Phase 2+,
 * or null cleanly during Phase 1 Interactive Demo.
 */
export function getBrowserSupabaseClient(): SupabaseClient | null {
  if (browserClient) return browserClient;
  const status = getFrontendSupabaseStatus();
  if (!status.configured || !status.url) return null;

  const key =
    (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ||
    (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ||
    '';

  if (!key || key.startsWith('sb_secret_')) return null;

  browserClient = createClient(status.url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
  return browserClient;
}
