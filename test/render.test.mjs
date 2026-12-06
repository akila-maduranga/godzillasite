// Server-side rendering: every page, hidden pages, escaping of database
// text, the bundled fallback when the database is unreachable, and the
// build tools (seed parser, bundler).
import test from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setup, call } from './helpers.mjs';
import { renderPage, pageKey, jsonForScript } from '../server/render.js';
import { lineTotal, quote } from '../shared/pricing.js';
import { handler as ssrRoute } from '../server/routes/ssr.js';
import { handler as sitemap } from '../server/routes/sitemap.js';
import { handler as orders } from '../server/routes/orders.js';
import { handler as admin } from '../server/routes/admin.js';
import { withDefaults } from '../server/config.js';
import { on } from '../server/http.js';
import { createLRU } from '../server/cache.js';
import { dataChanged, getSnapshot } from '../server/repo.js';
import { SEED_DATA } from '../server/seed-data.generated.js';
import { PAGE_KEYS } from '../shared/catalog.js';
import { esc } from '../shared/text.js';
import { applyDefaults, parseSeedSql, readSeed, TABLES } from '../scripts/seed-parse.mjs';
import { bundle } from '../scripts/bundle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = withDefaults({ pagesVisible: { portfolio: true } });
const data = extra => ({ config: CONFIG, products: SEED_DATA.products, services: SEED_DATA.services, portfolio: { projects: SEED_DATA.portfolio_projects, logos: SEED_DATA.client_logos, testimonials: SEED_DATA.testimonials }, base: 'https://example.test', ...extra });

const ssr = on(ssrRoute);
const state = html => JSON.parse(html.match(/<script type="application\/json" id="gc-state">([\s\S]*?)<\/script>/)[1]);

test('pageKey(): only the seven known pages', () => {
  for (const k of PAGE_KEYS) assert.equal(pageKey(k), k);
  assert.equal(pageKey('/store'), 'store');
  assert.equal(pageKey('store/'), 'store');
  assert.equal(pageKey('admin'), null);
  assert.equal(pageKey('<script>'), null);
  assert.equal(pageKey(undefined), 'index'); // no page name means the home page
  assert.equal(pageKey(''), 'index');
});

test('every page renders with one head block, its data and valid structured data', () => {
  for (const page of PAGE_KEYS) {
    const r = renderPage(page, data());
    assert.equal(r.status, 200, page);
    assert.equal(typeof r.html === 'string' && r.html.length > 5000, true, page);
    assert.equal((r.html.match(/id="gc-state"/g) || []).length, 1, page);
    const s = state(r.html);
    assert.equal(s.page, page);
    assert.equal(s.base, 'https://example.test');
    assert.equal(s.products.length, SEED_DATA.products.length);
    assert.equal(r.html.includes('<!--GC:'), false, `${page}: no slot marker left behind`);
    assert.equal(r.html.includes('undefined'), false, `${page}: no "undefined" in the page`);
    // one LocalBusiness block, parsed back from the page
    const blocks = [...r.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    assert.equal(blocks[0]['@type'], 'LocalBusiness', page);
    assert.equal(blocks[0].email, CONFIG.contactEmail);
    assert.equal(blocks[0].url, 'https://example.test' + (page === 'index' ? '/' : `/${page}`));
  }
});

test('the store page: one card per product, real icons, a Service per product in the structured data', () => {
  const { html } = renderPage('store', data());
  const cards = (html.match(/<article class="glass group relative flex flex-col/g) || []).length;
  assert.equal(cards, SEED_DATA.products.length); // each product once
  assert.equal(html.includes('width=&quot;24&quot;'), false); // icons are markup, not escaped text
  assert.equal(html.includes('width="24"'), true);
  assert.equal(html.includes("'<svg"), false);
  const graph = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1])).find(b => b['@graph']);
  assert.equal(graph['@graph'].length, SEED_DATA.products.length);
  assert.equal(graph['@graph'].every(x => x['@type'] === 'Service' && x.offers.priceCurrency === 'LKR'), true);
  const prices = [...html.matchAll(/class="tabular-nums gc-price">([^<]+)</g)].map(m => m[1]);
  assert.equal(prices.length > 0, true);
});

