// One handler for everything the admin panel edits: products, services,
// portfolio projects, client logos and testimonials. The differences between
// them live in server/schema.js; the behaviour is the same for all:
//
//   GET    /api/<entity>            public: listed rows (from the cache)
//                                    admin token: every row, straight from the database
//   POST   /api/<entity>            admin: create one row
//   PUT    /api/<entity>?id=<key>   admin: update one row (body = changed fields)
//   PUT    /api/<entity>            admin: update several rows (body = array of { id, ...fields })
//   DELETE /api/<entity>?id=<key>   admin: delete one row
import { isAdmin } from '../auth.js';
import { allow, json, readBody } from '../http.js';
import { createRow, ENTITIES, pickFields } from '../schema.js';
import { createEntity, deleteEntity, getSnapshot, keyFilter, listEntity, updateEntity } from '../repo.js';

// where the public (listed) rows of an entity live in the snapshot
const PUBLIC_PART = {
  products: s => s.products,
  services: s => s.services,
  'portfolio_projects': s => s.portfolio.projects,
  client_logos: s => s.portfolio.logos,
  testimonials: s => s.portfolio.testimonials,
};

// shorter names for the URL paths
const ALIAS = { projects: 'portfolio_projects', logos: 'client_logos' };

const isObject = v => v && typeof v === 'object' && !Array.isArray(v);

export function crudRoute(name) {
  name = ALIAS[name] || name;
  const def = ENTITIES[name];
  const publicPart = PUBLIC_PART[name];
  if (!def || !publicPart) throw new Error(`crudRoute: unknown entity "${name}"`);

  return async function handler(req, res) {
    const admin = isAdmin(req);

    if (req.method === 'GET') {
      return json(res, 200, admin ? await listEntity(name) : publicPart(await getSnapshot()));
    }
    if (!admin) return json(res, 401, { error: 'Admin token required' });

    // ---- create ----
    if (req.method === 'POST') {
      const body = readBody(req);
      const input = isObject(body[name]) ? body[name] : body;
      const rowOrProblem = createRow(def, input);
      if (typeof rowOrProblem === 'string') return json(res, 400, { error: rowOrProblem });
      const row = await createEntity(name, rowOrProblem);
      return json(res, 201, row || { ok: true });
    }

    // ---- update one or many ----
    if (req.method === 'PUT') {
      const id = req.query && req.query.id;
      if (id !== undefined) {
        const fields = pickFields(def, readBody(req));
        if (!Object.keys(fields).length) return json(res, 400, { error: 'No recognised fields to update' });
        const filter = keyFilter(name, id);
        if (!filter) return json(res, 400, { error: 'invalid id' });
        return json(res, 200, await updateEntity(name, filter, fields));
      }
      const updates = readBody(req).updates;
      if (!Array.isArray(updates)) return json(res, 400, { error: 'Pass ?id=<key> with the fields, or body.updates as an array of { id, ...fields }' });
      const rows = [];
      const missing = [];       // rows deleted elsewhere while the form was open
      for (const u of updates.slice(0, 100)) {
        if (!isObject(u) || u.id == null) continue;
        const fields = pickFields(def, u);
        if (!Object.keys(fields).length) continue;
        const filter = keyFilter(name, u.id);
        if (!filter) return json(res, 400, { error: 'invalid id' });
        // one vanished row must not undo the others: save the rest and report it
        try {
          rows.push(await updateEntity(name, filter, fields));
        } catch (e) {
          if (e.status !== 404) throw e;
          missing.push(String(u.id));
        }
      }
      return json(res, 200, { ok: true, updated: rows.length, rows, missing });
    }

    // ---- delete ----
    if (req.method === 'DELETE') {
      const filter = keyFilter(name, req.query && req.query.id);
      if (!filter) return json(res, 400, { error: 'A valid ?id=<key> is required' });
      return json(res, 200, await deleteEntity(name, filter));
    }

    return allow(req, res, ['GET', 'POST', 'PUT', 'DELETE']);
  };
}
