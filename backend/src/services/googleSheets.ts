import crypto from 'node:crypto';
import { importPKCS8, SignJWT } from 'jose';
import {
  ALLOWLISTED_SHEET_HEADERS,
  EXCLUDED_SENSITIVE_HEADERS,
  isOpaqueIdentifier,
  normalizeEmail,
} from '../../../shared/domain';
import type { InstallationStatus } from '../../../shared/types';

type AllowlistedHeader = (typeof ALLOWLISTED_SHEET_HEADERS)[number];

/**
 * Case-insensitive header aliases so BOTH raw Wix exports (`SiteURL`, `siteOwnerEmail`,
 * `appInstallsCount`) AND cleaned human-readable sheets (`Site URL`, `Owner Email`,
 * `Plan Name`, `PWA Live`, `App Installs`, `App Opens`, `Expires On`) import seamlessly.
 */
const HEADER_ALIAS_MAP: Record<string, AllowlistedHeader> = {
  id: 'ID',
  'customer id': 'ID',
  'source id': 'ID',
  'site id': 'ID',
  siteurl: 'SiteURL',
  'site url': 'SiteURL',
  'website url': 'SiteURL',
  website: 'SiteURL',
  url: 'SiteURL',
  siteowneremail: 'siteOwnerEmail',
  'owner email': 'siteOwnerEmail',
  'contact email': 'siteOwnerEmail',
  email: 'siteOwnerEmail',
  owner: 'Owner',
  'owner name': 'Owner',
  'customer name': 'Owner',
  title: 'title',
  'site title': 'title',
  'website title': 'title',
  'business name': 'title',
  planname: 'planName',
  'plan name': 'planName',
  'subscription plan': 'planName',
  plan: 'plan',
  'plan code': 'plan',
  'billing cycle': 'plan',
  'pwa live': 'PWA LIVE',
  pwalive: 'PWA LIVE',
  'app installed': 'App Installed',
  appinstalled: 'App Installed',
  'app removed': 'App Removed',
  appremoved: 'App Removed',
  appinstallscount: 'appInstallsCount',
  'app installs': 'appInstallsCount',
  'app installs count': 'appInstallsCount',
  installs: 'appInstallsCount',
  appopenscount: 'Appopenscount',
  'app opens': 'Appopenscount',
  'app opens count': 'Appopenscount',
  opens: 'Appopenscount',
  'created date': 'Created Date',
  createddate: 'Created Date',
  expireson: 'expiresOn',
  'expires on': 'expiresOn',
  'expiry date': 'expiresOn',
};

export interface SanitizedSheetRow {
  sourceCustomerId: string;
  websiteUrl: string | null;
  email: string | null;
  normalizedEmail: string | null;
  invalidEmailReason: string | null;
  ownerName: string | null;
  websiteTitle: string | null;
  subscriptionPlan: string | null;
  planCode: string | null;
  pwaLiveRaw: string | null;
  appInstalledRaw: string | null;
  appRemovedRaw: string | null;
  installationStatus: InstallationStatus;
  removalStatus: 'ACTIVE' | 'REMOVED' | 'UNKNOWN';
  installsCount: number | null;
  opensCount: number | null;
  createdDateRaw: string | null;
  expiresOnRaw: string | null;
}

export interface SheetSyncResult {
  fetchedRows: number;
  sanitizedRows: SanitizedSheetRow[];
  ignoredSensitiveColumns: string[];
  ignoredUnknownColumns: string[];
  duplicateEmailGroups: Record<string, string[]>;
}

interface GoogleServiceAccountJson {
  client_email: string;
  private_key: string;
  token_uri?: string;
}

function parseTruthyFlag(raw: string | null | undefined): boolean | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (!v) return null;
  if (['true', 'yes', '1', 'live', 'active', 'installed', 'y'].includes(v)) return true;
  if (['false', 'no', '0', 'removed', 'inactive', 'n'].includes(v)) return false;
  return null;
}

function hasEventTimestampValue(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) && parsed.length > 0;
    } catch {
      return /"\$date"|\d{4}-\d{2}-\d{2}/.test(trimmed);
    }
  }
  return /"\$date"|\d{4}-\d{2}-\d{2}T/.test(trimmed);
}

/**
 * Converts unformatted Google Sheets / Excel serial dates (e.g., 45589 -> 2024-10-24)
 * into clean YYYY-MM-DD strings while passing already-formatted ISO dates through untouched.
 */
function normalizeSheetDate(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d{5}(\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (Number.isFinite(serial) && serial >= 30000 && serial <= 80000) {
      const epochMs = Date.UTC(1899, 11, 30) + Math.round(serial * 86400_000);
      return new Date(epochMs).toISOString().slice(0, 10);
    }
  }
  return trimmed;
}

