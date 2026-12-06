// GET /api/ssr?page=<key> — server-side renders every public page.
// Vercel routes /, /agency, /services, /store, /portfolio, /process and
// /contact here through the rewrites in vercel.json.
//
// The HTML already contains the catalogue, the portfolio and the site config
// on first byte (fast, indexable). Public data comes from the process-wide
// snapshot (server/repo.js) and finished pages are kept in a small LRU, so a
// warm instance answers without touching the database or re-rendering.
import { createLRU } from '../cache.js';
import { getSnapshot, snapshotRevision } from '../repo.js';
import { renderPage, pageKey } from '../render.js';
import { siteBase } from '../env.js';
import { allow, fail } from '../http.js';

const CACHE_HTML = 'public, max-age=0, s-maxage=30, stale-while-revalidate=300';
const CACHE_REDIRECT = 'public, max-age=0, s-maxage=30';
const pages = createLRU(64);

export async function handler(req, res) {
  allow(req, res, ['GET', 'HEAD']);
  const page = pageKey(req.query && req.query.page);
  if (!page) fail(404, 'Page not found');

  const snapshot = await getSnapshot();
  // A hidden page is refused before anything is rendered.
  if (snapshot.config.pagesVisible[page] === false) {
    res.setHeader('Location', '/');
    res.setHeader('Cache-Control', CACHE_REDIRECT);
    return res.status(302).end();
  }

  const base = siteBase(req);
  const key = `${page}\n${snapshotRevision()}\n${base}`;
  let html = pages.get(key);
  if (html === undefined) {
    html = renderPage(page, { ...snapshot, base }).html;
    pages.set(key, html);
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', CACHE_HTML);
  return res.status(200).end(req.method === 'HEAD' ? undefined : html);
}
