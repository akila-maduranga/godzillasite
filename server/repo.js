// Data access. Every database read and write of the site goes through this
// module; the routes contain no PostgREST paths.
//
// Public data (site config, listed products, services, portfolio) is kept in
// a process-wide snapshot: fetched at most once per 30 s per warm instance,
// refreshed in the background when stale, and replaced by the seed catalogue
// that ships with the deploy when the database cannot be reached — so the
// public site keeps working during a database outage.
import { supa } from './db.js';
import { createSnapshot } from './cache.js';
import { withDefaults } from './config.js';
import { HttpError } from './http.js';
import { ENTITIES } from './schema.js';
import { clean, eqNum, eqStr } from './inputs.js';
import { ORDER_STATUSES, PAGE_KEYS } from '../shared/catalog.js';
import { SEED_DATA } from './seed-data.generated.js';

const FAST = { role: 'anon', timeoutMs: 4000 };
const listed = 'active=eq.true&order=sort.asc,id.asc';

// ---- public snapshot ----
async function loadPublic() {
  const [config, products, services, projects, logos, testimonials] = await Promise.allSettled([
    supa('site_config?key=eq.site&select=value', FAST),
    supa(`products?select=id,category,name,tagline,note,icon,pricing&active=eq.true&order=sort.asc,name.asc`, FAST),
    supa(`services?select=id,icon,title,description,features,link&${listed}`, FAST),
    supa(`portfolio_projects?select=*&${listed}`, FAST),
    supa(`client_logos?select=*&${listed}`, FAST),
    supa(`testimonials?select=*&${listed}`, FAST),
  ]);
  // An unreachable database is an outage (DbError 502): let the snapshot
  // serve its last good data or the bundled catalogue and flag it as
  // degraded. A single missing table (404) is not — only that part falls back.
  if (config.status === 'rejected' && config.reason && config.reason.status === 502) throw config.reason;
  // a request that failed falls back to the bundled copy of that part
  const part = (r, fallback) => (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value : fallback);
  const activeOnly = rows => rows.filter(r => r.active !== false);
  return {
    config: withDefaults(config.status === 'fulfilled' && config.value && config.value[0] ? config.value[0].value : null),
    products: part(products, activeOnly(SEED_DATA.products)),
    services: part(services, activeOnly(SEED_DATA.services)),
    portfolio: {
      projects: part(projects, activeOnly(SEED_DATA.portfolio_projects)),
      logos: part(logos, activeOnly(SEED_DATA.client_logos)),
      testimonials: part(testimonials, activeOnly(SEED_DATA.testimonials)),
    },
  };
}

const snapshot = createSnapshot({ load: loadPublic, fallback: () => ({
  config: withDefaults(null),
  products: SEED_DATA.products.filter(p => p.active !== false),
  services: SEED_DATA.services.filter(s => s.active !== false),
  portfolio: {
    projects: SEED_DATA.portfolio_projects.filter(p => p.active !== false),
    logos: SEED_DATA.client_logos.filter(l => l.active !== false),
    testimonials: SEED_DATA.testimonials.filter(t => t.active !== false),
  },
}) });

// Resolves to { config, products, services, portfolio, source, degraded }.
// source is 'db' or 'seed'; degraded is true while the database is unreachable.
export const getSnapshot = () => snapshot.get();
export const peekSnapshot = () => snapshot.peek();
export const snapshotRevision = () => snapshot.revision;
// call after every admin write
export const dataChanged = () => snapshot.invalidate();

// The products an order may contain: the listed catalogue the customer saw.
export function catalogueById(products) {
  const map = new Map();
  for (const p of products || []) map.set(p.id, p);
  return map;
}

// ---- admin: full lists including unlisted rows ----
export async function listEntity(name) {
  const def = ENTITIES[name];
  const rows = await supa(`${def.table}?select=*&order=${def.order}`);
  return Array.isArray(rows) ? rows : [];
}

// ---- admin: generic create / update / delete ----
function notFound(def) {
  throw new HttpError(404, `That ${def.label} no longer exists.`);
}

export async function createEntity(name, row) {
  const def = ENTITIES[name];
  let rows;
  try {
    rows = await supa(def.table, { method: 'POST', body: [row] });
  } catch (e) {
    if (e.status === 409) throw new HttpError(409, `A ${def.label} with that id already exists.`);
    throw e;
  }
  dataChanged();
  return rows && rows[0];
}

// keyFilter: the PostgREST filter for one row, or null when the key is invalid
export function keyFilter(name, rawKey) {
  const def = ENTITIES[name];
  return def.numericKey ? eqNum(rawKey) : eqStr(rawKey);
}

export async function updateEntity(name, keyFilter, fields) {
  const def = ENTITIES[name];
  const rows = await supa(`${def.table}?${keyFilter}`, { method: 'PATCH', body: fields });
  if (!Array.isArray(rows) || !rows.length) notFound(def);
  dataChanged();
  return rows[0];
}

export async function deleteEntity(name, keyFilter) {
  const def = ENTITIES[name];
  const rows = await supa(`${def.table}?${keyFilter}`, { method: 'DELETE' });
  if (!Array.isArray(rows) || !rows.length) notFound(def);
  dataChanged();
  return { ok: true };
}