function deriveInstallationStatus(
  pwaLiveRaw: string | null,
  appInstalledRaw: string | null,
  appRemovedRaw: string | null
): { installationStatus: InstallationStatus; removalStatus: 'ACTIVE' | 'REMOVED' | 'UNKNOWN' } {
  const removedBool = parseTruthyFlag(appRemovedRaw);
  const removedEvent = hasEventTimestampValue(appRemovedRaw);
  const live = parseTruthyFlag(pwaLiveRaw);
  const installedBool = parseTruthyFlag(appInstalledRaw);
  const installedEvent = hasEventTimestampValue(appInstalledRaw);

  if (removedBool === true || (appRemovedRaw && /removed|uninstalled/i.test(appRemovedRaw))) {
    return { installationStatus: 'REMOVED', removalStatus: 'REMOVED' };
  }
  if (removedEvent && live !== true && installedBool !== true) {
    return { installationStatus: 'REMOVED', removalStatus: 'REMOVED' };
  }
  if (live === true) {
    return { installationStatus: 'LIVE', removalStatus: 'ACTIVE' };
  }
  if (installedBool === true || installedEvent) {
    return { installationStatus: 'INSTALLED', removalStatus: 'ACTIVE' };
  }
  return { installationStatus: 'UNKNOWN', removalStatus: 'UNKNOWN' };
}

