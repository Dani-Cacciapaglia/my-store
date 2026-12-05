import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRSSFeed } from '../src/rss.js';
import { datesFromBusyPeriods, getAvailabilityDateRange, handleAvailability, handleContactSubmission } from '../src/api.js';
import { handleGoogleAuth } from '../src/auth.js';
import { getStoredTokens, persistRefreshedTokens } from '../src/utils.js';
import worker from '../src/worker.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

test('legal page discloses privacy, terms, cookies, and actual providers', () => {
  const legal = read('public/legal.html');

  for (const section of ['privacy', 'terms', 'cookies']) {
    assert.match(legal, new RegExp(`id="${section}"`));
  }
  assert.match(legal, /Web3Forms/);
  assert.match(legal, /Cloudflare/);
  assert.match(legal, /Google Calendar API/);
  assert.match(legal, /non costituisce consenso promozionale/);
  assert.doesNotMatch(legal, /Prima della pubblicazione|Il gestore deve/);
});

test('contact form minimizes data and requires notice acknowledgment', () => {
  const form = read('public/contact.html');
  const contactScript = read('public/js/contact.js');
  const contactPage = read('public/contact.html');
  const styles = read('public/css/style.css');

  assert.match(form, /id="privacy-acknowledgment" required/);
  assert.match(form, /<span>Ho letto l'<a href="legal\.html#privacy">informativa privacy<\/a>/);
  assert.match(styles, /\.consent-group > label \{\s*display: grid;/);
  assert.match(styles, /\.consent-group input\[type="checkbox"\] \{[\s\S]*?appearance: auto;[\s\S]*?padding: 0;/);
  const nameInput = form.match(/<input\b[^>]*id="name"[^>]*>/s)?.[0] || '';
  assert.match(nameInput, /placeholder="Il tuo nome"/);
  assert.doesNotMatch(nameInput, /\brequired\b/);
  assert.doesNotMatch(form, /id="adults"[\s\S]*?value="2"/);
  assert.doesNotMatch(form, /name="quotation"/);
  assert.match(contactScript, /if \(!privacyAcknowledgment\.checked\)/);
  assert.match(contactScript, /Richiesta inviata\. Grazie per averci contattato/);
  assert.match(contactScript, /di norma entro 24 ore/);
  assert.match(contactPage, /js\/contact\.js\?v=20260928-24h-confirmation/);
  assert.match(contactScript, /sessionStorage\.removeItem\('bookingData'\)/);
});

test('availability responses expose dates without calendar event details', () => {
  const workerApi = read('src/api.js');

  assert.match(workerApi, /availabilityByApartment/);
  assert.match(workerApi, /calendar\.freebusy\.query/);
  assert.match(workerApi, /GOOGLE_CALENDAR_ID_ULIVO/);
  assert.match(workerApi, /GOOGLE_CALENDAR_ID_SALINE/);
  assert.match(workerApi, /ALLOW_SHARED_APARTMENT_CALENDAR/);
  assert.match(workerApi, /new Set\(Object\.values\(calendarIds\)\)/);
  assert.doesNotMatch(workerApi, /busySlots|totalEvents|event\.summary/);
  assert.doesNotMatch(workerApi, /console\.error\('Availability API error:', error\)/);
});

test('FreeBusy intervals map independently to Rome calendar dates', () => {
  assert.deepEqual(datesFromBusyPeriods([
    { start: '2026-10-24T22:00:00Z', end: '2026-10-26T23:00:00Z' },
  ]), ['2026-10-25', '2026-10-26']);
  assert.deepEqual(datesFromBusyPeriods([
    { start: '2026-01-02T11:00:00Z', end: '2026-01-03T23:00:00Z' },
  ]), ['2026-01-02', '2026-01-03']);
});

test('fresh OAuth tokens stored in KV override stale environment tokens', async () => {
  const stored = await getStoredTokens({
    GOOGLE_ACCESS_TOKEN: 'stale-access-token',
    GOOGLE_REFRESH_TOKEN: 'stale-refresh-token',
    TOKENS: {
      get: async key => key === 'access_token' ? 'new-access-token' : 'new-refresh-token',
    },
  });
  assert.deepEqual(stored, { access_token: 'new-access-token', refresh_token: 'new-refresh-token' });
});

test('refreshed OAuth access tokens persist in KV without replacing the refresh token', async () => {
  const written = new Map();
  await persistRefreshedTokens({
    TOKENS: { put: async (key, value) => written.set(key, value) },
  }, { access_token: 'refreshed-access-token' }, { refresh_token: 'existing-refresh-token' });

  assert.equal(written.get('access_token'), 'refreshed-access-token');
  assert.equal(written.has('refresh_token'), false);
  assert.ok(written.has('tokens_set_at'));
});

test('availability window is calculated as 13 calendar months in Europe/Rome', () => {
  const { startDate, endDate, windowId } = getAvailabilityDateRange(new Date('2026-10-18T12:00:00Z'));
  assert.equal(startDate.toISOString(), '2026-09-30T22:00:00.000Z');
  assert.equal(endDate.toISOString(), '2027-10-31T23:00:00.000Z');
  assert.equal(windowId, '2026-10');
});

test('availability ignores caller date ranges and preserves cache-hit response headers', async () => {
  const previousCaches = globalThis.caches;
  let cacheKey;
  globalThis.caches = {
    default: {
      match: async request => {
        cacheKey = request.url;
        return new Response('{"source":"cached"}', {
          headers: {
            'Cache-Control': 'public, max-age=300',
            'Content-Type': 'application/json; charset=utf-8',
            'X-Cache-Test': 'preserved',
          },
        });
      },
    },
  };

  try {
    const request = new Request('https://store.test/api/availability?startDate=1900-01-01&endDate=2999-12-31', {
      headers: { Origin: 'https://lapapessavacanze.com' },
    });
    const response = await handleAvailability(request, {
      GOOGLE_CALENDAR_ID_ULIVO: 'ulivo@example.com',
      GOOGLE_CALENDAR_ID_SALINE: 'saline@example.com',
    });

    assert.equal(response.status, 200);
    assert.match(cacheKey, /window=\d{4}-\d{2}/);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=300');
    assert.equal(response.headers.get('x-cache-test'), 'preserved');
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://lapapessavacanze.com');
  } finally {
    if (previousCaches === undefined) delete globalThis.caches;
    else globalThis.caches = previousCaches;
  }
});

test('contact proxy rejects oversized bodies before provider delivery', async () => {
  const request = new Request('https://store.test/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': '20000', Origin: 'https://lapapessavacanze.com' },
    body: 'message=small',
  });
  const response = await handleContactSubmission(request, { WEB3FORMS_ACCESS_KEY: 'test-key' });
  assert.equal(response.status, 413);

  const streamedBody = new URLSearchParams({ email: 'guest@example.com', message: 'x'.repeat(17 * 1024) });
  const streamedRequest = new Request('https://store.test/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://lapapessavacanze.com' },
    body: streamedBody,
  });
  const streamedResponse = await handleContactSubmission(streamedRequest, { WEB3FORMS_ACCESS_KEY: 'test-key' });
  assert.equal(streamedResponse.status, 413);

  const missingLimiterRequest = new Request('https://store.test/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://lapapessavacanze.com' },
    body: new URLSearchParams({ email: 'guest@example.com', message: 'Inquiry' }),
  });
  const missingLimiterResponse = await handleContactSubmission(missingLimiterRequest, { WEB3FORMS_ACCESS_KEY: 'test-key' });
  assert.equal(missingLimiterResponse.status, 503);
});

