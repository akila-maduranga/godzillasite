// GET /sitemap.xml (rewritten to /api/sitemap) — dynamic sitemap that
// respects the admin's page-visibility settings: hidden pages are excluded.
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const BASE = 'https://godzillacinegraph.vercel.app';
  const DEFAULT_VISIBLE = {
    index: true, agency: true, services: true, store: true,
    portfolio: false, process: true, contact: true,
  };

  let visible = DEFAULT_VISIBLE;
  try {
    const { supa } = require('../_lib');
    const rows = await supa('site_config?key=eq.site');
    const value = rows && rows[0] && rows[0].value ? rows[0].value : {};
    visible = { ...DEFAULT_VISIBLE, ...(value.pagesVisible || {}) };
  } catch (e) { /* DB down: fall back to defaults */ }

  const pages = [
    ['/', 1.0, 'weekly'],
    ['/agency.html', 0.8, 'monthly'],
    ['/services.html', 0.9, 'monthly'],
    ['/store.html', 0.9, 'weekly'],
    ['/portfolio.html', 0.9, 'weekly'],
    ['/process.html', 0.7, 'monthly'],
    ['/contact.html', 0.8, 'monthly'],
  ];
  const keys = ['index', 'agency', 'services', 'store', 'portfolio', 'process', 'contact'];

  let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
  xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
  pages.forEach((p, i) => {
    if (visible[keys[i]] === false) return; // hidden in admin — not in sitemap
    xml += `  <url><loc>${BASE}${p[0]}</loc><changefreq>${p[2]}</changefreq><priority>${p[1]}</priority></url>\n`;
  });
  xml += '</urlset>';

  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.status(200).send(xml);
}