function parseOptionalInt(raw: string | undefined): number | null {
  if (!raw || !raw.trim()) return null;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/**
 * Parses a raw 2D grid from Google Sheets while strictly allowlisting only the 14 safe columns
 * (supporting both raw Wix headers and cleaned human-readable headers) and dropping any sensitive
 * Wix token or billing columns before they reach storage or logs.
 */
export function sanitizeSheetValues(values: string[][]): SheetSyncResult {
  if (!values || values.length < 2) {
    return {
      fetchedRows: 0,
      sanitizedRows: [],
      ignoredSensitiveColumns: [],
      ignoredUnknownColumns: [],
      duplicateEmailGroups: {},
    };
  }

  const rawHeaders = values[0].map((h) => (h ?? '').trim());
  const allowSet = new Set<string>(ALLOWLISTED_SHEET_HEADERS);
  const sensitiveSet = new Set<string>(EXCLUDED_SENSITIVE_HEADERS.map((h) => h.toLowerCase()));

  const headerIndex = new Map<AllowlistedHeader, number>();
  let daysUntilExpiryIdx: number | undefined;
  const ignoredSensitiveColumns: string[] = [];
  const ignoredUnknownColumns: string[] = [];

  rawHeaders.forEach((h, idx) => {
    if (!h) return;
    const lower = h.toLowerCase().replace(/\s+/g, ' ');
    if (sensitiveSet.has(lower) || /token|secret|password|key|cookie|auth/i.test(h)) {
      ignoredSensitiveColumns.push(h);
      return;
    }
    if (lower === 'days until expiry' || lower === 'days_until_expiry' || lower === 'days to expiry') {
      daysUntilExpiryIdx = idx;
      return;
    }
    if (allowSet.has(h)) {
      headerIndex.set(h as AllowlistedHeader, idx);
      return;
    }
    const alias = HEADER_ALIAS_MAP[lower];
    if (alias && !headerIndex.has(alias)) {
      headerIndex.set(alias, idx);
    } else {
      ignoredUnknownColumns.push(h);
    }
  });

  const readCell = (row: string[], col: AllowlistedHeader): string | null => {
    const idx = headerIndex.get(col);
    if (idx === undefined) return null;
    const val = (row[idx] ?? '').trim();
    return val.length > 0 ? val : null;
  };

  const sanitizedRows: SanitizedSheetRow[] = [];
  const emailToCustomerIds = new Map<string, string[]>();

  for (let r = 1; r < values.length; r++) {
    const row = values[r] ?? [];
    const rawSiteUrl = readCell(row, 'SiteURL');
    const rawEmail = readCell(row, 'siteOwnerEmail');
    const explicitId = readCell(row, 'ID');
    // Skip completely blank trailing rows
    if (!explicitId && !rawSiteUrl && !rawEmail) continue;

    const normalizedEmail = normalizeEmail(rawEmail);
    const stableFallbackKey = `${(rawSiteUrl || '').toLowerCase()}|${normalizedEmail || ''}`;
    const sourceCustomerId =
      explicitId ||
      (stableFallbackKey !== '|'
        ? `site_${crypto.createHash('sha256').update(stableFallbackKey, 'utf8').digest('hex').slice(0, 12)}`
        : `row_${r + 1}`);

    const invalidEmailReason = rawEmail && !normalizedEmail ? 'Malformed email format' : !rawEmail ? 'Missing email' : null;
    const pwaLiveRaw = readCell(row, 'PWA LIVE');
    const appInstalledRaw = readCell(row, 'App Installed');
    const appRemovedRaw = readCell(row, 'App Removed');
    const status = deriveInstallationStatus(pwaLiveRaw, appInstalledRaw, appRemovedRaw);

    if (normalizedEmail) {
      const list = emailToCustomerIds.get(normalizedEmail) ?? [];
      list.push(sourceCustomerId);
      emailToCustomerIds.set(normalizedEmail, list);
    }

    const rawOwner = readCell(row, 'Owner');
    const rawTitle = readCell(row, 'title');
    let expiresOnRaw = normalizeSheetDate(readCell(row, 'expiresOn'));

    // If the sheet has a negative `Days Until Expiry` (e.g. -758) and `Expires On` is missing,
    // compute the corresponding past ISO date so eligibility checks automatically exclude it.
    if (daysUntilExpiryIdx !== undefined) {
      const rawDays = (row[daysUntilExpiryIdx] ?? '').trim();
      const parsedDays = rawDays && /^-?\d+(\.\d+)?$/.test(rawDays) ? Number(rawDays) : null;
      if (parsedDays !== null && parsedDays < 0 && !expiresOnRaw) {
        const pastMs = Date.now() + Math.round(parsedDays) * 86400_000;
        expiresOnRaw = new Date(pastMs).toISOString().slice(0, 10);
      }
    }

    sanitizedRows.push({
      sourceCustomerId,
      websiteUrl: rawSiteUrl,
      email: rawEmail,
      normalizedEmail,
      invalidEmailReason,
      ownerName: isOpaqueIdentifier(rawOwner) ? null : rawOwner,
      websiteTitle: isOpaqueIdentifier(rawTitle) ? null : rawTitle,
      subscriptionPlan: readCell(row, 'planName'),
      planCode: readCell(row, 'plan'),
      pwaLiveRaw,
      appInstalledRaw,
      appRemovedRaw,
      installationStatus: status.installationStatus,
      removalStatus: status.removalStatus,
      installsCount: parseOptionalInt(readCell(row, 'appInstallsCount') ?? undefined),
      opensCount: parseOptionalInt(readCell(row, 'Appopenscount') ?? undefined),
      createdDateRaw: normalizeSheetDate(readCell(row, 'Created Date')),
      expiresOnRaw,
    });
  }

  const duplicateEmailGroups: Record<string, string[]> = {};
  for (const [email, ids] of emailToCustomerIds.entries()) {
    if (ids.length > 1) {
      duplicateEmailGroups[email] = ids;
    }
  }

  return {
    fetchedRows: values.length - 1,
    sanitizedRows,
    ignoredSensitiveColumns,
    ignoredUnknownColumns,
    duplicateEmailGroups,
  };
}

/**
 * Mints a short-lived read-only Google OAuth2 access token using `jose` RS256 JWT assertion
 * (avoids installing the heavy `googleapis` package).
 */
async function mintGoogleReadOnlyAccessToken(serviceAccountB64: string): Promise<string> {
  const decoded = Buffer.from(serviceAccountB64, 'base64').toString('utf8');
  const sa = JSON.parse(decoded) as GoogleServiceAccountJson;
  if (!sa.client_email || !sa.private_key) {
    throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON_B64 is missing client_email or private_key.');
  }

  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const privateKey = await importPKCS8(sa.private_key, 'RS256');
  const assertion = await new SignJWT({
    scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email)
    .setSubject(sa.client_email)
    .setAudience(tokenUri)
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(privateKey);

  const tokenRes = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`Google OAuth2 token exchange failed with status ${tokenRes.status}.`);
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('Google OAuth2 response did not include an access_token.');
  }
  return tokenJson.access_token;
}

/**
 * Fetches the sanitized Google Sheet copy strictly via read-only Google Sheets v4 API.
 */
export async function fetchSanitizedGoogleSheet(params: {
  sheetId: string;
  range?: string;
  serviceAccountB64: string;
}): Promise<SheetSyncResult> {
  const accessToken = await mintGoogleReadOnlyAccessToken(params.serviceAccountB64);
  const safeRange = encodeURIComponent(params.range || 'A1:AZ5000');
  const safeSheetId = encodeURIComponent(params.sheetId);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${safeSheetId}/values/${safeRange}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`Google Sheets API fetch failed (${res.status}). Verify sheet sharing and range.`);
  }
  const data = (await res.json()) as { values?: string[][] };
  return sanitizeSheetValues(data.values ?? []);
}
