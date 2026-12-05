// End-to-end tests of the API functions against an in-memory stand-in for
// Supabase. No network, no Vercel account: `npm test` runs them anywhere.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const PASSWORD = 'unit-test-password';
let mock;
let H = {}; // the imported handlers

before(async () => {
  const { startMockSupabase } = await import('../scripts/mock-supabase.mjs');
  mock = await startMockSupabase();
  process.env.SUPABASE_URL = mock.url;
  process.env.SUPABASE_ANON_KEY = mock.anonKey;
  process.env.SUPABASE_SERVICE_ROLE_KEY = mock.serviceKey;
  process.env.ADMIN_PASSWORD = PASSWORD;
  const load = p => import(pathToFileURL(new URL(p, import.meta.url).pathname).href);
  H.login = (await load('../api/admin-login/index.js')).default;
  H.config = (await load('../api/config/index.js')).default;
  H.products = (await load('../api/products/index.js')).default;
  H.portfolio = (await load('../api/portfolio/index.js')).default;
  H.orders = (await load('../api/orders/index.js')).default;
  H.stats = (await load('../api/stats/index.js')).default;
  H.services = (await load('../api/services/index.js')).default;
  H.sitemap = (await load('../api/sitemap/index.js')).default;
  H.ssr = (await load('../api/ssr/index.js')).default;
  H.auth = await load('../lib/server/auth.js');
});

after(async () => { await mock.close(); });

// Minimal Vercel-style req/res pair.
function call(handler, { method = 'GET', body, headers = {}, query, url } = {}) {
  const out = { headers: {} };
  const req = { method, body, headers, query, url: url || '/api/x' };
  const res = {
    headersSent: false,
    statusCode: 0,
    setHeader(k, v) { out.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; this.headersSent = true; return this; },
    json(b) { out.body = b; return this; },
    send(b) { out.text = b; return this; },
    end() { return this; },
  };
  return Promise.resolve(handler(req, res)).then(() => ({ status: res.statusCode, ...out }));
}
const adminHeaders = () => ({ authorization: 'Bearer ' + H.auth.makeToken() });
const login = ip => call(H.login, { method: 'POST', body: { password: PASSWORD }, headers: { 'x-forwarded-for': ip } });

// ---------- admin login (the reported 500) ----------
test('admin login: correct password returns a working token', async () => {
  const r = await login('10.0.0.1');
  assert.equal(r.status, 200);
  assert.ok(r.body.token && r.body.expiresInHours === 12);
  assert.equal(H.auth.isAdmin({ headers: { authorization: 'Bearer ' + r.body.token } }), true);
});

test('admin login: wrong password is a clear 401, never a 500', async () => {
  const r = await call(H.login, { method: 'POST', body: { password: 'nope' }, headers: { 'x-forwarded-for': '10.0.0.2' } });
  assert.equal(r.status, 401);
  assert.match(r.body.error, /Wrong password/);
});

test('admin login: 3 failed attempts block the IP for 12 hours', async () => {
  const ip = '10.0.0.3';
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await call(H.login, { method: 'POST', body: { password: 'x' }, headers: { 'x-forwarded-for': ip } })).status);
  const locked = await login(ip);
  codes.push(locked.status);
  assert.deepEqual(codes, [401, 401, 401, 429]);
  assert.match(locked.body.error, /12 hours/);
  // even the correct password is refused while the block is active
  const whileBlocked = await login(ip);
  assert.equal(whileBlocked.status, 429);
  // the block is per IP: another network can still log in
  const other = await login('10.0.0.4');
  assert.equal(other.status, 200);
  // the retry hint is within the 12h window
  assert.ok(locked.body.retryAfterSeconds > 0 && locked.body.retryAfterSeconds <= 12 * 3600);
});