test('contact proxy rejects cross-origin and malformed booking details', async () => {
  const body = new URLSearchParams({ email: 'guest@example.com', message: 'Stay request' });
  const crossOrigin = await handleContactSubmission(new Request('https://store.test/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://attacker.example' },
    body,
  }), {});
  assert.equal(crossOrigin.status, 403);

  const invalidDates = await handleContactSubmission(new Request('https://store.test/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://lapapessavacanze.com' },
    body: new URLSearchParams({ email: 'guest@example.com', message: 'Stay request', arrival: '2026-02-31', departure: '2026-03-03' }),
  }), { WEB3FORMS_ACCESS_KEY: 'test-key' });
  assert.equal(invalidDates.status, 400);

  const overCapacity = await handleContactSubmission(new Request('https://store.test/api/contact', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://lapapessavacanze.com' },
    body: new URLSearchParams({ email: 'guest@example.com', message: 'Stay request', adults: '4', children: '2' }),
  }), { WEB3FORMS_ACCESS_KEY: 'test-key' });
  assert.equal(overCapacity.status, 400);
});

test('OAuth setup cannot be initiated publicly and configuration details stay private', async () => {
  const request = new Request('https://lapapessavacanze.com/auth/google');
  const unconfigured = await handleGoogleAuth(request, {});
  assert.equal(unconfigured.status, 503);

  const unauthorized = await handleGoogleAuth(request, { GOOGLE_AUTH_SETUP_TOKEN: 'setup-secret' });
  assert.equal(unauthorized.status, 403);

  const missingConfiguration = await handleGoogleAuth(new Request(request, {
    headers: { Authorization: 'Bearer setup-secret' },
  }), { GOOGLE_AUTH_SETUP_TOKEN: 'setup-secret' });
  assert.equal(missingConfiguration.status, 503);
  assert.doesNotMatch(await missingConfiguration.text(), /GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET/);
});

