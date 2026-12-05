// Local development server that behaves like Vercel for this project:
// static files with clean URLs, the redirects/rewrites from vercel.json and
// the serverless functions in api/*. No Vercel account needed.
//
//   npm run dev                 → http://localhost:5199 with a mock in-memory
//                                 "Supabase" seeded from supabase/seed.sql
//   npm run dev -- --port 3000  → other port
//   SUPABASE_URL=… npm run dev  → use your real Supabase project (.env works)
//
// Mock admin password: dev-admin-password (override with ADMIN_PASSWORD).
import http from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startMockSupabase } from './mock-supabase.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const PORT = Number(args[args.indexOf('--port') + 1]) || 5199;

// ---- .env support (never overrides variables that are already set) ----
const envFile = join(ROOT, '.env');
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const vc = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));

// Convert a Vercel route pattern (path-to-regexp subset) into a RegExp.
function routeToRegExp(source) {
  let re = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\') { re += '\\' + source[++i]; continue; }
    if (c === ':') { re += '([^/]+)'; while (/[A-Za-z0-9_]/.test(source[i + 1] || '')) i++; continue; }
    if (c === '(' || c === ')' || c === '|' || c === '*') { re += c; continue; }
    // '(.*)' is a Vercel wildcard group, not a literal dot
    if (c === '.' && source[i + 1] === '*') { re += c; continue; }
    re += c.replace(/[.*+?^${}[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$');
}
const routes = [
  ...(vc.redirects || []).map(r => ({ ...r, type: 'redirect', re: routeToRegExp(r.source) })),
  ...(vc.rewrites || []).map(r => ({ ...r, type: 'rewrite', re: routeToRegExp(r.source) })),
];

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const securityHeaders = (vc.headers || []).find(h => h.source === '/(.*)')?.headers || [];

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...Object.fromEntries(securityHeaders.map(h => [h.key, h.value])), ...headers });
  res.end(body);
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  let file = normalize(join(ROOT, rel));
  if (!file.startsWith(ROOT)) return send(res, 403, 'Forbidden');
  if (rel === '/' || !extname(rel)) {
    if (existsSync(join(file, 'index.html'))) file = join(file, 'index.html');
    else file = file + '.html'; // cleanUrls
  }
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  const ext = extname(file);
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600' };
  send(res, 200, req.method === 'HEAD' ? undefined : readFileSync(file), headers);
  return true;
}

// Build a Vercel-style req/res pair around the Node request/response.
async function callFunction(name, req, res, url, bodyRaw) {
  const file = join(ROOT, 'api', ...name.split('/'), 'index.js');
  if (!existsSync(file)) return send(res, 404, JSON.stringify({ error: `No API route: ${name}` }), { 'Content-Type': 'application/json' });
  let mod;
  try { mod = await import(pathToFileURL(file).href); }
  catch (e) { console.error(e); return send(res, 500, JSON.stringify({ error: 'Function failed to load: ' + e.message }), { 'Content-Type': 'application/json' }); }

  const query = Object.fromEntries(url.searchParams);
  let parsed = undefined;
  if (bodyRaw.length) {
    try { parsed = JSON.parse(bodyRaw.toString('utf8')); } catch { parsed = bodyRaw.toString('utf8'); }
  }
  const vreq = { method: req.method, url: url.pathname + url.search, query, headers: req.headers, body: parsed, cookies: {} };
  const out = { status: 200, headers: {} };
  const vres = {
    statusCode: 200,
    headersSent: false,
    status(code) { out.status = code; this.statusCode = code; return this; },
    setHeader(k, v) { out.headers[k] = v; return this; },
    getHeader(k) { return out.headers[k]; },
    removeHeader(k) { delete out.headers[k]; },
    json(obj) {
      this.headersSent = true;
      const b = JSON.stringify(obj);
      send(res, out.status, b, { 'Content-Type': 'application/json; charset=utf-8', ...out.headers });
      return this;
    },
    send(b) {
      this.headersSent = true;
      const isObj = b && typeof b === 'object';
      send(res, out.status, isObj ? JSON.stringify(b) : b, { 'Content-Type': isObj ? 'application/json' : 'text/html; charset=utf-8', ...out.headers });
      return this;
    },
    end(b) {
      this.headersSent = true;
      const lower = Object.keys(out.headers).find(k => k.toLowerCase() === 'content-type');
      const headers = { ...out.headers };
      if (!lower && b) headers['Content-Type'] = 'text/plain; charset=utf-8';
      send(res, out.status, b === undefined ? undefined : String(b), headers);
      return this;
    },
  };
  try { await mod.default(vreq, vres); }
  catch (e) { console.error(e); if (!vres.headersSent) send(res, 500, JSON.stringify({ error: String(e && e.message) }), { 'Content-Type': 'application/json' }); }
}

const mock = process.env.SUPABASE_URL ? null : await startMockSupabase({ log: m => console.log('  ' + m) });
if (mock) {
  process.env.SUPABASE_URL = mock.url;
  process.env.SUPABASE_ANON_KEY = mock.anonKey;
  process.env.SUPABASE_SERVICE_ROLE_KEY = mock.serviceKey;
}
if (!process.env.ADMIN_PASSWORD) process.env.ADMIN_PASSWORD = 'dev-admin-password';

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = url.pathname;
    try {
      // 1. redirects (run before anything else on Vercel too)
      for (const r of routes) {
        if (r.type !== 'redirect') continue;
        const m = r.re.exec(pathname);
        if (!m) continue;
        const location = r.destination.replace(/\$(\d+)/g, (_, n) => m[Number(n)] || '');
        return send(res, r.permanent ? 308 : 302, '', { Location: location });
      }
      // 2. rewrites — pages and the sitemap go to functions
      for (const r of routes) {
        if (r.type !== 'rewrite') continue;
        const m = r.re.exec(pathname);
        if (!m) continue;
        const dest = new URL(r.destination.replace(/\$(\d+)/g, (_, n) => m[Number(n)] || ''), 'http://x');
        for (const [k, v] of url.searchParams) if (!dest.searchParams.has(k)) dest.searchParams.set(k, v);
        const fn = dest.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
        return await callFunction(fn, req, res, dest, Buffer.concat(chunks));
      }
      // 3. API functions
      if (pathname.startsWith('/api/')) {
        return await callFunction(pathname.slice(5), req, res, url, Buffer.concat(chunks));
      }
      // 4. static files
      if (serveStatic(req, res, pathname)) return;
      return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    } catch (e) {
      console.error(e);
      if (!res.headersSent) send(res, 500, 'Server error');
    }
  });
});

server.listen(PORT, () => {
  console.log(`\n  Godzilla Cinegraph dev server → http://localhost:${PORT}`);
  console.log(mock ? '  Database: mock Supabase (in memory, seeded from supabase/seed.sql)' : `  Database: ${process.env.SUPABASE_URL}`);
  console.log(`  Admin panel: http://localhost:${PORT}/admin  (password: ${process.env.ADMIN_PASSWORD})\n`);
});
