// GET /sitemap.xml (rewritten to /api/sitemap) — dynamic sitemap that
// respects the admin's page-visibility settings: hidden pages are excluded.
import { on } from '../../lib/server/http.js';
import { siteBase, PAGES } from '../../lib/server/site.js';
import { loadConfig } from '../../lib/server/config.js';

const SCHEDULE = {
  index: [1.0, 'weekly'], agency: [0.8, 'monthly'], services: [0.9, 'monthly'],
  store: [0.9, 'weekly'], portfolio: [0.9, 'weekly'], process: [0.7, 'monthly'], contact: [0.8, 'monthly'],
};

async function sitemap(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });
  const base = siteBase(req);
  const config = await loadConfig();

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  for (const [key, path] of PAGES) {
    if (config.pagesVisible[key] === false) continue; // hidden in admin — not in sitemap
    const [priority, changefreq] = SCHEDULE[key];
    xml += `  <url><loc>${base}${path}</loc><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>\n`;
  }
  xml += '</urlset>';

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
  return res.status(200).send(xml);
}

export default on(sitemap);
