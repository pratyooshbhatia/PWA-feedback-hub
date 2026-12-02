import assert from 'node:assert/strict';
import {
  buildSafeCsv,
  isSubscriptionExpired,
  resolveGreeting,
  runAntiSlopCheck,
} from '../../../shared/domain';
import { classifySupabaseApiKey, loadBackendEnv } from '../config/env';
import { resolveAllowedGeminiModel } from '../services/geminiResearch';
import { sanitizeSheetValues } from '../services/googleSheets';
import {
  computeServerDraftHash,
  isSuppressedForCampaignType,
  prepareSafeRestorePlan,
  serializeAndVerifyBackupPayload,
  verifyTokenHashMatch,
} from '../services/outreachEngine';
import { redactAuditText, sha256HexServer } from '../services/supabaseStore';
import {
  isBlockedIpAddress,
  validatePublicWebsiteUrlSyntax,
} from '../services/websiteFetcher';

// 1. Phase 2 — Supabase New Publishable/Secret Keys, JWKS & Legacy Compatibility
assert.equal(classifySupabaseApiKey('sb_publishable_live_opaque_123'), 'publishable');
assert.equal(classifySupabaseApiKey('sb_secret_live_opaque_456'), 'secret');
const envOk = loadBackendEnv({
  VITE_SUPABASE_URL: 'https://proj.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_abc',
  SUPABASE_SECRET_KEY: 'sb_secret_xyz',
  SUPABASE_DATABASE_URL: 'postgresql://postgres:pw@db.proj.supabase.co:5432/postgres',
});
assert.equal(envOk.supabase.keyMode, 'publishable_secret');
assert.equal(envOk.supabase.jwksUrl, 'https://proj.supabase.co/auth/v1/.well-known/jwks.json');
assert.equal(envOk.supabase.errors.length, 0);

const envBlocked = loadBackendEnv({
  VITE_SUPABASE_URL: 'https://proj.supabase.co',
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_wrong_place',
  VITE_SUPABASE_SECRET_KEY: 'sb_secret_leaked',
});
assert.ok(envBlocked.supabase.errors.length >= 2);
assert.equal(envBlocked.supabase.publishableKey, null);

// 2. Phase 2 — Sanitized 14-Column Google Sheet Allowlist (Zero Sensitive Columns)
const sheetParsed = sanitizeSheetValues([
  ['ID', 'SiteURL', 'siteOwnerEmail', 'Owner', 'title', 'PWA LIVE', 'refresh_token', 'access_token', 'appInstance'],
  ['c1', 'https://urbanfitness.example', 'hello@urbanfitness.example', 'admin', 'Urban Fitness', 'TRUE', 'SECRET_RT', 'SECRET_AT', 'SECRET_INST'],
  ['c2', 'https://urbanfitness-north.example', 'hello@urbanfitness.example', 'John', 'Urban North', 'TRUE', 'SECRET_RT2', 'SECRET_AT2', 'SECRET_INST2'],
]);
assert.equal(sheetParsed.sanitizedRows.length, 2);
assert.deepEqual(sheetParsed.ignoredSensitiveColumns.sort(), ['access_token', 'appInstance', 'refresh_token']);
assert.equal(Object.keys(sheetParsed.duplicateEmailGroups).length, 1);
assert.equal(sheetParsed.sanitizedRows[0].installationStatus, 'LIVE');

// 2b. Real Wix export format: UUID Owner/title stripped, JSON $date array in App Removed parsed as REMOVED
const wixParsed = sanitizeSheetValues([
  ['ID', 'SiteURL', 'siteOwnerEmail', 'Owner', 'title', 'PWA LIVE', 'App Installed', 'App Removed', 'Created Date', 'appInstance', 'refresh_token', 'access_token'],
  [
    '003af4e7-8d9d-47c3-8fc7-6390713e8e8b',
    'https://www.planet-airpark.gr/',
    'owner@example.org',
    'bc303118-17d8-4ec7-8bc9-5840e8e79456',
    'ddc8a67d-a91b-42d3-aa73-f8524769231c',
    'FALSE',
    'FALSE',
    '[{"$date":"2025-03-06T10:53:18.034Z"}]',
    '2025-03-06T10:51:55Z',
    '{"instance":{"instanceId":"x"}}',
    'REDACTED_RT',
    'REDACTED_AT',
  ],
]);
assert.equal(wixParsed.sanitizedRows[0].installationStatus, 'REMOVED');
assert.equal(wixParsed.sanitizedRows[0].removalStatus, 'REMOVED');
assert.equal(wixParsed.sanitizedRows[0].ownerName, null);
assert.equal(wixParsed.sanitizedRows[0].websiteTitle, null);
assert.equal(
  resolveGreeting(
    'bc303118-17d8-4ec7-8bc9-5840e8e79456',
    null,
    'ddc8a67d-a91b-42d3-aa73-f8524769231c',
    'https://www.planet-airpark.gr/'
  ).greeting,
  'Hi Planet Airpark Team,'
);