test('RSS cache hits preserve stored headers and apply request-specific CORS', async () => {
  const previousCaches = globalThis.caches;
  let cacheKey;
  globalThis.caches = {
    default: {
      match: async request => {
        cacheKey = request.url;
        return new Response('{"events":[]}', {
          headers: { 'Cache-Control': 'public, max-age=3600', 'X-Cache-Test': 'preserved' },
        });
      },
    },
  };

  try {
    const response = await worker.fetch(new Request('https://store.test/api/rss/today', {
      headers: { Origin: 'https://lapapessavacanze.com' },
    }), { CLIENT_RATE_LIMITER: { limit: async () => ({ success: true }) } }, {});
    assert.equal(response.status, 200);
    assert.match(cacheKey, /today$/);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=3600');
    assert.equal(response.headers.get('x-cache-test'), 'preserved');
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://lapapessavacanze.com');
  } finally {
    if (previousCaches === undefined) delete globalThis.caches;
    else globalThis.caches = previousCaches;
  }
});

test('Pages deployment headers and not-found assets are safe at nested URLs', () => {
  const headers = read('public/_headers');
  const notFound = read('public/404.html');

  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /X-Frame-Options: DENY/);
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /\/images\/\*/);
  assert.match(headers, /\/css\/\*/);
  assert.match(headers, /\/js\/\*/);
  assert.match(notFound, /href="\/css\/style\.css"/);
  assert.match(notFound, /src="\/js\/main\.js"/);
  assert.match(notFound, /meta name="robots" content="noindex"/);
});

test('Worker serves custom HTML for an unknown page with an actual 404 status', async () => {
  const response = await worker.fetch(new Request('https://store.test/not-a-page'), {
    STATIC_FILES: { get: async (key) => key === '404.html' ? '<h1>Pagina non trovata</h1>' : null },
    PAGES_URL: 'http://localhost:8788',
  }, {});
  assert.equal(response.status, 404);
  assert.match(response.headers.get('content-type'), /text\/html/);
  assert.match(response.headers.get('content-security-policy'), /http:\/\/localhost:8788/);
  assert.match(await response.text(), /Pagina non trovata/);
});

test('Worker configuration caps per-IP and outbound requests', () => {
  const config = read('wrangler.toml');
  assert.match(config, /name = "CLIENT_RATE_LIMITER"[\s\S]*?limit = 60[\s\S]*?period = 60/);
  assert.match(config, /name = "CONTACT_RATE_LIMITER"[\s\S]*?limit = 3[\s\S]*?period = 60/);
  assert.match(config, /name = "UPSTREAM_RATE_LIMITER"[\s\S]*?limit = 6[\s\S]*?period = 60/);
});

test('Worker fails closed when inbound request protection is missing', async () => {
  const response = await worker.fetch(new Request('https://store.test/api/rss/today'), {}, {});
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /protection is not configured/i);
});

