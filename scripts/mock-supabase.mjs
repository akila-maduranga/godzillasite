// A small in-memory stand-in for the Supabase REST (PostgREST) API. Used by
// `npm run dev` and the tests when no real Supabase project is configured.
// It implements what this project's server code calls — eq / gte / in
// filters, order, limit, column selection, insert, update, delete,
// merge-duplicates upserts, the statistics views and the public read
// policies (RLS) — and applies the column defaults of supabase/schema.sql
// to every inserted row, as Postgres would.
import http from 'node:http';
import { PRIMARY_KEY, TABLES, applyDefaults, readSeed } from './seed-parse.mjs';

// PostgREST filters look like `?id=eq.value` — the operator sits in the value.
const PARAMS = new Set(['select', 'order', 'limit', 'offset', 'on_conflict']);

function match(row, params) {
  for (const [col, raw] of params) {
    if (PARAMS.has(col)) continue;
    const i = raw.indexOf('.');
    if (i < 0) continue;
    const op = raw.slice(0, i), value = raw.slice(i + 1);
    const v = row[col];
    // PostgREST compares text, so booleans arrive as 'true' / 'false'
    const text = v == null ? null : String(v);
    if (op === 'eq' && !(text !== null && text === value)) return false;
    if (op === 'neq' && !(text === null || text !== value)) return false;
    if (op === 'gte' && !(text !== null && text >= value)) return false;
    if (op === 'lte' && !(text !== null && text <= value)) return false;
    if (op === 'in' && !(text !== null && value.replace(/^\(|\)$/g, '').split(',').includes(text))) return false;
  }
  return true;
}

