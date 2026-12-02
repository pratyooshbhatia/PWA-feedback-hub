import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GEMINI_MODEL_CATALOG, runAntiSlopCheck, resolveGreeting } from '../../shared/domain';
import { requireAdminAuth } from './auth/supabase';
import { loadBackendEnv } from './config/env';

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
  }
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

// Lightweight in-memory sliding-window rate limiter (upgraded to Supabase-backed in Phase 2/5)
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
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
  res.json({
    ok: sb.errors.length === 0,
    service: 'pwa-feedback-hub-backend',
    phase: 'phase-1-demo-ready',
    startedAt: BOOT_TIME,
    uptimeSec: Math.floor(process.uptime()),
    productionSendingEnabled: envConfig.productionSendingEnabled,
    testModeDefault: envConfig.testModeDefault,
    integrations: {
      supabaseConfigured: Boolean(sb.url && sb.secretKey && sb.errors.length === 0),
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
    },
    freeTierModels: GEMINI_MODEL_CATALOG.filter((m) => m.tier === 'free_eligible').map((m) => m.id),
  });
});

// Asymmetric JWKS-protected admin identity verification probe (Phase 2+ ready)
app.get('/api/auth/whoami', rateLimit(30, 60_000), requireAdminAuth(envConfig), (req: Request, res: Response) => {
  res.json({
    authenticated: true,
    user: req.adminUser,
  });
});

// Pure deterministic helper preview endpoints (zero external secrets or side effects)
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

// Fail-closed guard for unimplemented Phase 2+ live routes
app.all('/api/v1/*', (_req: Request, res: Response) => {
  res.status(501).json({
    error: 'Live Phase 2+ Supabase & outreach endpoints are disabled during Phase 1 Interactive Demo.',
    productionSendingEnabled: false,
  });
});

if (process.argv[1] && process.argv[1].endsWith('server.ts')) {
  app.listen(envConfig.port, '0.0.0.0', () => {
    console.log(
      `[pwa-feedback-hub-backend] listening on http://0.0.0.0:${envConfig.port} (supabaseKeyMode=${envConfig.supabase.keyMode}, productionSending=false)`
    );
  });
}

export default app;