// ---- site config (admin) ----
export async function readStoredConfig() {
  const rows = await supa('site_config?key=eq.site&select=value');
  return (Array.isArray(rows) && rows[0] && rows[0].value) || {};
}

export async function writeStoredConfig(value) {
  await supa('site_config', { method: 'POST', body: [{ key: 'site', value }], prefer: 'resolution=merge-duplicates,return=minimal' });
  dataChanged();
}

// ---- orders ----
export async function insertOrder(row) {
  const rows = await supa('orders', { method: 'POST', body: [row] });
  return rows && rows[0] ? rows[0].id : null;
}

export async function listOrders(limit) {
  const rows = await supa(`orders?select=*&order=created_at.desc&limit=${limit}`);
  return Array.isArray(rows) ? rows : [];
}

export async function setOrderStatus(id, status) {
  const rows = await supa(`orders?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
  if (!Array.isArray(rows) || !rows.length) throw new HttpError(404, 'That order no longer exists.');
  return rows[0];
}

// ---- analytics ----
export async function recordView({ page, referrer, visitorId, sessionId }) {
  await supa('page_views', {
    method: 'POST',
    prefer: 'return=minimal',
    body: [{ page, referrer, visitor_id: visitorId, session_id: sessionId }],
  });
}

// Dashboard figures for the admin panel. Every query degrades to an empty
// result, so a missing table never breaks the panel.
const soft = (path, dflt) => supa(path).catch(() => dflt);

export async function readStats() {
  const [viewRows, daily, topPages, topProducts, orders, products, services] = await Promise.all([
    soft('page_views?select=visitor_id,referrer,page,created_at&order=created_at.desc&limit=10000', []),
    soft('v_views_daily?limit=90', []),
    soft('v_top_pages?limit=8', []),
    soft('v_top_products?limit=8', []),
    soft('orders?select=*&order=created_at.desc&limit=1000', []),
    soft('products?select=id,active', []),
    soft('services?select=id,active', []),
  ]);
  const views = Array.isArray(viewRows) ? viewRows : [];
  const list = Array.isArray(orders) ? orders : [];
  const now = Date.now();

  // one pass over the page views: totals, referrers and the per-day series
  const visitorsToday = new Set();
  const referrers = new Map();
  const visitor = v => v.visitor_id || 'anon';
  let viewsToday = 0;
  for (const v of views) {
    const at = new Date(v.created_at).getTime();
    if (now - at < 24 * 3600 * 1000) viewsToday++;
    let host = 'direct';
    if (v.referrer) { try { host = new URL(v.referrer).hostname; } catch { host = 'other'; } }
    const r = referrers.get(host) || new Set();
    r.add(visitor(v));
    referrers.set(host, r);
    if (now - at < 24 * 3600 * 1000) visitorsToday.add(visitor(v));
  }
  const statusCounts = {};
  for (const o of list) statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
  const productsList = Array.isArray(products) ? products : [];
  const servicesList = Array.isArray(services) ? services : [];
  return {
    totalViews: views.length,
    uniqueVisitors: new Set(views.map(visitor)).size,
    viewsToday,
    visitorsToday: visitorsToday.size,
    ordersCount: list.length,
    newOrders: list.filter(o => o.status === 'new').length,
    wonOrders: list.filter(o => o.status === 'won').length,
    revenue: list.filter(o => o.status !== 'archived').reduce((s, o) => s + (Number(o.total) || 0), 0),
    lastOrder: list[0] || null,
    statusCounts,
    topReferrers: [...referrers.entries()].map(([referrer, set]) => ({ referrer, visitors: set.size })).sort((a, b) => b.visitors - a.visitors).slice(0, 8),
    productsTotal: productsList.length,
    productsActive: productsList.filter(p => p.active !== false).length,
    servicesTotal: servicesList.length,
    servicesActive: servicesList.filter(x => x.active !== false).length,
    daily: Array.isArray(daily) ? daily : [],
    topPages: Array.isArray(topPages) ? topPages : [],
    topProducts: Array.isArray(topProducts) ? topProducts : [],
    orders: list,
  };
}

// ---- admin login rate limit (3 failures block an IP for 12 hours) ----
export const LOGIN_BLOCK_MS = 12 * 3600 * 1000;
const ipFilter = ip => `login_attempts?ip=eq.${encodeURIComponent(clean(ip, 80))}`;

export async function recentLoginFailures(ip) {
  const since = new Date(Date.now() - LOGIN_BLOCK_MS).toISOString();
  const rows = await supa(`${ipFilter(ip)}&created_at=gte.${encodeURIComponent(since)}&select=created_at`);
  return Array.isArray(rows) ? rows : [];
}
export const recordLoginFailure = ip => supa('login_attempts', { method: 'POST', body: [{ ip: clean(ip, 80) }], prefer: 'return=minimal' });
export const clearLoginFailures = ip => supa(`${ipFilter(ip)}`, { method: 'DELETE', prefer: 'return=minimal' });

// ---- health (shown in the admin panel) ----
export async function checkDatabase() {
  try {
    await supa('site_config?select=key&limit=1', { timeoutMs: 5000 });
    return 'ok';
  } catch {
    return 'down';
  }
}

export { PAGE_KEYS, ORDER_STATUSES };