// 2c. Cleaned human-readable Google Sheet headers + serial date conversion + stable ID without ID column
const cleanedSheetParsed = sanitizeSheetValues([
  ['Site URL', 'Owner Email', 'Plan Name', 'Billing Cycle', 'Coupon', 'Purchase Date', 'Expires On', 'Auto Renewal', 'PWA Live', 'App Installed', 'App Removed', 'Box Status', 'App Installs', 'App Opens', 'Created Date', 'Updated Date', 'Days Until Expiry'],
  ['https://okylla.wixsite.com/enfermeiro', 'contato@okylla.com.br', 'starter', 'MONTHLY', '', '45589', '45600', '', 'TRUE', 'TRUE', '', '', '0', '0', '45589', '45590', '-758'],
]);
assert.equal(cleanedSheetParsed.sanitizedRows.length, 1);
assert.equal(cleanedSheetParsed.sanitizedRows[0].websiteUrl, 'https://okylla.wixsite.com/enfermeiro');
assert.equal(cleanedSheetParsed.sanitizedRows[0].normalizedEmail, 'contato@okylla.com.br');
assert.equal(cleanedSheetParsed.sanitizedRows[0].subscriptionPlan, 'starter');
assert.equal(cleanedSheetParsed.sanitizedRows[0].installationStatus, 'LIVE');
assert.equal(cleanedSheetParsed.sanitizedRows[0].installsCount, 0);
assert.equal(cleanedSheetParsed.sanitizedRows[0].opensCount, 0);
assert.equal(cleanedSheetParsed.sanitizedRows[0].createdDateRaw, '2024-10-24');
assert.equal(cleanedSheetParsed.sanitizedRows[0].expiresOnRaw, '2024-11-04');
assert.ok(cleanedSheetParsed.sanitizedRows[0].sourceCustomerId.startsWith('site_'));
assert.equal(isSubscriptionExpired(cleanedSheetParsed.sanitizedRows[0].expiresOnRaw), true);
assert.equal(isSubscriptionExpired('2099-12-31'), false);

// Negative Days Until Expiry with blank Expires On still derives a past expiry date and is flagged expired
const negDaysParsed = sanitizeSheetValues([
  ['Site URL', 'Owner Email', 'PWA Live', 'App Installed', 'Days Until Expiry'],
  ['https://expired-site.example', 'owner@expired-site.example', 'TRUE', 'TRUE', '-758'],
]);
assert.equal(isSubscriptionExpired(negDaysParsed.sanitizedRows[0].expiresOnRaw), true);

// 3. Phase 3 — SSRF URL & Private IP Guards + Free-Tier Gemini Allowlist
for (const blockedIp of [
  '127.0.0.1',
  '10.0.0.5',
  '172.16.10.4',
  '192.168.1.10',
  '169.254.169.254',
  '100.64.0.1',
  '::1',
  '::ffff:127.0.0.1',
  'fe80::1',
]) {
  assert.equal(isBlockedIpAddress(blockedIp), true, `Expected ${blockedIp} to be blocked`);
}
assert.equal(isBlockedIpAddress('93.184.216.34'), false);

for (const badUrl of [
  'http://localhost:3000/admin',
  'http://127.0.0.1/secret',
  'http://169.254.169.254/latest/meta-data/',
  'file:///etc/passwd',
  'javascript:alert(1)',
  'https://user:pass@example.com',
]) {
  assert.throws(() => validatePublicWebsiteUrlSyntax(badUrl), `Expected ${badUrl} to throw`);
}
assert.equal(validatePublicWebsiteUrlSyntax('https://example.com').hostname, 'example.com');

assert.equal(resolveAllowedGeminiModel('gemini-4-hydrogen', true), 'gemini-4-hydrogen');
assert.equal(resolveAllowedGeminiModel('gemini-3.1-flash-lite', true), 'gemini-3.1-flash-lite');
assert.throws(() => resolveAllowedGeminiModel('gemini-4-neon', true), /paid API key/i);

// 4. Phase 4 — Immutable SHA-256 Approval Hash, Suppression Scope & Dual-Key n8n Tokens
const baseDraft = {
  toEmail: 'owner@site.example',
  subject: 'Quick question about Convert to App (PWA)',
  greeting: 'Hi John,',
  personalizedIntro:
    'We noticed your bakery lists seasonal sourdough pre-orders and weekend pickup hours on your Wix storefront, and we are checking in on how Convert to App (PWA) has worked for your regular mobile visitors.',
  renderedBody: 'Full body text',
  templateVersionId: 'tpl_v1',
};
const hash1 = computeServerDraftHash(baseDraft);
const hash2 = computeServerDraftHash({ ...baseDraft, subject: 'Edited subject after approval' });
assert.notEqual(hash1, hash2);

