// Unit tests for the pure SSR renderer (no I/O).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderPage, pageKey } from '../lib/ssr/render.js';
import { withDefaults } from '../lib/server/config.js';

const data = (config, extra = {}) => ({
  config,
  products: [{ id: 'p1', category: 'graphic', name: 'Poster', tagline: 'T', pricing: { kind: 'flat', standard: 5000 }, active: true }],
  portfolio: {
    projects: [{ id: 'proj', title: 'Site', category: 'web', summary: 'S', active: true }],
    logos: [], testimonials: [{ id: 1, quote: 'Great', author: 'A', role: 'R', rating: 5 }],
  },
  base: 'https://example.com',
  ...extra,
});

test('pageKey accepts the forms Vercel can send', () => {
  assert.equal(pageKey('store'), 'store');
  assert.equal(pageKey('/'), 'index');
  assert.equal(pageKey(''), 'index');
  assert.equal(pageKey('index.html'), 'index');
  assert.equal(pageKey(' Portfolio '), 'portfolio');
  assert.equal(pageKey('admin'), null);
  assert.equal(pageKey('../etc'), null);
});

test('a hidden page is not rendered at all', () => {
  const out = renderPage('portfolio', data(withDefaults(null)));
  assert.deepEqual(out, { status: 302, location: '/' });
});

test('the home page cannot be hidden, even with a forged config', () => {
  const cfg = withDefaults({ pagesVisible: { index: false } });
  assert.equal(cfg.pagesVisible.index, true);
  assert.equal(renderPage('index', data(cfg)).status, 200);
});

test('hidden pages are removed from the navigation on every page', () => {
  const html = renderPage('index', data(withDefaults(null))).html;
  const links = html.match(/<a\b[^>]*href="\/portfolio"[^>]*>/g);
  assert.ok(links.length >= 1);
  for (const tag of links) assert.match(tag, /gc-page-hidden/, tag);
  assert.match(html, /\.gc-page-hidden\{display:none!important\}/);
  // a visible page keeps its normal link
  assert.doesNotMatch(html, /<a\b[^>]*class="[^"]*gc-page-hidden[^"]*"[^>]*href="\/store"/);
});

test('published portfolio renders and its link stays visible', () => {
  const cfg = withDefaults({ pagesVisible: { portfolio: true } });
  const html = renderPage('portfolio', data(cfg)).html;
  assert.match(html, /data-pid="proj"/);
  assert.match(html, /“Great”|Great/);
  const home = renderPage('index', data(cfg)).html;
  const portfolioLinks = home.match(/<a\b[^>]*href="\/portfolio"[^>]*>/g) || [];
  assert.ok(portfolioLinks.length >= 1);
  for (const tag of portfolioLinks) assert.doesNotMatch(tag, /gc-page-hidden/, tag);
});

test('store cards are in the first HTML byte and unlisted products never appear', () => {
  const html = renderPage('store', data(withDefaults(null), {
    products: [
      { id: 'a', category: 'graphic', name: 'Alpha Service', pricing: { kind: 'flat', standard: 9000 } },
      { id: 'b', category: 'logo', name: 'Logo Mark', pricing: { kind: 'unit', standard: 25000, unit: 'logo', max: 10 } },
    ],
  })).html;
  assert.equal((html.match(/data-product="/g) || []).length, 2);
  assert.match(html, /Alpha Service/);
  assert.match(html, /Logo Mark/);
  assert.match(html, /Rs\. 9,000/);
  assert.match(html, /Rs\. 25,000/);
  assert.match(html, /"price":"9000"/); // Service offers in JSON-LD
  assert.doesNotMatch(html, /__GC_BASE__/); // every absolute URL uses the site's own domain
  assert.match(html, /https:\/\/example\.com\/store/);
});

test('database values cannot inject markup', () => {
  const evil = '"><script>alert(1)</script>';
  const html = renderPage('store', data(withDefaults(null), {
    products: [{ id: 'x', category: 'graphic', name: evil, tagline: evil, pricing: { kind: 'flat', standard: 1 } }],
  })).html;
  assert.doesNotMatch(html, /<script>alert\(1\)/);
  assert.match(html, /&lt;script&gt;/);
});

test('contact details from the admin panel replace the defaults', () => {
  const cfg = withDefaults({ contactEmail: 'hello@new.example', whatsapp: 'https://wa.me/94771234567' });
  const html = renderPage('contact', data(cfg)).html;
  assert.doesNotMatch(html, /godzillagraphic7323@gmail\.com/);
  assert.match(html, /hello@new\.example/);
  assert.match(html, /wa\.me\/94771234567/);
});

test('closed store shows a notice instead of failing', () => {
  const cfg = withDefaults({ storeOpen: false });
  const html = renderPage('store', data(cfg)).html;
  assert.match(html, /temporarily closed/);
});

test('empty data renders friendly notices', () => {
  const html = renderPage('store', data(withDefaults(null), { products: [] })).html;
  assert.match(html, /catalogue is being updated/);
  const pf = renderPage('portfolio', data(withDefaults({ pagesVisible: { portfolio: true } }), {
    portfolio: { projects: [], logos: [], testimonials: [] },
  })).html;
  assert.match(pf, /check back shortly/);
});
