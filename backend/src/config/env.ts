export type SupabaseKeyFormat = 'publishable' | 'secret' | 'legacy_jwt' | 'unknown' | 'missing';

export interface SupabaseServerConfig {
  url: string | null;
  publishableKey: string | null;
  publishableKeyFormat: SupabaseKeyFormat;
  secretKey: string | null;
  secretKeyFormat: SupabaseKeyFormat;
  jwksUrl: string | null;
  jwksUrlExplicit: boolean;
  databaseUrl: string | null;
  adminAllowlistEmails: string[];
  keyMode: 'publishable_secret' | 'mixed' | 'legacy' | 'unconfigured';
  warnings: string[];
  errors: string[];
}

export interface BackendEnvConfig {
  port: number;
  nodeEnv: string;
  publicAppUrl: string;
  corsAllowedOrigins: string[];
  productionSendingEnabled: boolean;
  testModeDefault: boolean;
  geminiConfigured: boolean;
  sanitizedSheetConfigured: boolean;
  n8nBridgeConfigured: boolean;
  supabase: SupabaseServerConfig;
}

/**
 * Classifies Supabase API keys WITHOUT parsing them as JWTs.
 * New Supabase keys (`sb_publishable_...`, `sb_secret_...`) are opaque keys, not JWTs.
 */
export function classifySupabaseApiKey(key: string | null | undefined): SupabaseKeyFormat {
  if (!key || !key.trim()) return 'missing';
  const trimmed = key.trim();
  if (trimmed.startsWith('sb_publishable_')) return 'publishable';
  if (trimmed.startsWith('sb_secret_')) return 'secret';
  if (trimmed.startsWith('eyJ') && trimmed.split('.').length === 3) return 'legacy_jwt';
  return 'unknown';
}

function isValidHttpUrl(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function isValidPostgresUrl(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:';
  } catch {
    return false;
  }
}