test('admin login: missing ADMIN_PASSWORD env explains itself instead of crashing', async () => {
  const saved = process.env.ADMIN_PASSWORD;
  delete process.env.ADMIN_PASSWORD;
  try {
    const r = await call(H.login, { method: 'POST', body: { password: 'anything' } });
    assert.equal(r.status, 500);
    assert.match(r.body.error, /ADMIN_PASSWORD/);
  } finally { process.env.ADMIN_PASSWORD = saved; }
});

test('admin login: forged or expired tokens are rejected', async () => {
  assert.equal(H.auth.isAdmin({ headers: { authorization: 'Bearer a.b' } }), false);
  const expired = H.auth.makeToken(-1000);
  assert.equal(H.auth.isAdmin({ headers: { authorization: 'Bearer ' + expired } }), false);
  assert.equal(H.auth.isAdmin({ headers: {} }), false);
});

test('a crashing handler answers with JSON, not FUNCTION_INVOCATION_FAILED', async () => {
  const { on } = await import('../lib/server/http.js');
  const boom = on(async () => { throw new Error('unexpected'); });
  const r = await call(boom, {});
  assert.equal(r.status, 500);
  assert.match(r.body.error, /Internal server error/);
});

// ---------- config / page visibility ----------
test('config: defaults keep the portfolio hidden and home visible', async () => {
  const r = await call(H.config);
  assert.equal(r.status, 200);
  assert.equal(r.body.pagesVisible.portfolio, false);
  assert.equal(r.body.pagesVisible.index, true);
  assert.equal(r.body.pagesVisible.store, true);
});

test('config: PUT needs the admin token', async () => {
  const r = await call(H.config, { method: 'PUT', body: { value: { storeOpen: false } } });
  assert.equal(r.status, 401);
});

