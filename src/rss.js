/**
 * Cervia tourism-office RSS feeds, parsed to JSON and cached.
 */

import { errorMessage, getEdgeCache, jsonResponse, withFreshCorsHeaders } from './utils.js';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

/**
 * RSS Feed URLs
 */
const RSS_FEEDS = {
  today: 'https://www.turismo.comunecervia.it/it/eventi/manifestazioni-e-iniziative/cosa-fare-e-vedere-oggi/RSS',
  all: 'https://www.turismo.comunecervia.it/it/eventi/manifestazioni-e-iniziative/tutti-gli-eventi/RSS',
  major: 'https://www.turismo.comunecervia.it/it/eventi/manifestazioni-e-iniziative/I-grandi-eventi/RSS'
};

const rssParser = new XMLParser({ parseTagValue: false, trimValues: true });

const FEED_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FEED_RESPONSE_CACHE_CONTROL = { 'Cache-Control': 'public, max-age=3600' };

/**
 * Handle /api/rss/{today|all|major}.
 * Lookup order: edge cache -> RSS_CACHE KV (filled daily by the cron) -> upstream feed.
 */
export async function handleRSSFeed(request, env) {
  const feedType = new URL(request.url).pathname.split('/api/rss/')[1];

  try {
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405, request, { Allow: 'GET' });
    }

    if (!feedType || !RSS_FEEDS[feedType]) {
      return jsonResponse({ error: 'Invalid feed type', available: Object.keys(RSS_FEEDS) }, 400, request);
    }

    const edgeCache = getEdgeCache();
    const edgeCacheRequest = new Request(`https://rss-cache.invalid/${feedType}`);
    const edgeResponse = await edgeCache?.match(edgeCacheRequest);
    if (edgeResponse) return withFreshCorsHeaders(edgeResponse, request);

    let payload = await readCachedFeed(feedType, env);
    if (!payload) {
      if (!env?.UPSTREAM_RATE_LIMITER) {
        return jsonResponse({ error: 'RSS request protection is not configured' }, 503, request);
      }
      const { success } = await env.UPSTREAM_RATE_LIMITER.limit({ key: `cervia-rss-${feedType}` });
      if (!success) {
        return jsonResponse(
          { error: 'Events are temporarily rate limited. Please retry shortly.' },
          429, request, { 'Retry-After': '60' },
        );
      }
      payload = await fetchAndCacheFeed(feedType, env);
    }

    const response = jsonResponse(payload, 200, request, FEED_RESPONSE_CACHE_CONTROL);
    if (edgeCache) await edgeCache.put(edgeCacheRequest, response.clone());
    return response;
  } catch (error) {
    console.error('RSS feed error:', errorMessage(error));
    return jsonResponse({ error: 'Failed to fetch RSS feed', feed: feedType || 'unknown' }, 500, request);
  }
}

async function readCachedFeed(feedType, env) {
  const cachedText = await env?.RSS_CACHE?.get(getCacheKey(feedType));
  if (!cachedText) return null;
  try {
    const cached = JSON.parse(cachedText);
    return isCacheValid(cached) ? cached : null;
  } catch {
    return null;
  }
}

/**
 * Parse RSS feed XML into structured events
 */
export function parseRSSFeed(rssText) {
  const validation = XMLValidator.validate(rssText);
  if (validation !== true) {
    throw new Error('Invalid RSS XML format');
  }

  const parsed = rssParser.parse(rssText);
  const rawItems = parsed.rss?.channel?.item;
  const items = Array.isArray(rawItems) ? rawItems : rawItems ? [rawItems] : [];
  const readText = value => {
    if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
    if (value && typeof value['#text'] === 'string') return value['#text'].trim();
    return '';
  };

  const events = items.map(item => {
    const rawLink = readText(item.link);
    let link = '';
    try {
      const parsedLink = new URL(rawLink);
      if (parsedLink.protocol === 'https:') link = parsedLink.href;
    } catch {
      link = '';
    }

    return {
      title: readText(item.title),
      link,
      description: readText(item.description),
      date: readText(item['dc:date'] ?? item.date),
      type: readText(item['dc:type'] ?? item.type) || 'Event',
    };
  }).filter(event => event.title && event.link);

  events.sort((a, b) => new Date(b.date) - new Date(a.date));
  return events;
}

function getCacheKey(feedType) {
  return `rss-cache:${feedType}`;
}

function isCacheValid(cached) {
  if (!cached?.lastFetched) return false;
  const lastFetched = Date.parse(cached.lastFetched);
  if (Number.isNaN(lastFetched)) return false;
  return Date.now() - lastFetched < FEED_CACHE_TTL_MS;
}

async function fetchAndCacheFeed(feedType, env) {
  const feedUrl = RSS_FEEDS[feedType];
  const response = await fetch(feedUrl, {
    signal: AbortSignal.timeout(8_000),
    headers: {
      'User-Agent': 'LaPapessa-Events/1.0 (+https://lapapessavacanze.com)',
      Accept: 'application/rss+xml, application/xml, text/xml',
    },
    cf: {
      cacheTtl: 300,
      cacheEverything: true,
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch RSS feed: ${response.status}`);
  }

  const rssText = await response.text();
  const events = parseRSSFeed(rssText);
  const lastFetched = new Date().toISOString();
  const payload = {
    feed: feedType,
    events,
    source: 'Comune di Cervia Tourism Office',
    lastFetched,
    cachedUntil: new Date(Date.now() + FEED_CACHE_TTL_MS).toISOString(),
  };

  if (env?.RSS_CACHE) {
    await env.RSS_CACHE.put(getCacheKey(feedType), JSON.stringify(payload));
  }

  return payload;
}

export async function prefetchRSSFeeds(env) {
  const results = {};
  for (const feedType of Object.keys(RSS_FEEDS)) {
    try {
      results[feedType] = await fetchAndCacheFeed(feedType, env);
    } catch (error) {
      console.error(`Failed to prefetch RSS feed ${feedType}:`, errorMessage(error));
      results[feedType] = { feed: feedType, error: errorMessage(error) };
    }
  }
  return results;
}
