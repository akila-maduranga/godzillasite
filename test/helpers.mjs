// Shared test setup: an in-memory "Supabase" (the same mock npm run dev
// uses), the environment variables pointed at it, and a tiny request /
// response pair so a route handler can be called like a function.
import { deepStrictEqual } from 'node:assert';
import { startMockSupabase } from '../scripts/mock-supabase.mjs';
import { dataChanged } from '../server/repo.js';

const PASSWORD = 'unit-test-password';

export async function setup(t) {
  const mock = await startMockSupabase();
  // the public snapshot is shared by the whole process: forget the data of an
  // earlier test's database so the next read loads from this one
  dataChanged();
  const saved = {};
  const set = (name, value) => { saved[name] = process.env[name]; process.env[name] = value; };
  set('SUPABASE_URL', mock.url);
  set('SUPABASE_ANON_KEY', mock.anonKey);
  set('SUPABASE_SERVICE_ROLE_KEY', mock.serviceKey);
  set('ADMIN_PASSWORD', PASSWORD);
  set('SITE_URL', 'https://example.test');
  delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
  t.after(async () => {
    await mock.close();
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  return { ...mock, password: PASSWORD };
}

// A request object with what the handlers read: method, url, query, body, headers.
export function request(method, url, { body, headers } = {}) {
  return { method, url, query: Object.fromEntries(new URL(url, 'http://test').searchParams), body, headers: headers || {} };
}

// A response object that records what the handler writes.
export function response() {
  const headers = {};
  const res = {
    statusCode: 200,
    body: null,
    headers,
    setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
    // Vercel's response object also offers status(); the SSR route uses it
    status(code) { res.statusCode = code; return res; },
    getHeader(name) { return headers[String(name).toLowerCase()]; },
    removeHeader(name) { delete headers[String(name).toLowerCase()]; },
    end(data) { if (data !== undefined && data !== null) res.body = Buffer.isBuffer(data) ? data.toString() : String(data); },
  };
  Object.defineProperty(res, 'headersSent', { get: () => res.body !== null });
  return res;
}

// Call a handler (already wrapped by on()) and return { status, headers, json, text }.
export async function call(handler, method, url, options) {
  const res = response();
  await handler(request(method, url, options), res);
  const text = res.body || '';
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.statusCode, headers: res.headers, json, text };
}

export function adminToken(makeToken) {
  return { authorization: `Bearer ${makeToken()}` };
}

export function counts(db) {
  return Object.fromEntries(Object.entries(db).map(([table, rows]) => [table, rows.length]));
}

export { deepStrictEqual };
