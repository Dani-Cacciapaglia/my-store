/**
 * Static file fallback for the Worker.
 * In production the site is served by Cloudflare Pages; these helpers are only
 * reached for non-API paths (mainly in local `wrangler dev`). Files come from the
 * optional STATIC_FILES KV namespace, otherwise the visitor is redirected to Pages.
 */

import { errorMessage, getCorsHeaders } from './utils.js';

const DEFAULT_PAGES_URL = 'https://lapapessavacanze.com';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

const FALLBACK_404_HTML = '<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pagina non trovata | La Papessa</title><main><h1>Pagina non trovata</h1><p>La pagina richiesta non esiste o è stata spostata.</p><a href="/">Torna alla home</a></main></html>';

function getPagesUrl(env) {
  return env.PAGES_URL || DEFAULT_PAGES_URL;
}

function redirectToPages(env, path) {
  return new Response(null, {
    status: 302,
    headers: { Location: new URL(path, getPagesUrl(env)).href, ...getCorsHeaders() },
  });
}

function getExtension(filename) {
  const dot = filename.lastIndexOf('.');
  return dot === -1 ? '' : filename.slice(dot).toLowerCase();
}

function getCacheControl(filename) {
  const ext = getExtension(filename);
  if (ext === '.html') return 'no-cache';
  if (ext === '.css' || ext === '.js') return 'public, max-age=604800';
  if (['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'].includes(ext)) return 'public, max-age=2592000';
  return 'public, max-age=86400';
}

/**
 * Serve a static file from KV, or redirect to Pages.
 * `filename` must already be sanitised by sanitizeRequestPath().
 */
export async function serveStaticFile(filename, env) {
  const normalized = filename.replace(/^\/+/, '');
  if (normalized === '' || normalized === 'index.html') return serveIndexPage(env);

  try {
    const content = await env.STATIC_FILES?.get(normalized, 'arrayBuffer');
    if (content) {
      return new Response(content, {
        status: 200,
        headers: {
          'Content-Type': MIME_TYPES[getExtension(normalized)] || 'application/octet-stream',
          'Cache-Control': getCacheControl(normalized),
          ...getCorsHeaders(),
        },
      });
    }
    return redirectToPages(env, `/${normalized}`);
  } catch (error) {
    console.error(`Error serving static file ${normalized}:`, errorMessage(error));
    return new Response('Not Found', { status: 404, headers: getCorsHeaders() });
  }
}

export async function serveIndexPage(env) {
  const content = await env.STATIC_FILES?.get('index.html');
  if (!content) return redirectToPages(env, '/');

  return new Response(content, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
      ...getCorsHeaders(),
    },
  });
}

export async function serveNotFound(env, request) {
  let html = await env.STATIC_FILES?.get('404.html');

  if (!html) {
    try {
      const response = await fetch(new URL('/404.html', getPagesUrl(env)), { headers: { Accept: 'text/html' } });
      if (response.ok) html = await response.text();
    } catch (error) {
      console.warn('Could not load the custom not-found page:', errorMessage(error));
    }
  }

  // The Pages 404 references Pages-hosted CSS/JS, so allow that origin explicitly.
  const pagesOrigin = new URL(getPagesUrl(env)).origin;
  const headers = getCorsHeaders(request);
  headers['Content-Security-Policy'] = `default-src 'self'; style-src 'self' 'unsafe-inline' ${pagesOrigin}; img-src 'self' data: https:; script-src 'self' ${pagesOrigin}; connect-src 'self' https:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`;

  return new Response(html || FALLBACK_404_HTML, {
    status: 404,
    headers: {
      ...headers,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
