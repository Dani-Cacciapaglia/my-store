/**
 * Shared helpers: response headers, JSON responses, environment access,
 * Google OAuth client setup and request-path sanitising.
 */

import { google } from 'googleapis';

// ============================================================================
// ORIGINS & HEADERS
// ============================================================================

/** Browser origins allowed to call the API (CORS and contact-form check). */
export const ALLOWED_ORIGINS = new Set([
  'https://lapapessavacanze.com',
  'https://www.lapapessavacanze.com',
  'http://localhost:8787',
  'http://localhost:8788',
]);

const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; script-src 'self'; connect-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
});

/**
 * Security headers plus CORS headers for the request's Origin.
 * Access-Control-Allow-Origin is only set for allow-listed origins.
 */
export function getCorsHeaders(request = null) {
  const headers = {
    ...SECURITY_HEADERS,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin',
  };

  const origin = request?.headers?.get('Origin');
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }

  return headers;
}

/** JSON response with security/CORS headers. */
export function jsonResponse(body, status, request, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
      ...getCorsHeaders(request),
    },
  });
}

/** HTML response with security/CORS headers. */
export function htmlResponse(html, status, request, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      ...extraHeaders,
      ...getCorsHeaders(request),
    },
  });
}

/**
 * Re-issue a cached response with CORS headers for the *current* request.
 * The stale Access-Control-Allow-Origin of whoever populated the cache is
 * dropped first, so it never leaks to a different origin.
 */
export function withFreshCorsHeaders(cachedResponse, request) {
  const headers = new Headers(cachedResponse.headers);
  headers.delete('Access-Control-Allow-Origin');
  for (const [name, value] of Object.entries(getCorsHeaders(request))) headers.set(name, value);
  return new Response(cachedResponse.body, { status: cachedResponse.status, headers });
}

/** Default edge cache, or null outside the Workers runtime (e.g. unit tests). */
export function getEdgeCache() {
  return typeof caches !== 'undefined' ? caches.default : null;
}

/** Client key for per-visitor rate limiting. */
export function getClientId(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown-client';
}

export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

// ============================================================================
// ENVIRONMENT
// ============================================================================

const REQUIRED_GOOGLE_ENV_VARS = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URL'];

function isPlaceholderValue(value) {
  if (!value || typeof value !== 'string') return true;
  return value.includes('your_') || value.includes('REPLACE_WITH');
}

