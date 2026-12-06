// The API functions, called directly against the in-memory database: the
// public reads, the admin CRUD, orders, login, config, stats and sitemap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, call, adminToken } from './helpers.mjs';
import { makeToken, verifyToken } from '../server/auth.js';
import { createRow, ENTITIES } from '../server/schema.js';
import { on, HttpError } from '../server/http.js';
import { crudRoute } from '../server/routes/crud.js';
import { handler as ordersRoute } from '../server/routes/orders.js';
import { handler as loginRoute } from '../server/routes/login.js';
import { handler as configRouteRaw } from '../server/routes/config.js';
import { handler as adminRoute } from '../server/routes/admin.js';
import { handler as statsRoute } from '../server/routes/stats.js';
import { handler as sitemapRoute } from '../server/routes/sitemap.js';
import { dataChanged, getSnapshot } from '../server/repo.js';
import { quote } from '../shared/pricing.js';

// every function is wrapped in on(), as the files in api/ do
const orders = on(ordersRoute), login = on(loginRoute), configRoute = on(configRouteRaw), admin = on(adminRoute), stats = on(statsRoute), sitemap = on(sitemapRoute);
const products = on(crudRoute('products'));
const logos = on(crudRoute('logos'));
const projects = on(crudRoute('projects'));
const services = on(crudRoute('services'));
const testimonials = on(crudRoute('testimonials'));

test('admin token: signed with the password, expires, cannot be forged', async t => {
  const { password } = await setup(t);
  const token = makeToken();
  assert.equal(verifyToken(token), true);
  assert.equal(verifyToken(token.slice(0, -2) + 'xx'), false);
  assert.equal(verifyToken(token + 'x'), false);
  assert.equal(verifyToken('admin.' + 'a'.repeat(43)), false);
  assert.equal(verifyToken(makeToken(-1000)), false); // expired
  assert.equal(verifyToken(null), false);
  process.env.ADMIN_PASSWORD = 'another-password';
  assert.equal(verifyToken(token), false);
  process.env.ADMIN_PASSWORD = password;
});

test('public GET /api/<entity>: listed rows only, no token needed', async t => {
  const { db } = await setup(t);
  const r = await call(products, 'GET', '/api/products');
  assert.equal(r.status, 200);
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.json.length, db.products.filter(p => p.active !== false).length);
  assert.equal(r.json.some(p => p.id === 'web-upload'), true);
  // an unlisted row is invisible to visitors
  db.products.find(p => p.id === 'web-upload').active = false;
  dataChanged();
  assert.equal((await call(products, 'GET', '/api/products')).json.some(p => p.id === 'web-upload'), false);
  db.products.find(p => p.id === 'web-upload').active = true;
  dataChanged();
  // the admin sees everything, straight from the database
  const all = await call(products, 'GET', '/api/products', { headers: adminToken(makeToken) });
  assert.equal(all.json.length, db.products.length);
});

test('writes need the admin token', async t => {
  await setup(t);
  const body = { name: 'X', pricing: { kind: 'flat', standard: 5 } };
  assert.equal((await call(products, 'POST', '/api/products', { body })).status, 401);
  assert.equal((await call(products, 'POST', '/api/products', { body, headers: { authorization: 'Bearer nope' } })).status, 401);
  assert.equal((await call(products, 'PUT', '/api/products?id=artwork', { body: { name: 'Y' } })).status, 401);
  assert.equal((await call(products, 'DELETE', '/api/products?id=artwork')).status, 401);
  assert.equal((await call(orders, 'GET', '/api/orders')).status, 401);
  assert.equal((await call(configRoute, 'PUT', '/api/config', { body: { value: { storeOpen: false } } })).status, 401);
  assert.equal((await call(stats, 'GET', '/api/stats')).status, 401);
  assert.equal((await call(admin, 'GET', '/api/admin')).status, 401);
});