test('config: admin can publish the portfolio; home can never be hidden; unknown keys dropped', async () => {
  const r = await call(H.config, {
    method: 'PUT', headers: adminHeaders(),
    body: { value: { pagesVisible: { portfolio: true, index: false }, evil: 'x', packageMinQty: 999 } },
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.value.pagesVisible.portfolio, true);
  assert.equal(r.body.value.pagesVisible.index, true);
  assert.equal(r.body.value.evil, undefined);
  assert.equal(r.body.value.packageMinQty, 50); // clamped to the allowed maximum
  const get = await call(H.config);
  assert.equal(get.body.pagesVisible.portfolio, true);
  // restore the seed values for the tests below
  await call(H.config, {
    method: 'PUT', headers: adminHeaders(), body: { value: { pagesVisible: { portfolio: false }, packageMinQty: 2 } },
  });
});

test('config: public GET falls back to defaults when the database is unreachable', async () => {
  const url = process.env.SUPABASE_URL;
  process.env.SUPABASE_URL = 'http://127.0.0.1:1';
  try {
    const r = await call(H.config);
    assert.equal(r.status, 200);
    assert.equal(r.body.contactEmail, 'godzillagraphic7323@gmail.com');
  } finally { process.env.SUPABASE_URL = url; }
});

// ---------- products ----------
test('products: public sees only listed products, admin sees everything', async () => {
  const pub = await call(H.products);
  assert.equal(pub.status, 200);
  assert.equal(pub.body.length, 16);
  const hide = await call(H.products, {
    method: 'PUT', headers: adminHeaders(), body: { products: [{ id: 'artwork', active: false }] },
  });
  assert.equal(hide.status, 200);
  assert.equal(hide.body.updated, 1);
  assert.equal((await call(H.products)).body.some(p => p.id === 'artwork'), false);
  const adm = await call(H.products, { headers: adminHeaders() });
  assert.equal(adm.body.length, 16);
  assert.equal(adm.body.find(p => p.id === 'artwork').active, false);
  // list it again — later tests order it
  await call(H.products, { method: 'PUT', headers: adminHeaders(), body: { products: [{ id: 'artwork', active: true }] } });
});

test('products: writes are admin-only and validated', async () => {
  assert.equal((await call(H.products, { method: 'PUT', body: { products: [] } })).status, 401);
  assert.equal((await call(H.products, { method: 'POST', headers: adminHeaders(), body: { id: 'bad id!', name: 'x', pricing: { standard: 1 } } })).status, 400);
  const r = await call(H.products, {
    method: 'POST', headers: adminHeaders(), body: { id: 'test-service', name: 'Test', pricing: { kind: 'flat', standard: 123 } },
  });
  assert.equal(r.status, 201);
});

// ---------- portfolio ----------
test('portfolio: inactive items never leak to the public API', async () => {
  await call(H.portfolio, { method: 'PUT', headers: adminHeaders(), body: { updates: { projects: [{ id: 'sunrise-tea-brand', active: false }] } } });
  const pub = await call(H.portfolio);
  assert.equal(pub.body.projects.some(p => p.id === 'sunrise-tea-brand'), false);
  const adm = await call(H.portfolio, { headers: adminHeaders() });
  assert.equal(adm.body.projects.some(p => p.id === 'sunrise-tea-brand'), true);
});

test('portfolio: javascript: URLs are refused', async () => {
  const r = await call(H.portfolio, {
    method: 'PUT', headers: adminHeaders(),
    body: { updates: { projects: [{ id: 'colomoto-flyers', link: 'javascript:alert(1)' }] } },
  });
  assert.equal(r.status, 200);
  const row = mock.db.portfolio_projects.find(p => p.id === 'colomoto-flyers');
  assert.equal(row.link, null);
});

// ---------- orders ----------
test('orders: prices are recomputed on the server', async () => {
  // artwork 1800 / package 1000, carousel 650 / package 450, threshold 2 items
  const r = await call(H.orders, {
    method: 'POST',
    body: { kind: 'package', name: 'Test Buyer', email: 'buyer@example.com', items: [{ productId: 'artwork', qty: 1, unitPrice: 1, total: 1 }, { productId: 'carousel', qty: 1 }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const row = mock.db.orders.at(-1);
  assert.equal(row.total, 1450);
  assert.deepEqual(row.items.map(i => i.total), [1000, 450]);
});

test('orders: single item is charged at the standard rate, bulk rate from 5', async () => {
  await call(H.orders, { method: 'POST', body: { kind: 'package', name: 'A', email: 'a@example.com', items: [{ productId: 'artwork', qty: 1 }] } });
  assert.equal(mock.db.orders.at(-1).total, 1800);
  await call(H.orders, { method: 'POST', body: { kind: 'package', name: 'A', email: 'a@example.com', items: [{ productId: 'artwork', qty: 5 }] } });
  assert.equal(mock.db.orders.at(-1).total, 7500);
});

test('orders: bad input is refused', async () => {
  const base = { method: 'POST', body: { kind: 'package', name: 'A', email: 'a@example.com' } };
  assert.equal((await call(H.orders, { ...base, body: { ...base.body, items: [] } })).status, 400);
  assert.equal((await call(H.orders, { ...base, body: { ...base.body, items: [{ productId: 'does-not-exist', qty: 1 }] } })).status, 400);
  assert.equal((await call(H.orders, { ...base, body: { ...base.body, email: 'not-an-email', items: [{ productId: 'artwork', qty: 1 }] } })).status, 400);
  // a product that was unlisted meanwhile cannot be ordered
  await call(H.products, { method: 'PUT', headers: adminHeaders(), body: { products: [{ id: 'artwork', active: false }] } });
  assert.equal((await call(H.orders, { ...base, body: { ...base.body, items: [{ productId: 'artwork', qty: 1 }] } })).status, 400);
});

test('orders: contact enquiries are stored; listing and status changes are admin-only', async () => {
  const r = await call(H.orders, { method: 'POST', body: { kind: 'contact', name: 'Lead', email: 'lead@example.com', message: 'Hello' } });
  assert.equal(r.status, 201);
  assert.equal((await call(H.orders)).status, 401);
  const list = await call(H.orders, { headers: adminHeaders(), query: { limit: '5' } });
  assert.equal(list.status, 200);
  assert.ok(list.body.length >= 3 && list.body.length <= 5);
  const id = list.body[0].id;
  const bad = await call(H.orders, { method: 'PATCH', headers: adminHeaders(), body: { id, status: 'bogus' } });
  assert.equal(bad.status, 400);
  const ok = await call(H.orders, { method: 'PATCH', headers: adminHeaders(), body: { id, status: 'won' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body) + ' id=' + id);
  assert.equal(mock.db.orders.find(o => o.id === id).status, 'won');
});

// ---------- stats ----------
test('stats: public POST answers 200 with JSON; dashboard is admin-only', async () => {
  const r = await call(H.stats, { method: 'POST', body: { page: '/store', visitorId: 'v1' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal((await call(H.stats)).status, 401);
  const s = await call(H.stats, { headers: adminHeaders() });
  assert.equal(s.status, 200);
  assert.equal(s.body.totalViews, 1);
  assert.ok(s.body.revenue > 0);
});

// ---------- sitemap ----------
test('sitemap: hidden pages are left out, visible ones are listed', async () => {
  await call(H.config, { method: 'PUT', headers: adminHeaders(), body: { value: { pagesVisible: { portfolio: false } } } });
  let xml = (await call(H.sitemap)).text;
  assert.doesNotMatch(xml, /\/portfolio<\/loc>/);
  assert.match(xml, /\/store<\/loc>/);
  await call(H.config, { method: 'PUT', headers: adminHeaders(), body: { value: { pagesVisible: { portfolio: true } } } });
  xml = (await call(H.sitemap)).text;
  assert.match(xml, /\/portfolio<\/loc>/);
});

// ---------- SSR endpoint ----------
test('ssr: the hidden portfolio redirects to home before any content is rendered', async () => {
  await call(H.config, { method: 'PUT', headers: adminHeaders(), body: { value: { pagesVisible: { portfolio: false } } } });
  const r = await call(H.ssr, { query: { page: 'portfolio' } });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/');
  assert.equal(r.text, undefined);
});

test('ssr: store page arrives with the catalogue inside the HTML', async () => {
  const r = await call(H.ssr, { query: { page: 'store' } });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.match(r.headers['cache-control'], /s-maxage=60/);
  // every listed product of the mock catalogue is in the HTML (artwork is unlisted at this point)
  const listed = mock.db.products.filter(p => p.active !== false).map(p => p.id);
  const inHtml = [...r.text.matchAll(/data-product="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(inHtml.sort(), listed.sort());
  assert.match(r.text, /id="gc-state"/);
  assert.match(r.text, /application\/ld\+json/);
  assert.doesNotMatch(r.text, /Custom Artwork/);
  // links to the hidden portfolio page are still in the markup, but neutralised
  for (const tag of r.text.match(/<a\b[^>]*href="\/portfolio"[^>]*>/g) || []) assert.match(tag, /gc-page-hidden/, tag);
});

test('ssr: published portfolio renders projects; HEAD sends headers only', async () => {
  await call(H.config, { method: 'PUT', headers: adminHeaders(), body: { value: { pagesVisible: { portfolio: true } } } });
  const r = await call(H.ssr, { query: { page: 'portfolio' } });
  assert.equal(r.status, 200);
  assert.match(r.text, /data-pid="lankafe-web"/);
  assert.doesNotMatch(r.text, /data-pid="sunrise-tea-brand"/); // unlisted project
  const h = await call(H.ssr, { method: 'HEAD', query: { page: 'portfolio' } });
  assert.equal(h.status, 200);
  assert.equal(h.text, undefined);
});

test('ssr: unknown pages are 404 and every page key renders', async () => {
  assert.equal((await call(H.ssr, { query: { page: 'nope' } })).status, 404);
  for (const page of ['index', 'agency', 'services', 'store', 'process', 'contact']) {
    const r = await call(H.ssr, { query: { page } });
    assert.equal(r.status, 200, page);
    assert.match(r.text, /<html[\s\S]*<\/html>/, page);
  }
});


// ---------- services ----------
test('services: public GET lists only active cards, admin GET lists all', async () => {
  const pub = await call(H.services);
  assert.equal(pub.status, 200);
  assert.ok(Array.isArray(pub.body) && pub.body.length);
  assert(pub.body.every(x => x.active !== false));

  // deactivate one card, then check it disappears from the public list
  const id = pub.body[0].id;
  await call(H.services, { method: 'PUT', headers: adminHeaders(), body: { services: [{ id, active: false }] } });
  const pub2 = await call(H.services);
  assert(!pub2.body.some(x => x.id === id));
  const adm = await call(H.services, { headers: adminHeaders() });
  assert(adm.body.some(x => x.id === id));
  await call(H.services, { method: 'PUT', headers: adminHeaders(), body: { services: [{ id, active: true }] } });
});

test('services: create, edit and delete a card (admin only)', async () => {
  const created = await call(H.services, {
    method: 'POST', headers: adminHeaders(),
    body: { service: { title: 'Motion Graphics & Animation', icon: 'film', description: 'Test card', features: ['Motion', '3D'] } },
  });
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.equal(id, 'motion-graphics-animation');
  assert.deepEqual(created.body.features, ['Motion', '3D']);

  const upd = await call(H.services, {
    method: 'PUT', headers: adminHeaders(),
    body: { services: [{ id, description: 'Updated text', features: ['3D'] }] },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.body.updated, 1);

  const del = await call(H.services, { method: 'POST', headers: adminHeaders(), body: { kind: 'delete', id } });
  assert.equal(del.status, 200);
  const adm = await call(H.services, { headers: adminHeaders() });
  assert(!adm.body.some(x => x.id === id));
});

test('services: unauthenticated writes are rejected', async () => {
  assert.equal((await call(H.services, { method: 'POST', body: { service: { title: 'x' } } })).status, 401);
  assert.equal((await call(H.services, { method: 'PUT', body: { services: [] } })).status, 401);
});

test('services: bad input gives clear 400s', async () => {
  const r = await call(H.services, { method: 'POST', headers: adminHeaders(), body: { service: { description: 'no title' } } });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /title/);
});

test('ssr: services page renders the seeded cards from the database', async () => {
  const r = await call(H.ssr, { query: { page: 'services' } });
  assert.equal(r.status, 200);
  assert.match(r.text, /Social Media Strategy/);
  assert.match(r.text, /id="services-grid"/);
  assert.match(r.text, /aria-label="Enquire about Content Creation"/);
  // the state block carries the services for client-side re-render if needed
  assert.match(r.text, /"services":\s*\[/);
});

test('stats: dashboard payload carries the detailed fields', async () => {
  const s = await call(H.stats, { headers: adminHeaders() });
  assert.equal(s.status, 200);
  for (const k of ['totalViews', 'uniqueVisitors', 'viewsToday', 'ordersCount', 'newOrders', 'wonOrders',
                   'revenue', 'lastOrder', 'statusCounts', 'topReferrers', 'productsTotal', 'productsActive',
                   'servicesTotal', 'servicesActive', 'topProducts', 'orders']) {
    assert.ok(k in s.body, k);
  }
});

test('products: delete removes a product (admin only)', async () => {
  const del = await call(H.products, { method: 'POST', headers: adminHeaders(), body: { kind: 'delete', id: 'label' } });
  assert.equal(del.status, 200);
  const adm = await call(H.products, { headers: adminHeaders() });
  assert(!adm.body.some(p => p.id === 'label'));
  assert.equal((await call(H.products, { method: 'POST', body: { kind: 'delete', id: 'label' } })).status, 401);
});