export function loadBackendEnv(env: Record<string, string | undefined> = process.env): BackendEnvConfig {
  const warnings: string[] = [];
  const errors: string[] = [];

  const rawUrl = (env.VITE_SUPABASE_URL || env.SUPABASE_URL || '').trim() || null;
  const url = rawUrl && isValidHttpUrl(rawUrl) ? rawUrl.replace(/\/+$/, '') : null;
  if (rawUrl && !url) {
    errors.push('VITE_SUPABASE_URL is not a valid HTTP(S) URL.');
  }

  // Prefer new publishable key; retain backward compatibility with legacy anon key
  const rawPubKey = (
    env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    env.SUPABASE_PUBLISHABLE_KEY ||
    env.VITE_SUPABASE_ANON_KEY ||
    env.SUPABASE_ANON_KEY ||
    ''
  ).trim() || null;
  const publishableKeyFormat = classifySupabaseApiKey(rawPubKey);

  if (publishableKeyFormat === 'secret') {
    errors.push('VITE_SUPABASE_PUBLISHABLE_KEY must not contain a secret key (sb_secret_...).');
  } else if (publishableKeyFormat === 'legacy_jwt') {
    warnings.push('Using legacy Supabase anon key fallback; migrate to VITE_SUPABASE_PUBLISHABLE_KEY.');
  }

  // Prefer new secret key (strictly server-side); retain backward compatibility with legacy service_role key
  const rawSecretKey = (
    env.SUPABASE_SECRET_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim() || null;
  const secretKeyFormat = classifySupabaseApiKey(rawSecretKey);

  if (secretKeyFormat === 'publishable') {
    errors.push('SUPABASE_SECRET_KEY must not contain a publishable key (sb_publishable_...).');
  } else if (secretKeyFormat === 'legacy_jwt') {
    warnings.push('Using legacy SUPABASE_SERVICE_ROLE_KEY fallback; prefer SUPABASE_SECRET_KEY.');
  }

  // Prefer explicit SUPABASE_JWKS_URL; derive standard Supabase asymmetric JWKS endpoint if omitted
  const rawJwksUrl = (env.SUPABASE_JWKS_URL || '').trim() || null;
  let jwksUrl: string | null = null;
  let jwksUrlExplicit = false;
  if (rawJwksUrl) {
    if (isValidHttpUrl(rawJwksUrl)) {
      jwksUrl = rawJwksUrl;
      jwksUrlExplicit = true;
    } else {
      errors.push('SUPABASE_JWKS_URL is not a valid HTTP(S) URL.');
    }
  } else if (url) {
    jwksUrl = `${url}/auth/v1/.well-known/jwks.json`;
  }

  // Strictly server-side Postgres connection string
  const rawDatabaseUrl = (env.SUPABASE_DATABASE_URL || '').trim() || null;
  const databaseUrl = rawDatabaseUrl && isValidPostgresUrl(rawDatabaseUrl) ? rawDatabaseUrl : null;
  if (rawDatabaseUrl && !databaseUrl) {
    errors.push('SUPABASE_DATABASE_URL must be a valid postgres:// or postgresql:// connection string.');
  }

  // Guard against accidental VITE_ exposure of secret vars
  if (env.VITE_SUPABASE_SECRET_KEY || env.VITE_SUPABASE_DATABASE_URL) {
    errors.push('Detected forbidden VITE_ prefix on SUPABASE_SECRET_KEY or SUPABASE_DATABASE_URL.');
  }

  let keyMode: SupabaseServerConfig['keyMode'] = 'unconfigured';
  if (publishableKeyFormat === 'publishable' && secretKeyFormat === 'secret') {
    keyMode = 'publishable_secret';
  } else if (publishableKeyFormat === 'legacy_jwt' && secretKeyFormat === 'legacy_jwt') {
    keyMode = 'legacy';
  } else if (rawPubKey || rawSecretKey) {
    keyMode = 'mixed';
  }

  const adminAllowlistEmails = (env.ADMIN_ALLOWLIST_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  const normalizeOrigin = (raw: string): string | null => {
    const cleaned = raw.trim().replace(/^['"]+|['"]+$/g, '');
    if (!cleaned) return null;
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      return parsed.origin;
    } catch {
      return null;
    }
  };

  const originSet = new Set<string>();
  for (const entry of (env.CORS_ALLOWED_ORIGINS || '').split(',')) {
    const normalized = normalizeOrigin(entry);
    if (normalized) originSet.add(normalized);
  }
  if (env.PUBLIC_APP_URL) {
    const publicOrigin = normalizeOrigin(env.PUBLIC_APP_URL);
    if (publicOrigin) originSet.add(publicOrigin);
  }
  if (originSet.size === 0 || (env.NODE_ENV || 'development') !== 'production') {
    originSet.add('http://localhost:3000');
  }
  const corsAllowedOrigins = Array.from(originSet);

  const publicAppUrl =
    (env.PUBLIC_APP_URL && normalizeOrigin(env.PUBLIC_APP_URL)) ||
    'https://pwa-feedback-hub.vercel.app';

  return {
    port: Number(env.PORT || 4000),
    nodeEnv: env.NODE_ENV || 'development',
    publicAppUrl,
    corsAllowedOrigins,
    productionSendingEnabled: env.PRODUCTION_SENDING_ENABLED === 'true',
    testModeDefault: env.TEST_MODE_DEFAULT === 'true',
    geminiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
    sanitizedSheetConfigured: Boolean(env.GOOGLE_SHEET_SANITIZED_ID?.trim()),
    n8nBridgeConfigured: Boolean(env.N8N_BOOTSTRAP_TOKEN_SHA256?.trim()),
    supabase: {
      url,
      publishableKey: publishableKeyFormat === 'secret' ? null : rawPubKey,
      publishableKeyFormat,
      secretKey: secretKeyFormat === 'publishable' ? null : rawSecretKey,
      secretKeyFormat,
      jwksUrl,
      jwksUrlExplicit,
      databaseUrl,
      adminAllowlistEmails,
      keyMode,
      warnings,
      errors,
    },
  };
}
