import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GEMINI_MODEL_CATALOG, runAntiSlopCheck, resolveGreeting } from '../../shared/domain';
import { requireAdminAuth } from './auth/supabase';
import { loadBackendEnv } from './config/env';
import { createAdminRoutes } from './routes/adminRoutes';
import { createN8nRoutes } from './routes/n8nRoutes';
import { createPublicRoutes } from './routes/publicRoutes';

const envConfig = loadBackendEnv();
const app = express();
const BOOT_TIME = new Date().toISOString();

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '512kb' }));

// Strict CORS allowlist (never wildcard * on authenticated routes)
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  if (origin && envConfig.corsAllowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Idempotency-Key');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Structured API request logging (redacts opaque public tokens; never logs Authorization headers or bodies)
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method === 'OPTIONS' || req.path === '/api/health' || !req.path.startsWith('/api/')) {
    next();
    return;
  }
  const startedAt = Date.now();
  res.on('finish', () => {
    const safePath = req.originalUrl
      .split('?')[0]
      .replace(/\/(feedback|unsubscribe)\/[^/]+/i, '/$1/[token]');
    const actor = req.adminUser?.email ?? 'anonymous';
    const durationMs = Date.now() - startedAt;
    console.log(
      `[http] ${req.method} ${safePath} -> ${res.statusCode} (${durationMs}ms, actor=${actor})`
    );
  });
  next();
});

// Lightweight sliding-window rate limiter with bounded memory pruning
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets.entries()) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
    }
    const key = `${req.ip || 'unknown'}:${req.baseUrl}${req.path}`;
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    if (bucket.count >= maxRequests) {
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before retrying.',
        retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000),
      });
      return;
    }
    bucket.count += 1;
    next();
  };
}

// Cold-start aware health probe for Render Free & Cloudflare Pages frontend (zero secret values exposed)
app.get('/api/health', rateLimit(60, 60_000), (_req: Request, res: Response) => {
  const sb = envConfig.supabase;
  const supabaseReady = Boolean(sb.url && sb.secretKey && sb.errors.length === 0);
  res.json({
    ok: sb.errors.length === 0,
    service: 'pwa-feedback-hub-backend',
    status: supabaseReady ? 'live-operational' : 'setup-required',
    phase: supabaseReady ? 'production-live' : 'configuration-pending',
    startedAt: BOOT_TIME,
    uptimeSec: Math.floor(process.uptime()),
    productionSendingEnabled: envConfig.productionSendingEnabled,
    testModeDefault: envConfig.testModeDefault,
    integrations: {
      supabaseConfigured: supabaseReady,
      supabaseKeyMode: sb.keyMode,
      supabasePublishableKeyFormat: sb.publishableKeyFormat,
      supabaseSecretKeyFormat: sb.secretKeyFormat,
      supabaseJwksReady: Boolean(sb.jwksUrl),
      supabaseDatabaseUrlConfigured: Boolean(sb.databaseUrl),
      supabaseConfigWarnings: sb.warnings,
      supabaseConfigErrors: sb.errors,
      geminiConfigured: envConfig.geminiConfigured,
      sanitizedSheetConfigured: envConfig.sanitizedSheetConfigured,
      n8nBridgeConfigured: envConfig.n8nBridgeConfigured,
      corsAllowedOrigins: envConfig.corsAllowedOrigins,
    },
    freeTierModels: GEMINI_MODEL_CATALOG.filter((m) => m.tier === 'free_eligible').map((m) => m.id),
  });
});

// Asymmetric JWKS-protected admin identity verification probe
app.get('/api/auth/whoami', rateLimit(30, 60_000), requireAdminAuth(envConfig), (req: Request, res: Response) => {
  res.json({
    authenticated: true,
    user: req.adminUser,
  });
});

// Pure deterministic helper preview endpoint (zero external secrets or side effects)
app.post('/api/preview/validate-draft', rateLimit(30, 60_000), (req: Request, res: Response) => {
  const { ownerName, researchedBusinessName, websiteTitle, websiteUrl, intro } = req.body ?? {};
  const greeting = resolveGreeting(
    typeof ownerName === 'string' ? ownerName : null,
    typeof researchedBusinessName === 'string' ? researchedBusinessName : null,
    typeof websiteTitle === 'string' ? websiteTitle : null,
    typeof websiteUrl === 'string' ? websiteUrl : null
  );
  const antiSlop = runAntiSlopCheck(typeof intro === 'string' ? intro : '', [], [], 30, 60, false);
  res.json({ greeting, antiSlop });
});

// Phase 5: Public customer-facing native Feedback Form & scanner-safe Unsubscribe endpoints (independent of local n8n)
app.use('/api/public', rateLimit(40, 60_000), createPublicRoutes(envConfig));

// Phase 6 & 8: Scoped n8n Community Edition automation bridge routes (SHA-256 token verified)
app.use('/api/v1/n8n', rateLimit(60, 60_000), createN8nRoutes(envConfig));

// Phases 2–4 & 7: JWKS-authenticated & RBAC-gated admin API routes
app.use('/api/v1', rateLimit(60, 60_000), createAdminRoutes(envConfig));

// Global JSON error handler so malformed JSON or unexpected throws never return unheaded HTML 500s
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : 500;
  const message = err instanceof Error ? err.message : 'Unexpected backend server error.';
  res.status(status >= 400 && status < 600 ? status : 500).json({ error: message });
});

const isDirectBackendEntry =
  Boolean(process.argv[1]) &&
  (process.argv[1].endsWith('/backend/src/server.ts') ||
    process.argv[1].endsWith('\\backend\\src\\server.ts'));

if (isDirectBackendEntry) {
  app.listen(envConfig.port, '0.0.0.0', () => {
    console.log(
      `[pwa-feedback-hub-backend] listening on http://0.0.0.0:${envConfig.port} (supabaseKeyMode=${envConfig.supabase.keyMode}, productionSending=${envConfig.productionSendingEnabled})`
    );
  });
}

export default app;
