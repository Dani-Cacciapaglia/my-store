import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), 'utf8');
}

function contrastRatio(foreground, background) {
  const luminance = color => {
    const channels = color.slice(1).match(/.{2}/g).map(channel => parseInt(channel, 16) / 255);
    const linear = channels.map(channel => channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4);
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
  };
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

test('homepage exposes localized search and social metadata with factual lodging data', () => {
  const home = read('public/index.html');
  const structuredData = home.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];

  assert.match(home, /<html lang="it">/);
  assert.match(home, /<title>La Papessa \| Casa vacanze vicino Cervia, Ravenna e Mirabilandia<\/title>/);
  assert.match(home, /<meta name="description" content="Casa vacanze in Romagna/);
  assert.match(home, /<link rel="canonical" href="https:\/\/lapapessavacanze\.com\/">/);
  assert.match(home, /property="og:title"/);
  assert.match(home, /property="og:image"/);
  assert.match(home, /<source srcset="images\/HeroHomeLandscape2\.webp" type="image\/webp">/);
  assert.match(home, /src="images\/HeroHomeLandscape2\.jpg"/);
  assert.match(home, /<h1>Casa vacanze in Romagna/);
  assert.doesNotMatch(home, /<p>\s*<\/p>/);
  assert.match(home, /href="availability\.html"/);
  assert.match(home, /href="guida-romagna\.html">Esplora la guida alla Romagna/);
  assert.ok(structuredData);
  assert.equal(JSON.parse(structuredData)['@type'], 'LodgingBusiness');
});

test('Italian local guide cites supplied official destination sources and links to direct inquiry', () => {
  const guide = read('public/guida-romagna.html');

  for (const destination of ['Ravenna', 'Cervia', 'Mirabilandia', 'saline']) {
    assert.match(guide.toLowerCase(), new RegExp(destination.toLowerCase()));
  }
  assert.match(guide, /turismo\.ra\.it\/follow-your-way\/monumenti-unesco/);
  assert.match(guide, /turismo\.comunecervia\.it/);
  assert.match(guide, /mirabilandia\.it/);
  assert.match(guide, /amaparco\.it\/parchi\/centro-visite-salina-di-cervia/);
  assert.match(guide, /href="availability\.html"/);
  assert.match(guide, /<html lang="it">/);
  assert.match(guide, /<meta name="description"/);
  assert.match(guide, /<link rel="canonical" href="https:\/\/lapapessavacanze\.com\/guida-romagna\.html">/);
  assert.match(guide, /property="og:site_name" content="La Papessa"/);
  assert.match(guide, /<title>Cosa vedere in Romagna/);

  const sectionIds = new Set(Array.from(guide.matchAll(/id="([^"]+)"/g), match => match[1]));
  for (const [, targetId] of guide.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(sectionIds.has(targetId), `guide index target #${targetId} should exist`);
  }
  for (const [, href, rel] of guide.matchAll(/<a href="(https?:[^\"]+)" target="_blank" rel="([^\"]+)"/g)) {
    assert.match(rel, /noopener noreferrer/);
    assert.ok(href.startsWith('https://'), `external link ${href} should use HTTPS`);
  }
});

test('crawler files list only public pages and exclude private service endpoints', () => {
  const sitemap = read('public/sitemap.xml');
  const robots = read('public/robots.txt');

  for (const page of ['/', '/products.html', '/tariffe.html', '/availability.html', '/contact.html', '/guida-romagna.html']) {
    assert.ok(sitemap.includes(`https://lapapessavacanze.com${page}`), `${page} should be in sitemap`);
  }
  assert.match(robots, /Disallow: \/api\//);
  assert.match(robots, /Disallow: \/auth\//);
  assert.match(robots, /Sitemap: https:\/\/lapapessavacanze\.com\/sitemap\.xml/);
  assert.doesNotMatch(sitemap, /404\.html|auth\.html|\/api\//);
  assert.doesNotMatch(sitemap, /rss-events\.html/);
});

test('all visitor-facing pages share a complete static footer', () => {
  const htmlFiles = fs.readdirSync(path.join(repoRoot, 'public'))
    .filter(fileName => fileName.endsWith('.html') && fileName !== 'auth.html');

  for (const fileName of htmlFiles) {
    const page = read(path.join('public', fileName));
    const footer = page.match(/<footer class="site-footer">([\s\S]*?)<\/footer>/)?.[1];

    assert.ok(footer, `${fileName} should contain the shared footer in its HTML`);
    assert.match(footer, /class="footer-brand"/);
    assert.match(footer, /class="footer-nav" aria-label="Esplora il sito"/);
    assert.match(footer, /href="mailto:papessavacanze@gmail\.com"/);
    assert.match(footer, /href="tel:\+393480327708"/);
    assert.match(footer, /href="\/tariffe\.html"/);
    assert.match(footer, /href="\/legal\.html#privacy"/);
    assert.match(footer, /href="\/legal\.html#terms"/);
    assert.match(footer, /href="\/legal\.html#cookies"/);
    assert.doesNotMatch(footer, /cookie-preferences-link/);
    assert.doesNotMatch(footer, /href="#"/);
    assert.doesNotMatch(footer, /Casa vacanze a Savio|Via Sospiri 12/);
    assert.doesNotMatch(footer.match(/<nav class="footer-nav"[\s\S]*?<\/nav>/)?.[0] || '', /contact\.html/);
    assert.match(page, /<script src="\/?js\/main\.js"><\/script>/);
    assert.match(page, /class="skip-link" href="#main-content"/);
    assert.match(page, /<main id="main-content"[^>]*tabindex="-1"/);
  }
  assert.doesNotMatch(read('public/js/main.js'), /cookie-banner|localStorage\.getItem\('lapapessa-cookie-choice'/);
  assert.doesNotMatch(read('public/legal.html'), /cookie-settings-button|localStorage/);
  assert.match(read('public/availability.html'), /<h1>Disponibilit(?:à|&agrave;) e Preventivo<\/h1>/);
});

test('shared text and interactive controls meet readable contrast and target sizing', () => {
  const styles = read('public/css/style.css');
  const calendarStyles = read('public/css/calendar.css');
  const bookingStyles = read('public/css/booking.css');
  const booking = read('public/js/booking.js');
  const about = read('public/about.html');

  assert.match(styles, /--body-line-height:\s*1\.7/);
  assert.match(styles, /--content-copy-size:\s*1\.0625rem/);
  assert.match(styles, /--control-border:\s*#767676/);
  assert.match(styles, /\.contact-wrapper input,[\s\S]*?border-color:\s*var\(--control-border\)/);
  assert.ok(contrastRatio('#333333', '#ffffff') >= 4.5);
  assert.ok(contrastRatio('#595959', '#f9f9f9') >= 4.5);
  assert.ok(contrastRatio('#155e63', '#ffffff') >= 4.5);
  assert.ok(contrastRatio('#765a1e', '#ffffff') >= 4.5);
  assert.ok(contrastRatio('#767676', '#ffffff') >= 3);
  assert.ok(contrastRatio('#b7d7ce', '#3d5155') >= 4.5);

  assert.match(styles, /\.menu-toggle\s*\{[^}]*width:\s*44px;[^}]*min-height:\s*44px;/s);
  assert.match(calendarStyles, /\.nav-btn\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s);
  assert.match(calendarStyles, /\.calendar-day\s*\{[^}]*min-height:\s*44px;/s);
  assert.match(bookingStyles, /\.stepper-btn\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s);
  assert.match(bookingStyles, /\.btn-secondary\s*\{\s*min-height:\s*44px;/);
  assert.match(about, /<h1 class="about-welcome-title">Benvenuti da La Papessa<\/h1>/);
  assert.match(booking, /indicator\.textContent = apartment === 'ulivo' \? 'U' : 'S'/);
});

test('accommodation facts are present in initial HTML and public helper pages are not indexed', () => {
  const products = read('public/products.html');
  const productScript = read('public/js/products.js');
  const auth = read('public/auth.html');
  const mainScript = read('public/js/main.js');

  assert.match(products, /<h2 class="card-title">Appartamento Saline<\/h2>/);
  assert.match(products, /<h2 class="card-title">Appartamento Ulivo<\/h2>/);
  assert.doesNotMatch(products, /<p>\s*<\/p>|Materials &amp; Craftsmanship|Custom Orders/);
  assert.match(productScript, /if \(!productGrid\.querySelector\('\.card-link\[data-product-id\]'\)\)/);
  assert.match(auth, /name="robots" content="noindex, nofollow"/);
  assert.match(mainScript, /if \(anchor\.getAttribute\('href'\)\.length < 2\) return/);
  assert.doesNotMatch(read('public/contact.html'), /href="#"|Follow Us/);
});

test('Pages CSP is strict and public HTML has no inline styles or executable scripts', () => {
  const headers = read('public/_headers');
  const htmlFiles = fs.readdirSync(path.join(repoRoot, 'public'))
    .filter(fileName => fileName.endsWith('.html'));

  assert.match(headers, /script-src 'self'; style-src 'self'/);
  assert.doesNotMatch(headers, /unsafe-inline/);
  for (const fileName of htmlFiles) {
    const page = read(path.join('public', fileName));
    assert.doesNotMatch(page, /\sstyle="/i, `${fileName} should not use inline styles`);
    assert.doesNotMatch(page, /<script(?![^>]*\bsrc=)(?![^>]*type="application\/ld\+json")[^>]*>/i, `${fileName} should not use inline executable scripts`);
  }
});