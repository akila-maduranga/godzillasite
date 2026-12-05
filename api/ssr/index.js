// GET /api/ssr?page=<key> — server-side renders every public page.
// Vercel routes /, /agency, /services, /store, /portfolio, /process and
// /contact here through the rewrites in vercel.json.
//
// The HTML already contains the catalogue, the portfolio and the site config
// on first byte (fast, indexable), and is cached at the CDN edge so only the
// first visitor per ~minute waits on the database.
import { bad, on } from '../../lib/server/http.js';
import { supa } from '../../lib/server/db.js';
import { loadConfig } from '../../lib/server/config.js';
import { siteBase } from '../../lib/server/site.js';
import { renderPage, pageKey } from '../../lib/ssr/render.js';

const CACHE_HTML = 'public, max-age=0, s-maxage=60, stale-while-revalidate=120';
const CACHE_REDIRECT = 'public, max-age=0, s-maxage=30';
const FAST = { timeoutMs: 4000 };

async function loadProducts() {
  try {
    const rows = await supa('products?select=id,category,name,tagline,note,icon,pricing&active=eq.true&order=sort.asc,name.asc', { role: 'anon', ...FAST });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return []; // the renderer shows a "catalogue is being updated" notice
  }
}

async function loadServices() {
  try {
    const rows = await supa('services?select=id,icon,title,description,features,link&active=eq.true&order=sort.asc,id.asc', { role: 'anon', ...FAST });
    return Array.isArray(rows) ? rows : [];
  } catch {
    return []; // the renderer shows an "updated soon" notice
  }
}

async function loadPortfolio() {
  const q = '?select=*&active=eq.true&order=sort.asc,id.asc';
  try {
    const [projects, logos, testimonials] = await Promise.all([
      supa('portfolio_projects' + q, FAST),
      supa('client_logos' + q, FAST),
      supa('testimonials' + q, FAST),
    ]);
    return { projects: projects || [], logos: logos || [], testimonials: testimonials || [] };
  } catch {
    return { projects: [], logos: [], testimonials: [] };
  }
}

async function ssr(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return bad(res, 405, 'GET only');
  const page = pageKey(req.query && req.query.page);
  if (!page) return bad(res, 404, 'Page not found');

  const config = await loadConfig();
  // A hidden page is refused before any content is fetched or rendered.
  if (config.pagesVisible[page] === false) {
    res.setHeader('Location', '/');
    res.setHeader('Cache-Control', CACHE_REDIRECT);
    return res.status(302).end();
  }

  const [products, services, portfolio] = await Promise.all([
    page === 'store' ? loadProducts() : [],
    page === 'services' ? loadServices() : [],
    page === 'portfolio' ? loadPortfolio() : { projects: [], logos: [], testimonials: [] },
  ]);
  const out = renderPage(page, { config, products, services, portfolio, base: siteBase(req) });
  if (out.status !== 200) return bad(res, out.status, 'Page not found');

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', CACHE_HTML);
  if (req.method === 'HEAD') return res.status(200).end();
  return res.status(200).send(out.html);
}

export default on(ssr);
