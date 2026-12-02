import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';
import type { NextFunction, Request, Response } from 'express';
import { loadBackendEnv, type BackendEnvConfig } from '../config/env';

const ASYMMETRIC_ALGS = new Set(['ES256', 'ES384', 'ES512', 'RS256', 'RS384', 'RS512', 'EdDSA']);

export interface VerifiedAdminUser {
  sub: string;
  email: string;
  role: string;
  verificationMethod: 'jwks_asymmetric' | 'supabase_get_user_legacy';
}

declare global {
  namespace Express {
    interface Request {
      adminUser?: VerifiedAdminUser;
    }
  }
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedJwksUrl: string | null = null;
let cachedJwksSet: ReturnType<typeof createRemoteJWKSet> | null = null;

/**
 * Creates a strictly server-side Supabase client using SUPABASE_SECRET_KEY
 * (falling back to legacy SUPABASE_SERVICE_ROLE_KEY only when needed).
 * Never treats the secret API key as a JWT.
 */
export function getSupabaseAdminClient(config: BackendEnvConfig = loadBackendEnv()): SupabaseClient | null {
  const { url, secretKey, errors } = config.supabase;
  if (!url || !secretKey || errors.length > 0) return null;
  if (!cachedAdminClient) {
    cachedAdminClient = createClient(url, secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return cachedAdminClient;
}

function getJwksVerifier(jwksUrl: string) {
  if (!cachedJwksSet || cachedJwksUrl !== jwksUrl) {
    cachedJwksSet = createRemoteJWKSet(new URL(jwksUrl));
    cachedJwksUrl = jwksUrl;
  }
  return cachedJwksSet;
}

/**
 * Verifies Supabase user access tokens (these ARE user session JWTs, distinct from API keys).
 * Uses SUPABASE_JWKS_URL for asymmetric verification (ES256/RS256/EdDSA).
 * Falls back to server-side `auth.getUser()` only when a legacy HS256 session token is presented.
 */
export async function verifySupabaseUserToken(
  token: string,
  config: BackendEnvConfig = loadBackendEnv()
): Promise<VerifiedAdminUser | null> {
  const { url, jwksUrl } = config.supabase;
  if (!token || !url) return null;

  let alg: string | undefined;
  try {
    const header = decodeProtectedHeader(token);
    alg = header.alg;
  } catch {
    return null;
  }

  // Preferred path: Asymmetric JWT verification via SUPABASE_JWKS_URL
  if (alg && ASYMMETRIC_ALGS.has(alg) && jwksUrl) {
    try {
      const JWKS = getJwksVerifier(jwksUrl);
      const { payload }: { payload: JWTPayload } = await jwtVerify(token, JWKS, {
        issuer: `${url}/auth/v1`,
        audience: 'authenticated',
        clockTolerance: 5,
      });
      const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
      const sub = typeof payload.sub === 'string' ? payload.sub : '';
      if (!sub || !email) return null;
      return {
        sub,
        email,
        role: typeof payload.role === 'string' ? payload.role : 'authenticated',
        verificationMethod: 'jwks_asymmetric',
      };
    } catch (err) {
      const code = (err as { code?: string })?.code ?? (err instanceof Error ? err.name : 'JWKS_ERROR');
      console.warn(`[auth] JWKS verification rejected token (${code})`);
      return null;
    }
  }

  // Backward-compatible fallback for legacy HS256 user tokens via server-side Supabase Auth API
  if (alg === 'HS256') {
    try {
      const admin = getSupabaseAdminClient(config);
      if (!admin) return null;
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user?.email) return null;
      return {
        sub: data.user.id,
        email: data.user.email.toLowerCase(),
        role: data.user.role ?? 'authenticated',
        verificationMethod: 'supabase_get_user_legacy',
      };
    } catch (err) {
      console.warn('[auth] Legacy Supabase getUser check failed:', err instanceof Error ? err.message : 'unknown');
      return null;
    }
  }

  return null;
}

/**
 * Server-side Express middleware enforcing JWKS-verified Supabase Auth + workspace authorization.
 * Authorizes users listed in ADMIN_ALLOWLIST_EMAILS OR present as active members in public.workspace_members.
 */
export function requireAdminAuth(config: BackendEnvConfig = loadBackendEnv()) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Missing Authorization Bearer token.' });
        return;
      }
      const token = authHeader.slice('Bearer '.length).trim();
      const verified = await verifySupabaseUserToken(token, config);
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired authentication token.' });
        return;
      }

      const inEnvAllowlist = config.supabase.adminAllowlistEmails.includes(verified.email);
      let inActiveWorkspace = false;

      if (!inEnvAllowlist) {
        const admin = getSupabaseAdminClient(config);
        if (admin) {
          const { data } = await admin
            .from('workspace_members')
            .select('id, active')
            .ilike('email', verified.email)
            .eq('active', true)
            .maybeSingle();
          inActiveWorkspace = Boolean(data?.active);
        }
      }

      if (!inEnvAllowlist && !inActiveWorkspace) {
        res.status(403).json({
          error:
            'Account is not authorized for this workspace. Ask an Owner or Admin to add your email in Settings → Team & RBAC.',
        });
        return;
      }

      req.adminUser = verified;
      next();
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Authentication service temporarily unavailable.',
      });
    }
  };
}
