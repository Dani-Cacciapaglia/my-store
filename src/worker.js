/**
 * Cloudflare Worker entry point.
 * In production only /api/* and /auth/* are routed here (see wrangler.toml);
 * the static site itself is served by Cloudflare Pages.
 */

import { handleGoogleAuth, handleGoogleCallback } from './auth.js';
import { handleAvailability, handleContactSubmission } from './api.js';
import { serveNotFound, serveStaticFile, serveIndexPage } from './static.js';
import { handleRSSFeed, prefetchRSSFeeds } from './rss.js';
import { errorMessage, getClientId, getCorsHeaders, jsonResponse, sanitizeRequestPath } from './utils.js';

const ROUTES = {
  '/auth/google': handleGoogleAuth,
  '/auth/google/callback': handleGoogleCallback,

  '/api/availability': handleAvailability,
  '/api/contact': handleContactSubmission,
  '/api/rss/today': handleRSSFeed,
  '/api/rss/all': handleRSSFeed,
  '/api/rss/major': handleRSSFeed,

  '/auth': (_request, env) => serveStaticFile('auth.html', env),
  '/auth.html': (_request, env) => serveStaticFile('auth.html', env),
};

const STATIC_PATH = /^\/(css|js|images|data)\/|\.(css|js|jpg|jpeg|png|gif|svg|webp|json|html|txt|xml)$/;

/** Returns a 429/503 response if the client is over its limit, otherwise null. */
async function enforceClientRateLimit(request, env, pathname) {
  if (!env.CLIENT_RATE_LIMITER) {
    return jsonResponse({ error: 'Request protection is not configured.' }, 503, request);
  }
  const scope = pathname.startsWith('/auth/') ? 'auth' : 'api';
  const { success } = await env.CLIENT_RATE_LIMITER.limit({ key: `${getClientId(request)}:${scope}` });
  return success
    ? null
    : jsonResponse({ error: 'Too many requests. Please retry in one minute.' }, 429, request, { 'Retry-After': '60' });
}

async function route(request, env, pathname) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: getCorsHeaders(request) });
  }

  const isApi = pathname.startsWith('/api/');
  if (isApi || pathname.startsWith('/auth/')) {
    const limited = await enforceClientRateLimit(request, env, pathname);
    if (limited) return limited;
  }

  const handler = ROUTES[pathname];
  if (handler) return handler(request, env);

  if (isApi) return jsonResponse({ error: 'Not found' }, 404, request);

  if (pathname === '/' || pathname === '/index.html') return serveIndexPage(env);

  if (STATIC_PATH.test(pathname)) {
    const response = await serveStaticFile(pathname, env);
    return response.status === 404 ? serveNotFound(env, request) : response;
  }

  return serveNotFound(env, request);
}

export default {
  async fetch(request, env) {
    const pathname = sanitizeRequestPath(new URL(request.url).pathname);

    try {
      // Rejected (traversal / malformed) paths get a plain 404 instead of the home page.
      if (pathname === null) return await serveNotFound(env, request);
      return await route(request, env, pathname);
    } catch (error) {
      console.error(`Error processing ${pathname}:`, errorMessage(error));
      return jsonResponse({ error: 'Internal Server Error', message: 'An unexpected error occurred.' }, 500, request);
    }
  },

  async scheduled(_controller, env) {
    try {
      await prefetchRSSFeeds(env);
      console.log('Scheduled RSS feed prefetch completed');
    } catch (error) {
      console.error('Scheduled RSS feed prefetch failed:', errorMessage(error));
    }
  },
};