test('the store page: bundles have their own shelf, contents and savings', () => {
  const { html } = renderPage('store', data());
  const bundles = SEED_DATA.products.filter(p => p.pricing.kind === 'bundle');
  assert.equal(bundles.length >= 2, true);
  assert.equal((html.match(/gc-bundle\b/g) || []).length, bundles.length);
  assert.equal(html.includes('Bundles &amp; offers'), true);
  // the Print Starter Kit: 2500 + 1850 + 3500 = 7850 separate, 7000 bundled => 11%
  assert.equal(html.includes('Print Starter Kit'), true);
  assert.equal(/Save 11% separately/.test(html), true);
  assert.equal(html.includes('Bought separately</span><span class="tabular-nums line-through">Rs. 7,850'), true);
  // bundles are excluded from the category tab counts
  const plain = SEED_DATA.products.filter(p => p.pricing.kind !== 'bundle');
  const all = Number((html.match(/text-white\/75">(\d+)</) || [])[1]);
  const graphic = Number((html.match(/store-tab-graphic[\s\S]*?text-white\/30">(\d+)</) || [])[1]);
  assert.equal(all, plain.length);
  assert.equal(graphic, plain.filter(p => p.category === 'graphic').length);
});

test('pricing: a bundle is one price and counts its contents toward Package & Save', async () => {
  const byId = new Map(SEED_DATA.products.map(p => [p.id, p]));
  const kit = byId.get('bundle-print-starter');
  assert.equal(kit.pricing.kind, 'bundle');
  // one bundle line is priced once, not per contained service
  assert.equal(lineTotal(kit, 1, false), 7000);
  assert.equal(lineTotal(kit, 1, true), 7000);
  // but it counts as 3 items toward the Package & Save threshold
  const q = quote([{ productId: 'bundle-print-starter', qty: 1 }], byId, { packageMinQty: 3 });
  assert.equal(q.ok, true);
  assert.equal(q.packageMode, true);
  assert.equal(q.lines[0].total, 7000);
});

test('the services page: one card per service with its icon', () => {
  const { html } = renderPage('services', data());
  // the service icons are the large ones; the navigation has small icons of its own
  assert.equal((html.match(/class="lucide lucide-[a-z]+ h-6 w-6 text-peri"/g) || []).length, SEED_DATA.services.length);
  for (const s of SEED_DATA.services) assert.equal(html.includes(`<h3 class="font-display mt-6 text-xl font-semibold leading-snug text-white">${esc(s.title)}</h3>`), true, s.title);
});

test('the portfolio page: projects, client logos and testimonials come from the data', () => {
  const { html } = renderPage('portfolio', data());
  const count = (re) => (html.match(re) || []).length;
  assert.equal(count(/data-pid="/g), SEED_DATA.portfolio_projects.length);
  assert.equal(count(/class="gc-logo-text/g), SEED_DATA.client_logos.length);
  assert.equal(count(/<blockquote/g), SEED_DATA.testimonials.length);
  assert.equal(html.includes('data-category="branding"'), true); // the categories added to the portfolio
});

test('text from the database is escaped wherever it is printed', () => {
  const evil = { id: 'evil', name: '<img src=x onerror=alert(1)>(&"\')', category: 'graphic', active: true, pricing: { kind: 'flat', standard: 5 } };
  const { html } = renderPage('store', data({ products: [evil] }));
  assert.equal(html.includes('<img src=x'), false);
  assert.equal(html.includes('&lt;img src=x onerror=alert(1)&gt;(&amp;&quot;&#39;)'), true);
  assert.equal(html.includes('data-product="evil"'), true);
  // and it is safe inside the embedded JSON too
  assert.equal(state(html).products[0].name, evil.name);
  assert.equal(html.includes('<script type="application/json" id="gc-state">{"page":"store"</script>'), false);
  assert.equal(jsonForScript({ a: '</script><script>alert(1)</script>' }), '{"a":"\\u003c/script>\\u003cscript>alert(1)\\u003c/script>"}');
});

test('an unsafe link is dropped; a safe one is kept', () => {
  const bad = { id: 'p1', title: 'Case', category: 'branding', active: true, link: 'javascript:alert(1)', image_url: 'javascript:alert(1)' };
  const good = { ...bad, id: 'p2', link: 'https://example.com/case', image_url: '/images/case.jpg' };
  const portfolio = { projects: [bad, good], logos: [], testimonials: [] };
  const { html } = renderPage('portfolio', data({ portfolio }));
  // the raw value may sit in the embedded data; it must never reach an attribute
  assert.equal(/(?:href|src)="javascript:/.test(html), false);
  assert.equal(html.includes('href="https://example.com/case"'), true);
  assert.equal(html.includes('src="/images/case.jpg"'), true);
});

test('a page the admin switched off redirects to the home page', () => {
  const config = withDefaults({ pagesVisible: { portfolio: true, contact: false } });
  assert.deepEqual(renderPage('contact', data({ config })), { status: 302, location: '/' });
  assert.equal(renderPage('portfolio', data({ config })).status, 200);
  // the home page cannot be switched off
  assert.equal(renderPage('index', data({ config: withDefaults({ pagesVisible: { index: false } }) })).status, 200);
  assert.equal(renderPage('nope', data()).status, 404);
});

test('links to a switched-off page are hidden in the navigation of every other page', () => {
  const config = withDefaults({ pagesVisible: { portfolio: true, store: false } });
  const { html } = renderPage('index', data({ config }));
  const storeLink = html.match(/<a[^>]*href="\/store"[^>]*>/)[0];
  assert.equal(storeLink.includes('gc-page-hidden'), true);
  assert.equal(html.match(/<a[^>]*href="\/contact"[^>]*>/)[0].includes('gc-page-hidden'), false);
  // the switched-off page itself is refused
  assert.equal(renderPage('store', data({ config })).status, 302);
});

test('contact details in the page come from the configuration', () => {
  const config = { ...CONFIG, contactEmail: 'hello@example.com', contactPhone: '+94 7 1234 5678', whatsapp: 'https://wa.link/abc' };
  const { html } = renderPage('contact', data({ config }));
  assert.equal(html.includes('href="mailto:hello@example.com"'), true);
  assert.equal(html.includes('href="tel:+94712345678"'), true);
  assert.equal(html.includes('https://wa.link/abc'), true);
  assert.equal(html.includes(CONFIG.contactEmail), false);
});

test('an empty catalogue and an empty portfolio show a notice instead of nothing', () => {
  const empty = renderPage('store', data({ products: [] })).html;
  assert.equal(empty.includes('gc-notice'), true);
  assert.equal(empty.includes(CONFIG.contactEmail), true);
  const pf = renderPage('portfolio', data({ portfolio: { projects: [], logos: [], testimonials: [] } })).html;
  assert.equal((pf.match(/gc-empty-grid/g) || []).length >= 2, true);
});

test('a closed store shows its notice above the catalogue', () => {
  const { html } = renderPage('store', data({ config: { ...CONFIG, storeOpen: false } }));
  assert.equal((html.match(/gc-store-closed/g) || []).length, 1);
});

test('GET /api/ssr: pages are cached per data revision and hidden pages answer 302', async t => {
  const { db } = await setup(t);
  let r = await call(ssr, 'GET', '/api/ssr?page=store');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.equal(state(r.text).page, 'store');
  assert.equal((await call(ssr, 'HEAD', '/api/ssr?page=store')).text, '');
  assert.equal((await call(ssr, 'GET', '/api/ssr?page=nope')).status, 404);
  assert.equal((await call(ssr, 'POST', '/api/ssr?page=store')).status, 405);

  // the portfolio page is switched off by default
  r = await call(ssr, 'GET', '/api/ssr?page=portfolio');
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/');

  // switched on through the config route: the cached redirect must not survive
  const token = { authorization: `Bearer ${(await import('../server/auth.js')).makeToken()}` };
  await call((await import('../server/routes/config.js')).handler, 'PUT', '/api/config', { headers: token, body: { value: { pagesVisible: { portfolio: true } } } });
  r = await call(ssr, 'GET', '/api/ssr?page=portfolio');
  assert.equal(r.status, 200);
  assert.equal(state(r.text).page, 'portfolio');
  assert.equal(db.site_config[0].value.pagesVisible.portfolio, true);
  // and it is listed in the sitemap now
  assert.equal((await call(sitemap, 'GET', '/sitemap.xml', { headers: { host: 'x.test' } })).text.includes('/portfolio'), true);
});

test('createLRU(): bounded, most recently used first', () => {
  const lru = createLRU(2);
  lru.set('a', 1);
  lru.set('b', 2);
  assert.equal(lru.get('a'), 1);          // a becomes the most recently used
  lru.set('c', 3);                       // evicts b
  assert.equal(lru.get('b'), undefined);
  assert.equal(lru.get('a'), 1);
  assert.equal(lru.get('c'), 3);
  assert.equal(lru.size, 2);
  lru.clear();
  assert.equal(lru.size, 0);
});

test('seed parser: supabase/seed.sql becomes the rows the site falls back to', () => {
  const seed = readSeed();
  for (const table of ['products', 'services', 'portfolio_projects', 'client_logos', 'testimonials']) {
    assert.equal(seed[table].length, SEED_DATA[table].length, table);
    assert.equal(seed[table].length > 0, true, table);
  }
  assert.equal(seed.products.find(p => p.id === 'web-upload').pricing.kind, 'tiered');
  assert.equal(typeof seed.products[0].pricing.standard + typeof seed.products[0].active, 'numberboolean');
  // the portfolio categories added to the admin panel are in use
  const categories = new Set(seed.portfolio_projects.map(p => p.category));
  for (const c of ['social', 'content', 'branding']) assert.equal(categories.has(c), true, c);
  assert.deepEqual(Object.values(parseSeedSql('select 1;')).every(rows => rows.length === 0), true);
  assert.equal(TABLES.includes('orders'), true);
});

test('applyDefaults(): what Postgres would fill in on insert', () => {
  const row = applyDefaults('products', { id: 'x', name: 'X' });
  assert.equal(row.active, true);
  assert.equal(row.icon, 'Package');
  assert.equal(row.created_at > '2020', true);
  assert.equal(applyDefaults('nope', { a: 1 }).a, 1);
});

test('bundler: one script per entry, every import resolved, no import left', () => {
  for (const entry of ['core.js', 'store.js', 'admin.js']) {
    const code = bundle(join(ROOT, 'js', entry));
    assert.equal(/\bimport\s*[{('"]/.test(code), false, `${entry}: imports are inlined`);
    assert.equal(code.includes('// ---- shared/'), true, `${entry}: shared modules are inlined`);
    assert.equal(code.includes('export '), false, `${entry}: no export keyword in a classic script bundle`);
  }
  assert.throws(() => bundle(join(ROOT, 'js', 'missing.js')));
});
