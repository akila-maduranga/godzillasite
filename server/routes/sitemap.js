// GET /sitemap.xml (rewritten to /api/sitemap) — dynamic sitemap that
// respects the admin's page-visibility settings: hidden pages are excluded.
import { PAGES } from '../../shared/catalog.js';
import { getSnapshot } from '../repo.js';
import { siteBase } from '../env.js';
import { allow, json } from '../http.js';

// page key -> [priority, change frequency]
const SCHEDULE = {
  index: [1.0, 'weekly'], agency: [0.8, 'monthly'], services: [0.9, 'monthly'],
  store: [0.9, 'weekly'], portfolio: [0.9, 'weekly'], process: [0.7, 'monthly'], contact: [0.8, 'monthly'],
};

export async function handler(req, res) {
  allow(req, res, ['GET']);
  const { config } = await getSnapshot();
  const base = siteBase(req);
  const visible = PAGES.filter(p => config.pagesVisible[p.key] !== false && SCHEDULE[p.key]);

  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
    + visible.map(p => `  <url><loc>${base}${p.path}</loc><changefreq>${SCHEDULE[p.key][1]}</changefreq><priority>${SCHEDULE[p.key][0]}</priority></url>\n`).join('')
    + '</urlset>';

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
  res.end(xml);
}