test('calendar uses keyboard-operable buttons with arrow-key navigation', () => {
  const booking = read('public/js/booking.js');
  const bookingStyles = read('public/css/booking.css');

  assert.match(booking, /document\.createElement\(isSelectable \? 'button' : 'span'\)/);
  assert.match(booking, /ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7/);
  assert.match(booking, /aria-pressed/);
  assert.match(booking, /this\.maxCalendarMonth = new Date\(this\.today\.getFullYear\(\), this\.today\.getMonth\(\) \+ 11, 1\)/);
  assert.match(booking, /this\.els\.nextBtn\.disabled = this\.currentMonth >= this\.maxCalendarMonth/);
  assert.match(booking, /availabilityByApartment\.ulivo/);
  assert.match(booking, /availabilityByApartment\.saline/);
  assert.match(bookingStyles, /\.calendar-day-indicator/);
  assert.match(bookingStyles, /\.indicator-ulivo/);
  assert.match(bookingStyles, /\.indicator-saline/);
  assert.doesNotMatch(bookingStyles, /\.disabled-link/);
  const requestHandler = booking.match(/handleRequestBooking\(\) \{([\s\S]*?)\n  \}/)?.[1] || '';
  assert.ok(requestHandler);
  assert.doesNotMatch(requestHandler, /preventDefault/);
});

test('standalone events page includes privacy controls and accessible feed states', () => {
  const eventsPage = read('public/rss-events.html');

  assert.match(eventsPage, /<script src="js\/main\.js"><\/script>/);
  assert.match(eventsPage, /<script src="js\/config\.js"><\/script>/);
  assert.match(eventsPage, /<script src="js\/rss-events\.js"><\/script>/);
  assert.match(eventsPage, /href="css\/rss-events\.css"/);
  assert.match(eventsPage, /id="events-container"[^>]*aria-live="polite"/);
  assert.match(eventsPage, /aria-pressed="true"/);
  assert.match(read('public/css/rss-events.css'), /#0056b3/);
  assert.match(read('public/css/rss-events.css'), /\.feed-button \{\s*min-height: 44px;/);
  assert.match(read('public/css/rss-events.css'), /\.feed-button\.active \{\s*background: #003f4a;/);
  assert.match(read('public/js/rss-events.js'), /CALENDAR_CONFIG\.API_URL.*api\/rss/);
  assert.match(read('public/js/rss-events.js'), /safeHttpsUrl/);
  assert.match(read('public/_headers'), /script-src 'self'; style-src 'self'/);
  assert.doesNotMatch(read('public/_headers'), /unsafe-inline/);
  assert.doesNotMatch(eventsPage, /<style|<script>|style="/);
  assert.doesNotMatch(eventsPage, /#007bff/);
});

test('all public page images provide alternative text', () => {
  const htmlFiles = fs.readdirSync(path.join(repoRoot, 'public'))
    .filter((fileName) => fileName.endsWith('.html'));

  for (const fileName of htmlFiles) {
    const page = read(path.join('public', fileName));
    for (const image of page.matchAll(/<img\b[^>]*>/gi)) {
      assert.match(image[0], /\balt="[^"]*"/i, `${fileName} has an image without alt text`);
    }
  }
});

test('RSS parser handles Worker XML, namespaces, CDATA, and one or many items', () => {
  const xml = '<rss xmlns:dc="urn:dc"><channel>'
    + '<item><title>Earlier</title><link>https://example.com/earlier</link><description><![CDATA[First event]]></description><dc:date>2026-09-20</dc:date></item>'
    + '<item><title>Later</title><link>https://example.com/later</link><description>Second event</description><dc:date>2026-09-28</dc:date><dc:type>Festival</dc:type></item>'
    + '</channel></rss>';

  assert.deepEqual(parseRSSFeed(xml), [
    { title: 'Later', link: 'https://example.com/later', description: 'Second event', date: '2026-09-28', type: 'Festival' },
    { title: 'Earlier', link: 'https://example.com/earlier', description: 'First event', date: '2026-09-20', type: 'Event' },
  ]);
  assert.throws(() => parseRSSFeed('<rss><channel>'), /Invalid RSS XML format/);
  assert.deepEqual(parseRSSFeed('<rss><channel><item><title>Unsafe</title><link>javascript:alert(1)</link></item></channel></rss>'), []);
  assert.deepEqual(parseRSSFeed('<rss><channel><item><title>Plain HTTP</title><link>http://example.com/event</link></item></channel></rss>'), []);
});

test('Pages preview sends local API requests to the Worker dev port', () => {
  const config = read('public/js/config.js');

  assert.match(config, /port === '8788'/);
  assert.ok(config.includes('return `http://${hostname}:8787`;'));
});