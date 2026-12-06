// Reads the INSERT statements out of supabase/seed.sql into plain rows.
// The same parser feeds two things, so they can never disagree:
//   - scripts/build.mjs   -> the fallback catalogue bundled into the deploy
//   - scripts/mock-supabase.mjs -> the local development database
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SEED_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'supabase', 'seed.sql');

// Column defaults of supabase/schema.sql. The mock database applies them to
// rows inserted through the REST API, exactly as Postgres would.
export const COLUMN_DEFAULTS = {
  site_config: { updated_at: 'now' },
  products: { tagline: '', icon: 'Package', active: true, sort: 0, created_at: 'now', updated_at: 'now' },
  services: { icon: 'compass', description: '', features: [], link: null, active: true, sort: 0, created_at: 'now', updated_at: 'now' },
  portfolio_projects: { client: '', category: 'graphic', summary: '', description: '', image_url: null, link: null, tags: [], active: true, sort: 0, created_at: 'now', updated_at: 'now' },
  client_logos: { image_url: null, link: null, active: true, sort: 0, created_at: 'now' },
  testimonials: { role: '', rating: 5, active: true, sort: 0, created_at: 'now' },
  orders: { kind: 'package', phone: null, message: null, items: [], total: 0, currency: 'LKR', display_currency: 'LKR', status: 'new', created_at: 'now' },
  page_views: { referrer: null, session_id: null, created_at: 'now' },
  login_attempts: { created_at: 'now' },
};

export const PRIMARY_KEY = {
  site_config: 'key', products: 'id', orders: 'id', page_views: 'id',
  portfolio_projects: 'id', client_logos: 'id', testimonials: 'id',
  login_attempts: 'id', services: 'id',
};

export const TABLES = Object.keys(PRIMARY_KEY);

// jsonb columns (PostgREST returns them parsed, so the parser does too)
const JSON_COLUMNS = { products: ['pricing'], services: ['features'], portfolio_projects: ['tags'], orders: ['items'], site_config: ['value'] };

// split "(a, 'b, c', (1,2))" on top-level commas, honouring quotes and nesting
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
    if (v === 'null' || v === '') return null;
    if (v === 'true' || v === 'false') return v === 'true';
    if (/::jsonb$/.test(v)) return JSON.parse(v.replace(/::jsonb$/, ''));
    if (/::numeric$/.test(v)) return Number(v.replace(/::numeric$/, ''));
    return Number.isFinite(Number(v)) ? Number(v) : v;
  });
}

export function parseSeedSql(sql) {
  const db = Object.fromEntries(TABLES.map(t => [t, []]));
  const counters = {};
  const statements = sql.split(/(?=insert into )/i).filter(s => /^insert into/i.test(s.trim()));
  for (let stmt of statements) {
    // the statement ends at the first semicolon that is outside a string literal
    let quoted = false;
    for (let i = 0; i < stmt.length; i++) {
      if (stmt[i] !== "'") {
        if (stmt[i] === ';' && !quoted) { stmt = stmt.slice(0, i); break; }
        continue;
      }
      if (quoted && stmt[i + 1] === "'") { i++; continue; }
      quoted = !quoted;
    }
    const head = stmt.match(/^insert into (\w+)\s*\(([^)]*)\)\s*values\s*/i);
    if (!head) throw new Error('seed.sql: could not read an insert statement');
    const table = head[1];
    if (!db[table]) throw new Error(`seed.sql: unknown table "${table}"`);

    const tuples = [];
    let start = -1, depth = 0;
    for (let i = head[0].length; i < stmt.length; i++) {
      const c = stmt[i];
      if (c === "'") { if (quoted && stmt[i + 1] === "'") { i++; continue; } quoted = !quoted; continue; }
      if (quoted) continue;
      if (c === '(') { if (depth === 0) start = i; depth++; }
      else if (c === ')') { depth--; if (depth === 0) tuples.push(stmt.slice(start + 1, i)); }
      // the upsert clause is not part of the values
      else if (c === 'o' && depth === 0 && /^on\s+conflict/i.test(stmt.slice(i, i + 12))) break;
    }
    const columns = head[2].split(',').map(s => s.trim());
    for (const t of tuples) {
      const values = splitTuple(t);
      const row = {};
      columns.forEach((c, i) => { row[c] = values[i]; });
      applyDefaults(table, row);
      const pk = PRIMARY_KEY[table];
      if (row[pk] == null) row[pk] = table === 'orders' ? crypto.randomUUID() : (counters[table] = (counters[table] || 0) + 1);
      for (const col of JSON_COLUMNS[table] || []) if (typeof row[col] === 'string') row[col] = JSON.parse(row[col]);
      db[table].push(row);
    }
  }
  return db;
}

// fill in whatever the database would fill in on insert
export function applyDefaults(table, row) {
  for (const [col, value] of Object.entries(COLUMN_DEFAULTS[table] || {})) {
    if (row[col] === undefined || row[col] === null && value !== null) row[col] = value === 'now' ? new Date().toISOString() : structuredClone(value);
  }
  return row;
}

export function readSeed(file = SEED_FILE) {
  return parseSeedSql(readFileSync(file, 'utf8'));
}
