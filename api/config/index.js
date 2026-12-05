// GET  /api/config   — public site configuration (safe defaults if the database is empty)
// PUT  /api/config   — admin only: update the 'site' config row.
// PUT accepts ONLY known keys with validated values — unknown keys are dropped.
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa } from '../../lib/server/db.js';
import { isAdmin } from '../../lib/server/auth.js';
import { sanitizeConfig, withDefaults } from '../../lib/server/config.js';

async function config(req, res) {
  if (req.method === 'GET') {
    // store the raw row read here so a database outage still serves the defaults
    let stored = null;
    try {
      const rows = await supa('site_config?key=eq.site');
      stored = rows && rows[0] && rows[0].value;
    } catch { /* fall through to defaults */ }
    return json(res, 200, withDefaults(stored));
  }

  if (req.method === 'PUT') {
    if (!isAdmin(req)) return bad(res, 401, 'Admin token required');
    const value = readBody(req).value;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return bad(res, 400, 'body.value object required');
    const safe = sanitizeConfig(value);
    if (Object.keys(safe).length === 0) return bad(res, 400, 'no valid config keys in body');

    // merge with what is stored so partial updates keep the other settings
    let current = {};
    const rows = await supa('site_config?key=eq.site');
    current = (rows && rows[0] && rows[0].value) || {};
    const merged = { ...sanitizeConfig(current), ...safe };
    // pagesVisible is edited as a whole set of toggles; keep it complete
    if (safe.pagesVisible && current.pagesVisible && typeof current.pagesVisible === 'object') {
      merged.pagesVisible = { ...sanitizeConfig({ pagesVisible: current.pagesVisible }).pagesVisible, ...safe.pagesVisible };
    }

    // upsert: merge-duplicates turns the POST into an update when 'site' already exists
    await supa('site_config', {
      method: 'POST', body: [{ key: 'site', value: merged }],
      prefer: 'resolution=merge-duplicates,return=minimal',
    });
    return json(res, 200, { ok: true, value: withDefaults(merged) });
  }

  return bad(res, 405, 'GET or PUT only');
}

export default on(config);
