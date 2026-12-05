// A tiny in-memory stand-in for the Supabase REST (PostgREST) API.
// Used by `npm run dev` and `npm test` when no real Supabase project is
// configured. It implements only what this project's server code calls:
// eq / gte / in filters, order, limit, column selection, insert, update,
// delete, merge-duplicates upserts and the public read policies (RLS).
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

const TABLES = [
  'site_config', 'products', 'orders', 'page_views', 'portfolio_projects',
  'client_logos', 'testimonials', 'login_attempts', 'services',
];
const PK = {
  site_config: 'key', products: 'id', orders: 'id', page_views: 'id',
  portfolio_projects: 'id', client_logos: 'id', testimonials: 'id', login_attempts: 'id',
  services: 'id',
};

// ---- seed parsing: read the INSERT statements out of supabase/seed.sql ----
function splitTuple(body) {
  const out = [];
  let cur = '', quoted = false, depth = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === "'" && body[i + 1] === "'") { cur += "'"; i++; continue; }
      if (c === "'") { quoted = false; continue; }
      cur += c;
    } else if (c === "'") quoted = true;
    else if (c === '(') { depth++; cur += c; }
    else if (c === ')') { depth--; cur += c; }
    else if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map(v => {
    if (v.startsWith("'")) return v.slice(1);
    if (v === 'null') return null;
    if (v.endsWith('::jsonb')) return JSON.parse(v.replace(/::jsonb$/, ''));
    if (v.endsWith('::numeric')) return Number(v.replace(/::numeric$/, ''));
    return Number.isFinite(Number(v)) && v !== '' ? Number(v) : v;
  });
}

export function seedFromSql(file = join(HERE, '..', 'supabase', 'seed.sql')) {
  const sql = readFileSync(file, 'utf8');
  const db = Object.fromEntries(TABLES.map(t => [t, []]));
  const counters = {};
  // statements are split on 'insert into' so inserts without an
  // 'on conflict' clause (testimonials, services) are parsed too
  const stmts = sql.split(/(?=insert into )/i).filter(x => /^insert into/i.test(x.trim()));
  for (let stmt of stmts) {
    // cut the statement at its first unquoted semicolon (rest of the file is not part of it)
    let q = false;
    for (let i = 0; i < stmt.length; i++) {
      const c = stmt[i];
      if (c === "'") {
        if (stmt[i + 1] === "'") { i++; continue; }
        q = !q;
      } else if (c === ';' && !q) { stmt = stmt.slice(0, i + 1); break; }
    }
    const body = stmt.replace(/^insert into \w+\s*\([^)]*\)\s*values\s*/i, '').replace(/\s*on conflict[\s\S]*$/i, '').replace(/;\s*$/, '');
    const head = stmt.match(/^insert into (\w+)\s*\(([^)]*)\)\s*values/i);
    if (!head) continue;
    const table = head[1];
    const cols = head[2].split(',').map(s => s.trim());
    const tuples = [];
    let start = -1, depth = 0, quoted = false;
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === "'" ) {
        if (quoted && body[i + 1] === "'") { i++; continue; }
        quoted = !quoted;
      }
      if (quoted) continue;
      if (c === '(') { if (depth === 0) start = i; depth++; }
      else if (c === ')') { depth--; if (depth === 0) tuples.push(body.slice(start + 1, i)); }
    }
    for (const t of tuples) {
      const values = splitTuple(t);
      const row = {};
      cols.forEach((c, i) => { row[c] = values[i]; });
      if (!row[PK[table]] && PK[table] !== 'key') {
        counters[table] = (counters[table] || 0) + 1;
        row[PK[table]] = counters[table];
      }
      if (table === 'orders') row.id = crypto.randomUUID();
      // column defaults from schema.sql: active boolean not null default true
      if (['products', 'services', 'portfolio_projects', 'client_logos', 'testimonials'].includes(table) && row.active == null) row.active = true;
      // tags is jsonb: PostgREST returns it parsed
      if (table === 'services' && typeof row.features === 'string') {
        try { row.features = JSON.parse(row.features); } catch { row.features = []; }
      }
      if (table === 'portfolio_projects' && typeof row.tags === 'string') {
        try { row.tags = JSON.parse(row.tags); } catch { row.tags = []; }
      }
      row.created_at = new Date().toISOString();
      db[table].push(row);
    }
  }
  // the seed file also carries an `update site_config set value = value || '{…}'`
  const upd = sql.match(/update site_config set value = value \|\| '(\{[\s\S]*?\})'::jsonb/);
  if (upd) {
    const row = db.site_config.find(r => r.key === 'site');
    if (row) row.value = { ...row.value, ...JSON.parse(upd[1]) };
  }
  return db;
}

// PostgREST filters look like `?id=eq.value` — the operator sits in the value.
// Anything else (select, order, limit…) is a query parameter, not a filter.
const NOT_A_FILTER = new Set(['select', 'order', 'limit', 'offset', 'on_conflict']);
function parseFilters(params) {
  const out = [];
  for (const [col, raw] of params) {
    if (NOT_A_FILTER.has(col)) continue;
    const i = raw.indexOf('.');
    if (i < 0) continue;
    out.push({ col, op: raw.slice(0, i), value: raw.slice(i + 1) });
  }
  return out;
}

