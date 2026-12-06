// GET /api/config — public site configuration (defaults if the database is empty)
// PUT /api/config — admin only: update the 'site' config row. Only known keys
//                   with validated values are accepted; unknown keys are dropped.
import { isAdmin } from '../auth.js';
import { allow, json, readBody } from '../http.js';
import { getSnapshot, readStoredConfig, writeStoredConfig } from '../repo.js';
import { sanitizeConfig, withDefaults } from '../config.js';

export async function handler(req, res) {
  if (req.method === 'GET') {
    // served from the snapshot: no database round trip per visitor
    return json(res, 200, (await getSnapshot()).config);
  }
  allow(req, res, ['PUT']);
  if (!isAdmin(req)) return json(res, 401, { error: 'Admin token required' });

  const value = readBody(req).value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return json(res, 400, { error: 'body.value object required' });
  const safe = sanitizeConfig(value);
  if (!Object.keys(safe).length) return json(res, 400, { error: 'no valid config keys in body' });

  // merge with what is stored so partial updates keep the other settings;
  // pagesVisible is edited as a whole set of toggles, so it stays complete
  const current = sanitizeConfig(await readStoredConfig());
  const merged = { ...current, ...safe };
  if (safe.pagesVisible && current.pagesVisible) merged.pagesVisible = { ...current.pagesVisible, ...safe.pagesVisible };

  await writeStoredConfig(merged);
  return json(res, 200, { ok: true, value: withDefaults(merged) });
}