test('admin create / update / delete of a product', async t => {
  const { db } = await setup(t);
  const auth = adminToken(makeToken);
  const created = await call(products, 'POST', '/api/products', {
    headers: auth, body: { name: 'Sticker Sheet', category: 'graphic', pricing: { kind: 'unit', standard: 900, unit: 'sheet', maxQty: 30 }, sort: 2 },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.id, 'sticker-sheet');
  assert.equal(created.json.pricing.standard, 900);
  assert.equal(created.json.active, true);

  // the new product is live at once: the next public read reloads the snapshot
  assert.equal((await call(products, 'GET', '/api/products')).json.some(p => p.id === 'sticker-sheet'), true);

  const one = await call(products, 'PUT', '/api/products?id=sticker-sheet', { headers: auth, body: { pricing: { kind: 'unit', standard: 950, unit: 'sheet', maxQty: 30 }, active: false } });
  assert.equal(one.status, 200);
  assert.equal(one.json.pricing.standard, 950);
  assert.equal(one.json.active, false);
  assert.equal((await call(products, 'GET', '/api/products')).json.some(p => p.id === 'sticker-sheet'), false);

  const many = await call(products, 'PUT', '/api/products', { headers: auth, body: { updates: [{ id: 'sticker-sheet', sort: 7 }, { id: 'artwork', sort: 8 }, { id: 'missing-product', sort: 1 }] } });
  assert.equal(many.status, 200);
  assert.equal(many.json.updated, 2);
  assert.equal(db.products.find(p => p.id === 'artwork').sort, 8);
  assert.deepEqual(many.json.missing, ["missing-product"]);

  assert.equal((await call(products, 'PUT', '/api/products?id=missing-product', { headers: auth, body: { name: 'Y' } })).status, 404);
  assert.equal((await call(products, 'PUT', '/api/products?id=sticker-sheet', { headers: auth, body: { nope: 1 } })).status, 400);
  assert.equal((await call(products, 'POST', '/api/products', { headers: auth, body: { name: 'No price' } })).status, 400);

  assert.equal((await call(products, 'DELETE', '/api/products?id=sticker-sheet', { headers: auth })).json.ok, true);
  assert.equal(db.products.some(p => p.id === 'sticker-sheet'), false);
  assert.equal((await call(products, 'DELETE', '/api/products?id=sticker-sheet', { headers: auth })).status, 404);
  assert.equal((await call(products, 'DELETE', '/api/products?id=a%26b', { headers: auth })).status, 400);
});

test('logos and testimonials get a numbered id from the database', async t => {
  await setup(t);
  const auth = adminToken(makeToken);
  const logo = await call(logos, 'POST', '/api/logos', { headers: auth, body: { name: 'Acme Studio' } });
  assert.equal(logo.status, 201);
  assert.equal(Number.isInteger(logo.json.id), true);
  assert.equal((await call(logos, 'PUT', `/api/logos?id=${logo.json.id}`, { headers: auth, body: { link: 'https://acme.example' } })).json.link, 'https://acme.example');
  assert.equal((await call(logos, 'PUT', '/api/logos?id=not-a-number', { headers: auth, body: { name: 'x' } })).status, 400);

  const quote_ = await call(testimonials, 'POST', '/api/testimonials', { headers: auth, body: { quote: 'Lovely.', author: 'Acme', rating: 9 } });
  assert.equal(quote_.status, 201);
  assert.equal(quote_.json.rating, 5); // clamped to the 1–5 range
  for (const [handler, id] of [[logos, logo.json.id], [testimonials, quote_.json.id]]) {
    assert.equal((await call(handler, 'DELETE', `/api/${handler === logos ? 'logos' : 'testimonials'}?id=${id}`, { headers: auth })).status, 200);
  }
});

test('projects and services follow the same rules with their own fields', async t => {
  await setup(t);
  const auth = adminToken(makeToken);
  const project = await call(projects, 'POST', '/api/projects', {
    headers: auth, body: { title: 'Harbor Café', category: 'branding', tags: ['identity', 'menu'], image_url: '/images/harbor.jpg' },
  });
  assert.equal(project.status, 201);
  assert.equal(project.json.id, 'harbor-cafe');
  assert.deepEqual(project.json.tags, ['identity', 'menu']);
  assert.equal((await call(projects, 'POST', '/api/projects', { headers: auth, body: { title: 'Bad Link', link: 'javascript:alert(1)' } })).json.link, null);

  const svc = await call(services, 'POST', '/api/services', { headers: auth, body: { title: 'Podcast Editing', icon: 'film', features: ['Editing', 'Mixing'], link: '/contact' } });
  assert.equal(svc.status, 201);
  assert.equal(svc.json.icon, 'film');
  // an unknown icon falls back to the default rather than being stored
  assert.equal((await call(services, 'POST', '/api/services', { headers: auth, body: { title: 'Odd', icon: 'not-an-icon' } })).json.icon, 'compass');
});

test('POST /api/orders: a package is priced on the server from the catalogue', async t => {
  const { db } = await setup(t);
  const items = [{ productId: 'paper-card', qty: 2 }, { productId: 'digital-card', qty: 1 }, { productId: 'web-upload', qty: 50 }];
  // a customer cannot send a price: extra fields are ignored
  const sent = items.map(i => ({ ...i, unitPrice: 1, total: 1 }));
  const r = await call(orders, 'POST', '/api/orders', { body: { name: 'Buyer', email: 'buyer@example.com', items: sent, total: 3, currency: 'USD', message: 'Soon please' } });
  assert.equal(r.status, 201);
  assert.equal(r.json.ok, true);
  const expected = quote(items, new Map(db.products.filter(p => p.active !== false).map(p => [p.id, p])), { packageMinQty: 2 });
  assert.equal(expected.ok, true);
  const stored = db.orders.find(o => o.id === r.json.id);
  assert.equal(stored.total, expected.total);
  assert.deepEqual(stored.items.map(l => [l.productId, l.qty, l.unitPrice, l.total]), expected.lines.map(l => [l.productId, l.qty, l.unitPrice, l.total]));
  assert.equal(stored.kind, 'package');
  assert.equal(stored.currency, 'LKR');
  assert.equal(stored.display_currency, 'USD');
  assert.equal(stored.status, 'new');
  assert.equal(stored.message, 'Soon please');
  // 53 items: Package & Save rates for every product that has one
  const size50 = db.products.find(p => p.id === 'web-upload').pricing.tiers.find(t => t.items === 50);
  assert.equal(expected.total, 1850 * 2 + 4250 + size50.packageRate);
  assert.equal(expected.packageMode, true);
});

test('POST /api/orders: validation and the contact form', async t => {
  const { db } = await setup(t);
  assert.equal((await call(orders, 'POST', '/api/orders', { body: { email: 'a@b.co' } })).status, 400);
  assert.equal((await call(orders, 'POST', '/api/orders', { body: { name: 'A', email: 'not-an-email' } })).status, 400);
  assert.equal((await call(orders, 'POST', '/api/orders', { body: { name: 'A', email: 'a@b.co', items: [] } })).json.error, 'Your package is empty.');
  assert.equal((await call(orders, 'POST', '/api/orders', { body: { name: 'A', email: 'a@b.co', items: [{ productId: 'gone', qty: 1 }] } })).status, 400);
  // a filled honeypot field is a bot: answered politely, nothing stored
  const before = db.orders.length;
  assert.equal((await call(orders, 'POST', '/api/orders', { body: { name: 'Bot', email: 'bot@x.co', website: 'http://spam' } })).status, 201);
  assert.equal(db.orders.length, before);

  const contact = await call(orders, 'POST', '/api/orders', { body: { name: 'Sender', email: 's@x.co', kind: 'contact', message: 'Hello' } });
  assert.equal(contact.status, 201);
  assert.equal(db.orders.find(o => o.id === contact.json.id).kind, 'contact');
  assert.equal(db.orders.find(o => o.id === contact.json.id).total, 0);
});

test('POST /api/orders: a closed store refuses new packages', async t => {
  await setup(t);
  const auth = adminToken(makeToken);
  assert.equal((await call(configRoute, 'PUT', '/api/config', { headers: auth, body: { value: { storeOpen: false } } })).status, 200);
  const r = await call(orders, 'POST', '/api/orders', { body: { name: 'Buyer', email: 'b@x.co', items: [{ productId: 'paper-card', qty: 1 }] } });
  assert.equal(r.status, 400);
  assert.equal(r.json.storeClosed, true);
});

test('admin orders: list and change status', async t => {
  await setup(t);
  const auth = adminToken(makeToken);
  const made = await call(orders, 'POST', '/api/orders', { body: { name: 'Buyer', email: 'b@x.co', items: [{ productId: 'paper-card', qty: 1 }] } });
  const list = await call(orders, 'GET', '/api/orders?limit=5', { headers: auth });
  assert.equal(list.status, 200);
  assert.equal(list.json[0].id, made.json.id); // newest first
  const changed = await call(orders, 'PUT', `/api/orders?id=${made.json.id}&status=won`, { headers: auth });
  assert.equal(changed.json.status, 'won');
  assert.equal((await call(orders, 'PUT', `/api/orders?id=${made.json.id}&status=whatever`, { headers: auth })).status, 400);
  assert.equal((await call(orders, 'PUT', '/api/orders?id=abc&status=won', { headers: auth })).status, 400);
  assert.equal((await call(orders, 'PUT', `/api/orders?id=${crypto.randomUUID()}&status=won`, { headers: auth })).status, 404);
});

test('PUT /api/config: partial updates keep the other settings', async t => {
  const { db } = await setup(t);
  const auth = adminToken(makeToken);
  const first = await call(configRoute, 'PUT', '/api/config', { headers: auth, body: { value: { contactEmail: 'new@example.com', pagesVisible: { portfolio: true } } } });
  assert.equal(first.json.value.contactEmail, 'new@example.com');
  assert.equal(first.json.value.pagesVisible.portfolio, true);
  const second = await call(configRoute, 'PUT', '/api/config', { headers: auth, body: { value: { usdRate: 310, pagesVisible: { contact: false } } } });
  assert.equal(second.json.value.contactEmail, 'new@example.com'); // kept
  assert.equal(second.json.value.pagesVisible.portfolio, true);   // kept
  assert.equal(second.json.value.pagesVisible.contact, false);
  assert.equal(second.json.value.pagesVisible.index, true);
  assert.equal(db.site_config[0].value.usdRate, 310);
  const pub = await call(configRoute, 'GET', '/api/config');
  assert.equal(pub.json.usdRate, 310);
  assert.equal((await call(configRoute, 'PUT', '/api/config', { headers: auth, body: { value: { unknown: 1 } } })).status, 400);
  assert.equal((await call(configRoute, 'PUT', '/api/config', { headers: auth, body: { value: [1] } })).status, 400);
});

test('POST /api/admin-login: right password, wrong password, rate limit', async t => {
  const { db, password } = await setup(t);
  assert.equal((await call(login, 'POST', '/api/admin-login', { body: {} })).status, 400);
  const wrong = await call(login, 'POST', '/api/admin-login', { body: { password: 'wrong' }, headers: { 'x-forwarded-for': '203.0.113.5' } });
  assert.equal(wrong.status, 401);
  assert.match(wrong.json.error, /2 attempts/);
  await call(login, 'POST', '/api/admin-login', { body: { password: 'wrong' }, headers: { 'x-forwarded-for': '203.0.113.5' } });
  assert.equal(db.login_attempts.length, 2);
  // other networks are not affected
  const ok = await call(login, 'POST', '/api/admin-login', { body: { password } });
  assert.equal(ok.status, 200);
  assert.equal(verifyToken(ok.json.token), true);
  assert.equal(ok.json.expiresInHours, 12);
  // third failure blocks that network for 12 hours, even with the right password
  const blocked = await call(login, 'POST', '/api/admin-login', { body: { password: 'wrong' }, headers: { 'x-forwarded-for': '203.0.113.5' } });
  assert.equal(blocked.status, 401);
  const limited = await call(login, 'POST', '/api/admin-login', { body: { password }, headers: { 'x-forwarded-for': '203.0.113.5' } });
  assert.equal(limited.status, 429);
  assert.equal(limited.json.retryAfterSeconds > 43000, true);
});

test('POST /api/admin-login without ADMIN_PASSWORD says so', async t => {
  const { password } = await setup(t);
  process.env.ADMIN_PASSWORD = '';
  try {
    const r = await call(login, 'POST', '/api/admin-login', { body: { password } });
    assert.equal(r.status, 500);
    assert.match(r.json.error, /ADMIN_PASSWORD/);
  } finally { process.env.ADMIN_PASSWORD = password; }
});

test('GET /api/admin: everything the panel needs in one response', async t => {
  const { db } = await setup(t);
  const r = await call(admin, 'GET', '/api/admin', { headers: adminToken(makeToken) });
  assert.equal(r.status, 200);
  for (const key of ['products', 'services', 'projects', 'logos', 'testimonials', 'config', 'orders', 'stats', 'health']) assert.notEqual(r.json[key], undefined, key);
  assert.equal(r.json.products.length, db.products.length);
  assert.equal(r.json.logos.length, db.client_logos.length);
  assert.equal(r.json.projects.length, db.portfolio_projects.length);
  assert.deepEqual(r.json.health, {
    env: { supabaseUrl: true, anonKey: true, serviceRoleKey: true, adminPassword: true },
    database: 'ok', serving: 'db',
  });
  // the response never carries the secrets themselves
  assert.equal(JSON.stringify(r.json).includes(process.env.SUPABASE_SERVICE_ROLE_KEY), false);
});

test('GET /api/stats and POST /api/stats: dashboard figures and page views', async t => {
  const { db } = await setup(t);
  const auth = adminToken(makeToken);
  for (const page of ['index', 'index', 'store', 'not-a-page<script>']) {
    await call(stats, 'POST', '/api/stats', { body: { page, visitorId: 'v1', referrer: 'https://google.com/' } });
  }
  assert.equal((await call(stats, 'POST', '/api/stats', { body: {} })).status, 400);
  assert.equal(db.page_views.length, 3);
  const s = await call(stats, 'GET', '/api/stats', { headers: auth });
  assert.equal(s.json.totalViews, 3);
  assert.equal(s.json.uniqueVisitors, 1);
  assert.equal(s.json.viewsToday, 3);
  assert.equal(s.json.topReferrers[0].referrer, 'google.com');
  assert.equal(s.json.productsTotal, db.products.length);
  assert.equal(Array.isArray(s.json.daily) && s.json.daily.length > 0, true);
});

test('GET /sitemap.xml lists the visible pages only', async t => {
  await setup(t);
  const xml = await call(sitemap, 'GET', '/sitemap.xml', { headers: { host: 'example.test' } });
  assert.equal(xml.status, 200);
  assert.match(xml.headers['content-type'], /xml/);
  const urls = [...xml.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.equal(urls.length, 6); // the portfolio page is switched off by default
  assert.equal(urls.includes('https://example.test/portfolio'), false);
  assert.equal(urls.includes('https://example.test/store'), true);
  assert.equal((await call(sitemap, 'POST', '/sitemap.xml')).status, 405);
});

test('on(): errors become JSON answers; a 4xx message is shown, a 5xx is not', async t => {
  await setup(t);
  const fail4xx = on(() => { throw new HttpError(400, 'visible'); });
  assert.deepEqual((await call(fail4xx, 'GET', '/x')).json, { error: 'visible' });
  const crash = on(() => { throw new Error('secret internal detail'); });
  const r = await call(crash, 'GET', '/x');
  assert.equal(r.status, 500);
  assert.equal(r.json.error.includes('secret'), false);
  const badMethod = on((req, res) => { if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); res.statusCode = 405; return res.end(); } res.end('ok'); });
  assert.equal((await call(badMethod, 'POST', '/x')).status, 405);
});

test('a route rejects an entity it does not know', () => {
  assert.throws(() => crudRoute('nope'), /unknown entity/);
  assert.equal(typeof createRow(ENTITIES.products, { name: 'x', pricing: { kind: 'flat', standard: 1 } }), 'object');
});

test('the data snapshot is shared: one load serves many reads', async t => {
  const { requests } = await setup(t);
  await getSnapshot();
  const seen = requests.length;
  await getSnapshot();
  await getSnapshot();
  assert.equal(requests.length, seen); // fresh: no database request
  dataChanged();
  await getSnapshot();
  assert.equal(requests.length > seen, true); // invalidated: reloaded
});
