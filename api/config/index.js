// GET  /api/config   — public site configuration (falls back to defaults if DB is empty)
// PUT  /api/config   — admin only: replace the 'site' config row.
// PUT accepts ONLY known keys with validated values — unknown keys are dropped
// so a compromised admin session cannot smuggle arbitrary JSON into the public
// config that the frontend renders.
export default async function handler(req, res) {
  const { json, supa, isAdmin, bad, clean, safeUrl } = require('./_lib');

  // portfolio is OFF until the admin turns it on from the Pages tab
  const DEFAULTS = {
    currency: 'LKR', currencySymbol: 'Rs.', packageMinQty: 2,
    contactEmail: 'godzillagraphic7323@gmail.com',
    contactPhone: '+94 77 423 2772',
    whatsapp: 'https://wa.link/4urkaw',
    storeOpen: true,
    usdRate: 305,
    pagesVisible: {
      index: true, agency: true, services: true, store: true,
      portfolio: false, process: true, contact: true,
    },
  };
  const PAGE_KEYS = ['index', 'agency', 'services', 'store', 'portfolio', 'process', 'contact'];

  // whitelist + coerce a config object from any (untrusted) input
  function sanitizeConfig(v) {
    const out = {};
    if (v.contactEmail !== undefined) out.contactEmail = clean(v.contactEmail, 120);
    if (v.contactPhone !== undefined) out.contactPhone = clean(v.contactPhone, 40);
    if (v.whatsapp !== undefined) out.whatsapp = safeUrl(v.whatsapp) || DEFAULTS.whatsapp;
    if (v.currencySymbol !== undefined) out.currencySymbol = clean(v.currencySymbol, 8) || 'Rs.';
    if (v.currency !== undefined) out.currency = clean(v.currency, 8) || 'LKR';
    if (v.packageMinQty !== undefined) out.packageMinQty = Math.max(2, Math.min(50, Number(v.packageMinQty) || 2));
    if (v.usdRate !== undefined) out.usdRate = Math.max(1, Math.min(100000, Number(v.usdRate) || 305));
    if (v.storeOpen !== undefined) out.storeOpen = v.storeOpen !== false;
    if (v.pagesVisible && typeof v.pagesVisible === 'object' && !Array.isArray(v.pagesVisible)) {
      const pv = {};
      for (const k of PAGE_KEYS) if (v.pagesVisible[k] !== undefined) pv[k] = v.pagesVisible[k] !== false;
      out.pagesVisible = pv;
    }
    return out;
  }

  if (req.method === 'GET') {
    try {
      const rows = await supa('site_config?key=eq.site');
      const value = rows && rows[0] && rows[0].value ? rows[0].value : {};
      const merged = { ...DEFAULTS, ...sanitizeConfig(value) };
      // deep-merge pagesVisible so unknown/new pages default to visible
      merged.pagesVisible = { ...DEFAULTS.pagesVisible, ...(merged.pagesVisible || {}) };
      return json(res, 200, merged);
    } catch (e) {
      // DB not reachable yet — still serve defaults so the site works.
      return json(res, 200, DEFAULTS);
    }
  }

  if (req.method === 'PUT') {
    if (!isAdmin(req)) return bad(res, 401, 'Admin token required');
    const value = req.body && req.body.value;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return bad(res, 400, 'body.value object required');
    const safe = sanitizeConfig(value);
    if (Object.keys(safe).length === 0) return bad(res, 400, 'no valid config keys in body');
    // merge with what's stored so partial updates keep the other settings
    let current = {};
    try { const rows = await supa('site_config?key=eq.site'); current = (rows && rows[0] && rows[0].value) || {}; } catch (e) { /* empty */ }
    const merged = { ...sanitizeConfig(current), ...safe };
    try {
      await supa('site_config', { method: 'POST', body: [{ key: 'site', value: merged }] });
      return json(res, 200, { ok: true, value: merged });
    } catch (e) {
      // duplicate key -> PATCH instead
      try {
        await supa('site_config?key=eq.site', { method: 'PATCH', body: { value: merged } });
        return json(res, 200, { ok: true, value: merged });
      } catch (e2) {
        return bad(res, 502, 'Could not save config: ' + e2.message);
      }
    }
  }

  return bad(res, 405, 'GET or PUT only');
}