assert.equal(isSuppressedForCampaignType('all', 'FEEDBACK_OUTREACH'), true);
assert.equal(isSuppressedForCampaignType('feedback', 'FEEDBACK_OUTREACH'), true);
assert.equal(isSuppressedForCampaignType('newsletter', 'FEEDBACK_OUTREACH'), false);
assert.equal(isSuppressedForCampaignType('newsletter', 'PRODUCT_UPDATE_NEWSLETTER'), true);

const activeRaw = 'n8n_active_token_123456';
const graceRaw = 'n8n_grace_token_654321';
const revokedRaw = 'n8n_revoked_token_999999';
const tokenStore = [
  {
    id: 'tok_1',
    scope: 'n8n_send_worker' as const,
    tokenHashSha256: sha256HexServer(activeRaw),
    status: 'active' as const,
    graceExpiresAt: null,
  },
  {
    id: 'tok_2',
    scope: 'n8n_send_worker' as const,
    tokenHashSha256: sha256HexServer(graceRaw),
    status: 'grace_period' as const,
    graceExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
  },
  {
    id: 'tok_3',
    scope: 'n8n_send_worker' as const,
    tokenHashSha256: sha256HexServer(revokedRaw),
    status: 'revoked' as const,
    graceExpiresAt: null,
  },
];
assert.equal(verifyTokenHashMatch(activeRaw, tokenStore, 'n8n_send_worker')?.mode, 'db_active');
assert.equal(verifyTokenHashMatch(graceRaw, tokenStore, 'n8n_send_worker')?.mode, 'db_grace_period');
assert.equal(verifyTokenHashMatch(revokedRaw, tokenStore, 'n8n_send_worker'), null);
assert.equal(verifyTokenHashMatch(activeRaw, tokenStore, 'n8n_backup'), null);

// 5. Phase 5 — Deterministic Greeting, Anti-Slop & CSV Formula Neutralization
assert.equal(resolveGreeting('admin', 'Urban Fitness', null, null).greeting, 'Hi Urban Fitness Team,');
assert.equal(resolveGreeting(null, null, null, null).greeting, 'Hi there,');
const slopFail = runAntiSlopCheck(
  'Your stunning website is a game-changer! Our push notifications will boost your sales fast.',
  [],
  [],
  10,
  60,
  false
);
assert.equal(slopFail.passed, false);
const safeCsv = buildSafeCsv(['Note'], [['=CMD|\' /C calc\'!A0'], ['+SUM(A1:A2)']]);
assert.ok(safeCsv.includes(`"'=CMD`));
assert.ok(safeCsv.includes(`"'+SUM`));

// 6. Phase 7 — Backup Secret Exclusion & Safe Restore Verification
const exported = serializeAndVerifyBackupPayload({
  schemaVersion: '1.0.0',
  exportedAt: new Date().toISOString(),
  trigger: 'manual',
  secretsExcluded: true,
  tables: {
    campaigns: [{ id: 'camp_1', status: 'ACTIVE', test_mode: false }],
    suppressions: [{ normalized_email: 'old@example.com', scope: 'all' }],
    service_tokens: [{ id: 'tok_secret_should_be_stripped' }],
  },
});
assert.equal(exported.json.includes('tok_secret_should_be_stripped'), false);

const tamperedRestore = prepareSafeRestorePlan({
  backupJson: exported.json + ' ',
  expectedChecksumSha256: exported.checksumSha256,
  currentActiveSuppressions: [],
});
assert.equal(tamperedRestore.valid, false);

const safeRestore = prepareSafeRestorePlan({
  backupJson: exported.json,
  expectedChecksumSha256: exported.checksumSha256,
  currentActiveSuppressions: [
    { normalized_email: 'old@example.com', scope: 'all' },
    { normalized_email: 'newer-optout@example.com', scope: 'all' },
  ],
});
assert.equal(safeRestore.valid, true);
assert.equal(safeRestore.restoredCampaignsPaused, 1);
assert.equal(safeRestore.preservedNewerSuppressions, 1);
assert.equal(safeRestore.sanitizedCampaigns[0].status, 'PAUSED');

// 7. Audit Redaction — Secrets & Opaque Tokens Never Persist in Audit Logs
const redactedAudit = redactAuditText(
  'Auth Bearer secret_jwt_token_12345 with sb_secret_super_private and AIzaSyA1234567890123456789012345 plus n8n_abcdef1234567890'
);
assert.equal(redactedAudit.includes('secret_jwt_token_12345'), false);
assert.equal(redactedAudit.includes('sb_secret_super_private'), false);
assert.equal(redactedAudit.includes('AIzaSyA1234567890123456789012345'), false);
assert.equal(redactedAudit.includes('n8n_abcdef1234567890'), false);
assert.ok(redactedAudit.includes('[REDACTED]'));

console.log('ALL_PHASE_2_TO_8_QA_AND_SECURITY_ASSERTIONS_PASSED');