// PostgREST compares the JSON text form, so booleans arrive as 'true'/'false'
// and null never matches `eq`.
function match(row, filters) {
  return filters.every(({ col, op, value }) => {
    const v = row[col];
    switch (op) {
      case 'eq': return v != null && (typeof v === 'boolean' ? String(v) === value : String(v) === value);
      case 'neq': return v == null || String(v) !== value;
      case 'gte': return v != null && String(v) >= value;
      case 'lte': return v != null && String(v) <= value;
      case 'in': return v != null && value.replace(/^\(|\)$/g, '').split(',').includes(String(v));
      default: return true;
    }
  });
}

function views(db) {
  const day = d => d.slice(0, 10);
  const views_daily = new Map();
  for (const v of db.page_views) {
    const k = day(v.created_at);
    const e = views_daily.get(k) || { day: k + 'T00:00:00+00:00', views: 0, visitors: new Set() };
    e.views++; e.visitors.add(v.visitor_id);
    views_daily.set(k, e);
  }
  const top = new Map();
  for (const v of db.page_views) {
    const e = top.get(v.page) || { page: v.page, views: 0, visitors: new Set() };
    e.views++; e.visitors.add(v.visitor_id);
    top.set(v.page, e);
  }
  return {
    v_views_daily: [...views_daily.values()].map(e => ({ ...e, visitors: e.visitors.size })).sort((a, b) => b.day.localeCompare(a.day)),
    v_top_pages: [...top.values()].map(e => ({ ...e, visitors: e.visitors.size })).sort((a, b) => b.views - a.views),
  };
}

// Public (anon key) read policies from supabase/schema.sql
function publicCanRead(table, row) {
  if (table === 'site_config') return true;
  if (['products', 'services', 'portfolio_projects', 'client_logos', 'testimonials'].includes(table)) return row.active !== false;
  return false;
}

export async function startMockSupabase({ log = () => {} } = {}) {
  const db = seedFromSql();
  const requests = [];
  const ANON = 'mock-anon-key';
  const SERVICE = 'mock-service-role-key';

  const server = http.createServer((req, res) => {
    const reply = (status, body) => {
      if (body === null || body === undefined) { res.writeHead(status); res.end(); return; }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://mock');
      const table = decodeURIComponent(url.pathname.replace('/rest/v1/', ''));
      requests.push(`${req.method} ${req.url}`);
      const key = req.headers.apikey;
      const prefer = req.headers.prefer || '';
      let body = null;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (raw) { try { body = JSON.parse(raw); } catch { return reply(400, { message: 'invalid JSON' }); } }

      if (table.startsWith('v_')) {
        const v = views(db)[table];
        if (!v) return reply(404, { code: '42P01', message: `relation "${table}" does not exist` });
        let rows = v;
        const limit = Number(url.searchParams.get('limit'));
        if (limit) rows = rows.slice(0, limit);
        return reply(200, rows);
      }
      if (!TABLES.includes(table) || !(table in db)) {
        return reply(404, { code: '42P01', message: `relation "${table}" does not exist` });
      }

      const filters = parseFilters(url.searchParams);
      const found = db[table].filter(r => match(r, filters));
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
        if (key !== SERVICE && !(req.method === 'POST' && ['orders', 'page_views'].includes(table))) {
          return reply(401, { code: '42501', message: 'permission denied for table ' + table });
        }
        if (req.method === 'POST') {
          const incoming = (Array.isArray(body) ? body : [body]).filter(Boolean);
          if (key === ANON && table === 'products') return reply(401, { code: '42501', message: 'permission denied' });
          const inserted = [];
          for (const r of incoming) {
            const pk = PK[table];
            let existing = null;
            if (pk && r[pk] != null) existing = db[table].find(x => String(x[pk]) === String(r[pk]));
            if (existing) {
              if (/resolution=merge-duplicates/.test(prefer)) Object.assign(existing, r);
              else if (/resolution=ignore-duplicates/.test(prefer)) { inserted.push(existing); continue; }
              else return reply(409, { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` });
              inserted.push(existing);
            } else {
              const row = { ...r };
              if (table === 'orders' && !row.id) row.id = crypto.randomUUID();
              if (pk && row[pk] == null && pk !== 'key') row[pk] = (db[table].reduce((m, x) => Math.max(m, Number(x[pk]) || 0), 0) + 1);
              row.created_at = row.created_at || new Date().toISOString();
              db[table].push(row);
              inserted.push(row);
            }
          }
          if (/return=minimal/.test(prefer)) return reply(201, null);
          return reply(201, inserted);
        }
        if (req.method === 'PATCH') {
          const payload = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
          for (const r of found) Object.assign(r, payload);
          if (/return=representation/.test(prefer)) return reply(200, project(found));
          return reply(204, null);
        }
        if (req.method === 'DELETE') {
          db[table] = db[table].filter(r => !found.includes(r));
          if (/return=representation/.test(prefer)) return reply(200, project(found));
          return reply(204, null);
        }
        return reply(405, { message: 'method not allowed' });
      } catch (e) {
        return reply(500, { message: String(e && e.message) });
      }
    });
  });

  function sortRows(rows, order) {
    const specs = order.split(',').map(s => { const [c, dir] = s.split('.'); return { c, dir }; });
    return [...rows].sort((a, b) => {
      for (const { c, dir } of specs) {
        const x = a[c], y = b[c];
        if (x === y) continue;
        const cmp = x == null ? -1 : y == null ? 1 : (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)));
        return (dir === 'desc' ? -cmp : cmp) || 0;
      }
      return 0;
    });
  }

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  log(`mock Supabase listening on http://127.0.0.1:${port}`);
  return {
    url: `http://127.0.0.1:${port}`,
    anonKey: ANON,
    serviceKey: SERVICE,
    db,
    requests,               // every request seen, handy for debugging
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
