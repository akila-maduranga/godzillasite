// GET  /api/portfolio   — public: active portfolio projects, logos, testimonials
// PUT  /api/portfolio   — admin only: bulk update projects/logos/testimonials
// POST /api/portfolio   — admin only: create {kind: 'project'|'logo'|'testimonial', ...}
// DELETE via POST body {kind:'delete', entity, id} — admin only
// All user input is sanitized (length caps, safe URLs, encoded filters) —
// no raw value is ever interpolated into a PostgREST query path.
export default async function handler(req, res) {
  const { json, supa, isAdmin, bad, eqNum, eqStr, safeUrl, clean } = require('./_lib');

  if (req.method === 'GET') {
    try {
      const [projects, logos, testimonials] = await Promise.all([
        supa('portfolio_projects?select=*&order=sort.asc'),
        supa('client_logos?select=*&order=sort.asc'),
        supa('testimonials?select=*&order=sort.asc'),
      ]);
      return json(res, 200, {
        projects: projects || [], logos: logos || [], testimonials: testimonials || [],
      });
    } catch (e) {
      // table not created yet — serve empty structure so the page still works
      return json(res, 200, { projects: [], logos: [], testimonials: [] });
    }
  }

  if (!isAdmin(req)) return bad(res, 401, 'Admin token required');

  const b = req.body || {};

  if (req.method === 'POST') {
    if (b.kind === 'delete') {
      const table = { project: 'portfolio_projects', logo: 'client_logos', testimonial: 'testimonials' }[b.entity];
      if (!table || b.id == null) return bad(res, 400, 'entity (project|logo|testimonial) and id required');
      try {
        const key = b.entity === 'project' ? eqStr(b.id) : eqNum(b.id);
        await supa(`${table}?${key}`, { method: 'DELETE' });
        return json(res, 200, { ok: true });
      } catch (e) { return bad(res, e.status || 502, e.status ? e.message : 'Could not delete: ' + e.message); }
    }
    if (b.kind === 'project') {
      const p = b.project || {};
      const id = String(p.id || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!id || !p.title) return bad(res, 400, 'id and title are required');
      if (!/^[a-z0-9-]{1,80}$/.test(id)) return bad(res, 400, 'id must be 1-80 chars of a-z, 0-9 and dashes');
      try {
        const rows = await supa('portfolio_projects', {
          method: 'POST',
          body: [{
            id,
            title: clean(p.title, 120),
            client: clean(p.client, 80),
            category: ['graphic', 'logo', 'web', 'other'].includes(p.category) ? p.category : 'graphic',
            summary: clean(p.summary, 300),
            description: clean(p.description, 4000),
            image_url: safeUrl(p.imageUrl),
            link: safeUrl(p.link),
            tags: Array.isArray(p.tags) ? p.tags.slice(0, 12).map(t => clean(t, 30)) : [],
            active: p.active !== false,
            sort: Math.max(0, Math.min(9999, Number(p.sort) || 0)),
          }],
        });
        return json(res, 201, rows[0]);
      } catch (e) {
        if (String(e.message).includes('409') || String(e.message).includes('duplicate'))
          return bad(res, 409, 'A project with that id already exists');
        return bad(res, 502, 'Could not create: ' + e.message);
      }
    }
    if (b.kind === 'logo') {
      const l = b.logo || {};
      if (!l.name) return bad(res, 400, 'name is required');
      try {
        const rows = await supa('client_logos', {
          method: 'POST',
          body: [{
            name: clean(l.name, 80),
            image_url: safeUrl(l.imageUrl),
            link: safeUrl(l.link),
            active: l.active !== false,
            sort: Math.max(0, Math.min(9999, Number(l.sort) || 0)),
          }],
        });
        return json(res, 201, rows[0]);
      } catch (e) { return bad(res, 502, 'Could not create: ' + e.message); }
    }
    if (b.kind === 'testimonial') {
      const t = b.testimonial || {};
      if (!t.quote || !t.author) return bad(res, 400, 'quote and author are required');
      try {
        const rows = await supa('testimonials', {
          method: 'POST',
          body: [{
            quote: clean(t.quote, 1000),
            author: clean(t.author, 80),
            role: clean(t.role, 120),
            rating: Math.max(1, Math.min(5, Number(t.rating) || 5)),
            active: t.active !== false,
            sort: Math.max(0, Math.min(9999, Number(t.sort) || 0)),
          }],
        });
        return json(res, 201, rows[0]);
      } catch (e) { return bad(res, 502, 'Could not create: ' + e.message); }
    }
    return bad(res, 400, "kind must be 'project' | 'logo' | 'testimonial' | 'delete'");
  }

  if (req.method === 'PUT') {
    // bulk update: { updates: { projects: [...], logos: [...], testimonials: [...] } }
    const u = b.updates || {};
    try {
      let count = 0;
      for (const p of u.projects || []) {
        if (!p.id) continue;
        const fields = {};
        if (p.title !== undefined) fields.title = clean(p.title, 120);
        if (p.client !== undefined) fields.client = clean(p.client, 80);
        if (p.category !== undefined && ['graphic', 'logo', 'web', 'other'].includes(p.category)) fields.category = p.category;
        if (p.summary !== undefined) fields.summary = clean(p.summary, 300);
        if (p.description !== undefined) fields.description = clean(p.description, 4000);
        if (p.image_url !== undefined) fields.image_url = safeUrl(p.image_url);
        if (p.link !== undefined) fields.link = safeUrl(p.link);
        if (p.tags !== undefined) fields.tags = Array.isArray(p.tags) ? p.tags.slice(0, 12).map(t => clean(t, 30)) : [];
        if (p.active !== undefined) fields.active = p.active !== false;
        if (p.sort !== undefined) fields.sort = Math.max(0, Math.min(9999, Number(p.sort) || 0));
        if (Object.keys(fields).length) {
          await supa(`portfolio_projects?${eqStr(p.id)}`, { method: 'PATCH', body: fields });
          count++;
        }
      }
      for (const l of u.logos || []) {
        if (l.id == null) continue;
        const fields = {};
        if (l.name !== undefined) fields.name = clean(l.name, 80);
        if (l.image_url !== undefined) fields.image_url = safeUrl(l.image_url);
        if (l.link !== undefined) fields.link = safeUrl(l.link);
        if (l.active !== undefined) fields.active = l.active !== false;
        if (l.sort !== undefined) fields.sort = Math.max(0, Math.min(9999, Number(l.sort) || 0));
        if (Object.keys(fields).length) {
          await supa(`client_logos?${eqNum(l.id)}`, { method: 'PATCH', body: fields });
          count++;
        }
      }
      for (const t of u.testimonials || []) {
        if (t.id == null) continue;
        const fields = {};
        if (t.quote !== undefined) fields.quote = clean(t.quote, 1000);
        if (t.author !== undefined) fields.author = clean(t.author, 80);
        if (t.role !== undefined) fields.role = clean(t.role, 120);
        if (t.rating !== undefined) fields.rating = Math.max(1, Math.min(5, Number(t.rating) || 5));
        if (t.active !== undefined) fields.active = t.active !== false;
        if (t.sort !== undefined) fields.sort = Math.max(0, Math.min(9999, Number(t.sort) || 0));
        if (Object.keys(fields).length) {
          await supa(`testimonials?${eqNum(t.id)}`, { method: 'PATCH', body: fields });
          count++;
        }
      }
      return json(res, 200, { ok: true, updated: count });
    } catch (e) { return bad(res, e.status || 502, e.status ? e.message : 'Could not update: ' + e.message); }
  }

  return bad(res, 405, 'GET, POST or PUT only');
}