/** Trimmed, non-empty Worker binding value, or null. */
export function getEnvValue(env, key) {
  const value = env?.[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** Returns an error string if Google OAuth vars are missing, otherwise null. */
export function validateGoogleEnv(env) {
  const missing = REQUIRED_GOOGLE_ENV_VARS.filter(key => isPlaceholderValue(getEnvValue(env, key)));
  return missing.length > 0
    ? `Missing or invalid environment variables: ${missing.join(', ')}.`
    : null;
}

/** Constant-time string comparison for secrets. */
export function secretsMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) return false;
  const encoder = new TextEncoder();
  const a = encoder.encode(provided);
  const b = encoder.encode(expected);
  if (a.byteLength !== b.byteLength) return false;
  if (typeof crypto?.subtle?.timingSafeEqual === 'function') {
    return crypto.subtle.timingSafeEqual(a, b);
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ============================================================================
// GOOGLE OAUTH TOKENS
// ============================================================================

function hasValidTokens(tokens) {
  return !isPlaceholderValue(tokens?.access_token) && !isPlaceholderValue(tokens?.refresh_token);
}

/** Load OAuth tokens from the TOKENS KV namespace (or env fallback). */
export async function getStoredTokens(env) {
  if (env.TOKENS) {
    const [accessToken, refreshToken, storedExpiryDate] = await Promise.all([
      env.TOKENS.get('access_token'),
      env.TOKENS.get('refresh_token'),
      env.TOKENS.get('expiry_date'),
    ]);

    if (accessToken && refreshToken) {
      const expiryDate = Number(storedExpiryDate);
      return {
        access_token: accessToken,
        refresh_token: refreshToken,
        ...(Number.isFinite(expiryDate) && expiryDate > 0 ? { expiry_date: expiryDate } : {}),
      };
    }
  }

  return {
    access_token: getEnvValue(env, 'GOOGLE_ACCESS_TOKEN'),
    refresh_token: getEnvValue(env, 'GOOGLE_REFRESH_TOKEN'),
  };
}

/** Store tokens in KV. Keeps the existing refresh token if Google omits it. */
export async function persistRefreshedTokens(env, tokens, storedTokens = {}) {
  if (!env?.TOKENS || !tokens?.access_token) return;
  const refreshToken = tokens.refresh_token || storedTokens.refresh_token;
  if (!refreshToken) return;

  const writes = [
    env.TOKENS.put('access_token', tokens.access_token),
    env.TOKENS.put('tokens_set_at', new Date().toISOString()),
  ];
  if (tokens.expiry_date) writes.push(env.TOKENS.put('expiry_date', String(tokens.expiry_date)));
  if (tokens.refresh_token) writes.push(env.TOKENS.put('refresh_token', tokens.refresh_token));
  await Promise.all(writes);
}

/**
 * Build an authenticated Google Calendar client.
 * Refreshed tokens are written back to KV automatically.
 */
export async function initGoogleCalendar(env) {
  const validationError = validateGoogleEnv(env);
  if (validationError) {
    throw new Error(`Google Calendar initialization failed: ${validationError}`);
  }

  const oauth2Client = new google.auth.OAuth2(
    getEnvValue(env, 'GOOGLE_CLIENT_ID'),
    getEnvValue(env, 'GOOGLE_CLIENT_SECRET'),
    getEnvValue(env, 'GOOGLE_REDIRECT_URL'),
  );

  const storedTokens = await getStoredTokens(env);
  oauth2Client.on('tokens', tokens => {
    persistRefreshedTokens(env, tokens, storedTokens).catch(error => {
      console.error('Could not persist refreshed Google credentials:', errorMessage(error));
    });
  });

  if (hasValidTokens(storedTokens)) {
    oauth2Client.setCredentials(storedTokens);
  } else {
    console.warn('No valid Google OAuth tokens found in KV or environment');
  }

  return {
    oauth2Client,
    calendar: google.calendar({ version: 'v3', auth: oauth2Client }),
  };
}

// ============================================================================
// URL SAFETY
// ============================================================================

/**
 * Normalise a request path, or return null if it looks like traversal,
 * encoded separators, an absolute URL, or contains unexpected characters.
 */
export function sanitizeRequestPath(pathname) {
  if (typeof pathname !== 'string') return null;

  const trimmed = pathname.trim();
  if (!trimmed || trimmed === '/') return '/';

  const containsBadPattern = /(?:^|\/)(?:\.\.)(?:$|\/)|%2e|%2f|%5c/i.test(trimmed);
  if (containsBadPattern || trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return null;
  }

  try {
    if (decodeURIComponent(trimmed).includes('..')) return null;
  } catch {
    return null;
  }

  const normalized = trimmed.replace(/\\/g, '/').replace(/^\/+/, '/');
  return /^[\w./-]+$/.test(normalized) ? normalized : null;
}

const ALLOWED_REDIRECT_HOSTS = new Set([
  'lapapessavacanze.com',
  'www.lapapessavacanze.com',
  'localhost',
  '127.0.0.1',
]);

/** Validate the OAuth redirect URL against the known hosts. */
export function getSafeRedirectUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;

  try {
    const parsed = new URL(value);
    const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    // Production hosts must use HTTPS; plain HTTP is only accepted for local dev.
    if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) return null;
    if (!ALLOWED_REDIRECT_HOSTS.has(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
