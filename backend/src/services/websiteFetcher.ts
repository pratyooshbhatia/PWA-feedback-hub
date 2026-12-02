import dns from 'node:dns/promises';
import net from 'node:net';

export interface SafeWebsiteSnapshot {
  requestedUrl: string;
  finalUrl: string;
  httpStatus: number;
  title: string | null;
  metaDescription: string | null;
  headings: string[];
  cleanExcerpt: string;
  fetchedAt: string;
}

const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 250_000;
const FETCH_TIMEOUT_MS = 8_000;

export function isBlockedIpAddress(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 addresses (e.g. ::ffff:127.0.0.1)
  if (normalized.startsWith('::ffff:')) {
    return isBlockedIpAddress(normalized.slice('::ffff:'.length));
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map((p) => Number.parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // fc00::/7 ULA
    if (normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
      return true; // fe80::/10 link-local
    }
    if (normalized.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

/**
 * Pure URL syntax & hostname check usable in unit tests without network/DNS.
 */
export function validatePublicWebsiteUrlSyntax(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  const hasExplicitScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  let parsed: URL;
  try {
    parsed = new URL(hasExplicitScheme ? trimmed : `https://${trimmed}`);
  } catch {
    throw new Error('Invalid website URL syntax.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// public website URLs are permitted.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in URLs are not permitted.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal'
  ) {
    throw new Error('Local or internal hostnames are blocked.');
  }

  if (net.isIP(host) && isBlockedIpAddress(host)) {
    throw new Error('Private, loopback, or metadata IP addresses are blocked.');
  }

  return parsed;
}

async function assertResolvesToPublicIp(parsed: URL): Promise<void> {
  const host = parsed.hostname;
  if (net.isIP(host)) {
    if (isBlockedIpAddress(host)) {
      throw new Error('Target IP address is in a blocked range.');
    }
    return;
  }

  const records = await dns.lookup(host, { all: true, verbatim: true });
  if (!records.length) {
    throw new Error('Could not resolve website hostname.');
  }
  for (const record of records) {
    if (isBlockedIpAddress(record.address)) {
      throw new Error('Website resolved to a private or non-public network address.');
    }
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&nbsp;', ' ');
}

function extractReadableHtmlContent(html: string): {
  title: string | null;
  metaDescription: string | null;
  headings: string[];
  cleanExcerpt: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() || null : null;

  const metaMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
  const metaDescription = metaMatch ? decodeHtmlEntities(metaMatch[1]).replace(/\s+/g, ' ').trim() || null : null;

  const headings: string[] = [];
  const headingRegex = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let m: RegExpExecArray | null;
  while ((m = headingRegex.exec(html)) !== null && headings.length < 8) {
    const clean = decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (clean.length >= 3 && clean.length <= 140) {
      headings.push(clean);
    }
  }

  const stripped = html
    .replace(/<(script|style|noscript|svg|iframe|head)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const cleanExcerpt = decodeHtmlEntities(stripped).replace(/\s+/g, ' ').trim().slice(0, 3500);

  return { title, metaDescription, headings, cleanExcerpt };
}

/**
 * Fetches a customer's public website safely with private-network blocking,
 * bounded redirect re-validation, size limit, and timeout.
 */
export async function fetchPublicWebsiteSafely(rawUrl: string): Promise<SafeWebsiteSnapshot> {
  let currentUrl = validatePublicWebsiteUrlSyntax(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertResolvesToPublicIp(currentUrl);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'PWAFeedbackHubResearchBot/1.0 (+public-homepage-summary)',
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`Redirect (${response.status}) missing Location header.`);
        }
        if (hop === MAX_REDIRECTS) {
          throw new Error('Exceeded maximum allowed redirects (3).');
        }
        const nextUrl = new URL(location, currentUrl);
        currentUrl = validatePublicWebsiteUrlSyntax(nextUrl.toString());
        continue;
      }

      if (!response.ok) {
        throw new Error(`Website returned HTTP ${response.status}.`);
      }

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        throw new Error(`Unsupported content type: ${contentType || 'unknown'}.`);
      }

      const reader = response.body?.getReader();
      let html = '';
      if (reader) {
        const decoder = new TextDecoder('utf-8', { fatal: false });
        let bytesRead = 0;
        while (bytesRead < MAX_BODY_BYTES) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          bytesRead += value.byteLength;
          html += decoder.decode(value, { stream: true });
        }
        await reader.cancel().catch(() => undefined);
      } else {
        html = (await response.text()).slice(0, MAX_BODY_BYTES);
      }

      const extracted = extractReadableHtmlContent(html);
      return {
        requestedUrl: rawUrl,
        finalUrl: currentUrl.toString(),
        httpStatus: response.status,
        ...extracted,
        fetchedAt: new Date().toISOString(),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Unable to fetch website after redirect checks.');
}
