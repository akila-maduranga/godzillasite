// GET   /api/services  — public: ACTIVE service cards for /services.
//                        With an admin token: all cards (listed or not).
// POST  /api/services  — admin only: create a card {icon,title,description,features,link,sort,active}
//                        or delete with {kind:'delete', id}
// PUT   /api/services  — admin only: bulk update {services:[{id, ...fields}]}
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa } from '../../lib/server/db.js';
import { isAdmin } from '../../lib/server/auth.js';
import { eqStr, clean, intIn } from '../../lib/server/inputs.js';
import { SERVICE_ICONS } from '../../js/gc-markup.js';

const ICONS = Object.keys(SERVICE_ICONS); // compass | clapperboard | film | camera | megaphone | users

function serviceFields(s, id) {
  const fields = {};
  if (id !== null) fields.id = id;
  if (s.icon !== undefined) fields.icon = ICONS.includes(s.icon) ? s.icon : 'compass';
  if (s.title !== undefined) fields.title = clean(s.title, 120);
  if (s.description !== undefined) fields.description = clean(s.description, 600);
  if (s.features !== undefined) fields.features = Array.isArray(s.features) ? s.features.slice(0, 12).map(f => clean(f, 30)) : [];
  if (s.link !== undefined) fields.link = s.link ? (String(s.link).startsWith('/') ? String(s.link).slice(0, 500) : null) : null;
  if (s.active !== undefined) fields.active = s.active !== false;
  if (s.sort !== undefined) fields.sort = intIn(s.sort, 0, 9999, 0);
  return fields;
}

async function services(req, res) {
  const admin = isAdmin(req);

  if (req.method === 'GET') {
    // anon role: RLS returns only listed cards
    const rows = await supa(admin ? 'services?select=*&order=sort.asc,id.asc' : 'services?select=*&order=sort.asc,id.asc&active=eq.true', { role: admin ? 'service' : 'anon' });
    return json(res, 200, Array.isArray(rows) ? rows : []);
  }

  if (!admin) return bad(res, 401, 'Admin token required');

  if (req.method === 'POST') {
    const b = readBody(req);
    if (b.kind === 'delete') {
      if (!b.id) return bad(res, 400, 'id required');
      await supa(`services?${eqStr(b.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
      return json(res, 200, { ok: true });
    }
    const s = b.service || {};
    const id = String(s.id || s.title || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!id || !s.title) return bad(res, 400, 'title is required');
    if (!/^[a-z0-9-]{1,80}$/.test(id)) return bad(res, 400, 'id must be 1-80 chars of a-z, 0-9 and dashes');
    const row = serviceFields(s, id);
    if (!row.title) return bad(res, 400, 'title is required');
    row.active = row.active === undefined ? true : row.active; // schema default
    try {
      const rows = await supa('services', { method: 'POST', body: [row] });
      return json(res, 201, rows[0]);
    } catch (e) {
      if (e.status === 409) return bad(res, 409, 'A service card with that id already exists');
      throw e;
    }
  }

  if (req.method === 'PUT') {
    const updates = readBody(req).services;
    if (!Array.isArray(updates)) return bad(res, 400, 'body.services array required');
    let count = 0;
    for (const u of updates) {
      if (!u || !u.id) continue;
      const fields = serviceFields(u, null);
      if (!Object.keys(fields).length) continue;
      await supa(`services?${eqStr(u.id)}`, { method: 'PATCH', body: fields, prefer: 'return=minimal' });
      count++;
    }
    return json(res, 200, { ok: true, updated: count });
  }

  return bad(res, 405, 'GET, POST or PUT only');
}

export default on(services);