function sortRows(rows, order) {
  const specs = order.split(',').map(s => { const [c, dir] = s.split('.'); return { c, dir }; });
  return [...rows].sort((a, b) => {
    for (const { c, dir } of specs) {
      const x = a[c], y = b[c];
      if (x === y) continue;
      const cmp = x == null ? -1 : y == null ? 1 : typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      if (cmp) return dir === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
}

// the statistics views of supabase/schema.sql
function views(db) {
  const daily = new Map(), pages = new Map(), products = new Map(), ordersDaily = new Map();
  for (const v of db.page_views) {
    const day = v.created_at.slice(0, 10);
    const d = daily.get(day) || { day: day + 'T00:00:00+00:00', views: 0, visitors: new Set() };
    d.views++; d.visitors.add(v.visitor_id); daily.set(day, d);
    const p = pages.get(v.page) || { page: v.page, views: 0, visitors: new Set() };
    p.views++; p.visitors.add(v.visitor_id); pages.set(v.page, p);
  }
  for (const o of db.orders) {
    const day = o.created_at.slice(0, 10);
    const d = ordersDaily.get(day) || { day: day + 'T00:00:00+00:00', orders: 0, revenue: 0 };
    d.orders++; if (o.status !== 'archived') d.revenue += Number(o.total) || 0; ordersDaily.set(day, d);
    for (const item of o.items || []) {
      const p = products.get(item.name) || { product: item.name, times_ordered: 0, revenue: 0 };
      p.times_ordered++; p.revenue += Number(item.total) || 0; products.set(item.name, p);
    }
  }
  const count = (map, order) => [...map.values()].map(e => ({ ...e, visitors: e.visitors ? e.visitors.size : undefined })).sort(order);
  return {
    v_views_daily: count(daily, (a, b) => b.day.localeCompare(a.day)),
    v_top_pages: count(pages, (a, b) => b.views - a.views),
    v_orders_daily: [...ordersDaily.values()].sort((a, b) => b.day.localeCompare(a.day)),
    v_top_products: [...products.values()].sort((a, b) => b.revenue - a.revenue),
  };
}

// public (anon key) read policies from supabase/schema.sql
const PUBLIC_TABLES = ['products', 'services', 'portfolio_projects', 'client_logos', 'testimonials'];
const PUBLIC_INSERT = ['orders', 'page_views'];
const publicCanRead = (table, row) => table === 'site_config' || (PUBLIC_TABLES.includes(table) && row.active !== false);

export async function startMockSupabase({ log = () => {} } = {}) {
  const db = readSeed();
  const requests = [];        // every request seen, handy for debugging and tests
  const ANON = 'mock-anon-key', SERVICE = 'mock-service-role-key';
  let down = false;           // simulate an unreachable database

  const server = http.createServer((req, res) => {
    const reply = (status, body) => {
      if (body == null) { res.writeHead(status); res.end(); return; }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://mock');
      const table = decodeURIComponent(url.pathname.replace('/rest/v1/', ''));
      requests.push(`${req.method} ${url.pathname}${url.search}`);
      if (down) return reply(503, { message: 'Service Unavailable' });

      const key = req.headers.apikey;
      const prefer = req.headers.prefer || '';
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      if (raw) { try { body = JSON.parse(raw); } catch { return reply(400, { message: 'invalid JSON' }); } }

      if (table.startsWith('v_')) {
        const view = views(db)[table];
        if (!view) return reply(404, { code: '42P01', message: `relation "${table}" does not exist` });
        const limit = Number(url.searchParams.get('limit'));
        return reply(200, limit ? view.slice(0, limit) : view);
      }
      if (!TABLES.includes(table)) return reply(404, { code: '42P01', message: `relation "${table}" does not exist` });

      const params = [...url.searchParams];
      const found = db[table].filter(r => match(r, params));
      const select = url.searchParams.get('select');
      const project = rows => (select && select !== '*' ? rows.map(r => Object.fromEntries(select.split(',').map(c => [c.trim(), r[c.trim()]]))) : rows);

      try {
        if (req.method === 'GET') {
          // anon requests go through the public read policies (RLS)
          let rows = key === ANON ? found.filter(r => publicCanRead(table, r)) : found;
          const order = url.searchParams.get('order');
          if (order) rows = sortRows(rows, order);
          const limit = Number(url.searchParams.get('limit'));
          if (limit) rows = rows.slice(0, limit);
          return reply(200, project(rows));
        }
        // writes need the service key, except the two public insert policies
        if (key !== SERVICE && !(req.method === 'POST' && PUBLIC_INSERT.includes(table))) {
          return reply(401, { code: '42501', message: 'permission denied for table ' + table });
        }
        if (req.method === 'POST') {
          const pk = PRIMARY_KEY[table];
          const written = [];
          for (const r of (Array.isArray(body) ? body : [body]).filter(Boolean)) {
            const existing = db[table].find(x => String(x[pk]) === String(r[pk]));
            if (existing) {
              if (/resolution=merge-duplicates/.test(prefer)) { Object.assign(existing, r); existing.updated_at = new Date().toISOString(); }
              else if (!/resolution=ignore-duplicates/.test(prefer)) return reply(409, { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` });
              written.push(existing);
              continue;
            }
            const row = applyDefaults(table, { ...r }); // column defaults, as Postgres applies them
            if (row[pk] == null) row[pk] = table === 'orders' ? crypto.randomUUID() : db[table].reduce((m, x) => Math.max(m, Number(x[pk]) || 0), 0) + 1;
            db[table].push(row);
            written.push(row);
          }
          return reply(/return=minimal/.test(prefer) ? 201 : 201, /return=minimal/.test(prefer) ? null : written);
        }
        if (req.method === 'PATCH') {
          const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
          for (const r of found) { Object.assign(r, payload); r.updated_at = new Date().toISOString(); }
          return /return=representation/.test(prefer) ? reply(200, project(found)) : reply(204, null);
        }
        if (req.method === 'DELETE') {
          db[table] = db[table].filter(r => !found.includes(r));
          return /return=representation/.test(prefer) ? reply(200, project(found)) : reply(204, null);
        }
        return reply(405, { message: 'method not allowed' });
      } catch (e) {
        return reply(500, { message: String(e && e.message) });
      }
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  log(`mock Supabase listening on http://127.0.0.1:${port}`);
  return {
    url: `http://127.0.0.1:${port}`,
    anonKey: ANON,
    serviceKey: SERVICE,
    db,
    requests,
    setDown: value => { down = Boolean(value); },
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
