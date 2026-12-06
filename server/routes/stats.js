// POST /api/stats — public: record a page-view event (fire and forget)
// GET  /api/stats — admin only: dashboard statistics
import { isAdmin } from '../auth.js';
import { allow, json, readBody } from '../http.js';
import { clean } from '../inputs.js';
import { PAGE_KEYS } from '../../shared/catalog.js';
import { pageKey } from '../render.js';
import { readStats, recordView } from '../repo.js';

export async function handler(req, res) {
  if (req.method === 'POST') {
    const b = readBody(req);
    // pageKey('') means the home page, so an absent page must be caught first
    const page = typeof b.page === 'string' && b.page.trim()
      ? pageKey(b.page) || (/^\/?[a-z0-9/-]{1,40}$/.test(b.page) ? b.page : null)
      : null;
    if (!page) return json(res, 400, { error: 'page is required' });
    try {
      await recordView({
        page: PAGE_KEYS.includes(page) ? page : clean(page, 60),
        referrer: b.referrer ? clean(b.referrer, 200) : null,
        visitorId: clean(b.visitorId || 'anon', 60),
        sessionId: b.sessionId ? clean(b.sessionId, 60) : null,
      });
    } catch {
      // analytics must never break the site
    }
    return json(res, 200, { ok: true });
  }

  allow(req, res, ['GET']);
  if (!isAdmin(req)) return json(res, 401, { error: 'Admin token required' });
  return json(res, 200, await readStats());
}
