// GET   /api/portfolio  — public: ACTIVE projects, logos and testimonials.
//                         With an admin token: everything (for editing).
// PUT   /api/portfolio  — admin only: bulk update projects / logos / testimonials
// POST  /api/portfolio  — admin only: create, or delete with {kind:'delete', entity, id}
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa } from '../../lib/server/db.js';
import { isAdmin } from '../../lib/server/auth.js';
import { eqNum, eqStr, safeUrl, clean, intIn } from '../../lib/server/inputs.js';

const TABLES = { project: 'portfolio_projects', logo: 'client_logos', testimonial: 'testimonials' };
const PROJECT_CATEGORIES = ['graphic', 'logo', 'web', 'social', 'content', 'branding', 'video', 'marketing', 'other'];

// only rows the public may see; inactive ones must never leak through the API
const ACTIVE_ONLY = {
  portfolio_projects: '&active=eq.true',
  client_logos: '&active=eq.true',
  testimonials: '&active=eq.true',
};

async function readPortfolio(admin) {
  const f = admin ? '' : ACTIVE_ONLY;
  const [projects, logos, testimonials] = await Promise.all([
    supa(`portfolio_projects?select=*&order=sort.asc,id.asc${f.portfolio_projects}`),
    supa(`client_logos?select=*&order=sort.asc,id.asc${f.client_logos}`),
    supa(`testimonials?select=*&order=sort.asc,id.asc${f.testimonials}`),
  ]);
  return {
    projects: Array.isArray(projects) ? projects : [],
    logos: Array.isArray(logos) ? logos : [],
    testimonials: Array.isArray(testimonials) ? testimonials : [],
  };
}

async function portfolio(req, res) {
  const admin = isAdmin(req);

  if (req.method === 'GET') {
    try {
      return json(res, 200, await readPortfolio(admin));
    } catch (e) {
      // tables not created yet — serve an empty structure so the page still works
      if (e.status === 404 || e.status === 400 || e.status === 42 || String(e.message).includes('does not exist')) {
        return json(res, 200, { projects: [], logos: [], testimonials: [] });
      }
      throw e;
    }
  }

  if (!admin) return bad(res, 401, 'Admin token required');

  const b = readBody(req);

  if (req.method === 'POST') {
    if (b.kind === 'delete') {
      const table = TABLES[b.entity];
      if (!table || b.id == null) return bad(res, 400, 'entity (project|logo|testimonial) and id required');
      const key = b.entity === 'project' ? eqStr(b.id) : eqNum(b.id);
      await supa(`${table}?${key}`, { method: 'DELETE', prefer: 'return=minimal' });
      return json(res, 200, { ok: true });
    }
    if (b.kind === 'project') {
      const p = b.project || {};
      const id = String(p.id || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      if (!id || !p.title) return bad(res, 400, 'id and title are required');
      if (!/^[a-z0-9-]{1,80}$/.test(id)) return bad(res, 400, 'id must be 1-80 chars of a-z, 0-9 and dashes');
      try {
        const rows = await supa('portfolio_projects', { method: 'POST', body: [{ ...projectFields(p, id), active: p.active !== false }] });
        return json(res, 201, rows[0]);
      } catch (e) {
        if (e.status === 409) return bad(res, 409, 'A project with that id already exists');
        throw e;
      }
    }
    if (b.kind === 'logo') {
      const l = b.logo || {};
      if (!l.name) return bad(res, 400, 'name is required');
      const rows = await supa('client_logos', { method: 'POST', body: [{ ...logoFields(l), active: l.active !== false }] });
      return json(res, 201, rows[0]);
    }
    if (b.kind === 'testimonial') {
      const t = b.testimonial || {};
      if (!t.quote || !t.author) return bad(res, 400, 'quote and author are required');
      const rows = await supa('testimonials', { method: 'POST', body: [{ ...testimonialFields(t), active: t.active !== false }] });
      return json(res, 201, rows[0]);
    }
    return bad(res, 400, "kind must be 'project' | 'logo' | 'testimonial' | 'delete'");
  }

  if (req.method === 'PUT') {
    // bulk update: { updates: { projects: [...], logos: [...], testimonials: [...] } }
    const u = (b.updates && typeof b.updates === 'object') ? b.updates : {};
    let count = 0;
    for (const p of Array.isArray(u.projects) ? u.projects : []) {
      if (!p || !p.id) continue;
      const fields = projectFields(p, null);
      if (Object.keys(fields).length) { await supa(`portfolio_projects?${eqStr(p.id)}`, { method: 'PATCH', body: fields, prefer: 'return=minimal' }); count++; }
    }
    for (const l of Array.isArray(u.logos) ? u.logos : []) {
      if (!l || l.id == null) continue;
      const fields = logoFields(l);
      if (Object.keys(fields).length) { await supa(`client_logos?${eqNum(l.id)}`, { method: 'PATCH', body: fields, prefer: 'return=minimal' }); count++; }
    }
    for (const t of Array.isArray(u.testimonials) ? u.testimonials : []) {
      if (!t || t.id == null) continue;
      const fields = testimonialFields(t);
      if (Object.keys(fields).length) { await supa(`testimonials?${eqNum(t.id)}`, { method: 'PATCH', body: fields, prefer: 'return=minimal' }); count++; }
    }
    return json(res, 200, { ok: true, updated: count });
  }

  return bad(res, 405, 'GET, POST or PUT only');
}

// build a row from admin input; only keys that are present are included
function projectFields(p, id) {
  const fields = {};
  if (id !== null) fields.id = id;
  if (p.title !== undefined) fields.title = clean(p.title, 120);
  if (p.client !== undefined) fields.client = clean(p.client, 80);
  if (p.category !== undefined && PROJECT_CATEGORIES.includes(p.category)) fields.category = p.category;
  if (p.summary !== undefined) fields.summary = clean(p.summary, 300);
  if (p.description !== undefined) fields.description = clean(p.description, 4000);
  if (p.image_url !== undefined || p.imageUrl !== undefined) fields.image_url = safeUrl(p.image_url !== undefined ? p.image_url : p.imageUrl);
  if (p.link !== undefined) fields.link = safeUrl(p.link);
  if (p.tags !== undefined) fields.tags = Array.isArray(p.tags) ? p.tags.slice(0, 12).map(t => clean(t, 30)) : [];
  if (p.active !== undefined) fields.active = p.active !== false;
  if (p.sort !== undefined) fields.sort = intIn(p.sort, 0, 9999, 0);
  return fields;
}
function logoFields(l) {
  const fields = {};
  if (l.name !== undefined) fields.name = clean(l.name, 80);
  if (l.image_url !== undefined || l.imageUrl !== undefined) fields.image_url = safeUrl(l.image_url !== undefined ? l.image_url : l.imageUrl);
  if (l.link !== undefined) fields.link = safeUrl(l.link);
  if (l.active !== undefined) fields.active = l.active !== false;
  if (l.sort !== undefined) fields.sort = intIn(l.sort, 0, 9999, 0);
  return fields;
}
function testimonialFields(t) {
  const fields = {};
  if (t.quote !== undefined) fields.quote = clean(t.quote, 1000);
  if (t.author !== undefined) fields.author = clean(t.author, 80);
  if (t.role !== undefined) fields.role = clean(t.role, 120);
  if (t.rating !== undefined) fields.rating = intIn(t.rating, 1, 5, 5);
  if (t.active !== undefined) fields.active = t.active !== false;
  if (t.sort !== undefined) fields.sort = intIn(t.sort, 0, 9999, 0);
  return fields;
}

export default on(portfolio);
