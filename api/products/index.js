// GET  /api/products   — active products for the public store.
//                        With an admin token: ALL products (listed or not).
// PUT  /api/products   — admin only: bulk update editable fields
// POST /api/products   — admin only: create a new product
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa } from '../../lib/server/db.js';
import { isAdmin } from '../../lib/server/auth.js';
import { eqStr, clean, intIn } from '../../lib/server/inputs.js';

const CATEGORY_LABELS = { graphic: 'Graphic Design', logo: 'Logo Design', web: 'Web Management' };
const CATEGORIES = Object.keys(CATEGORY_LABELS);

// pricing must be a plain object of numbers/strings — never trust nested junk
function sanitizePricing(pr) {
  const out = {};
  if (!pr || typeof pr !== 'object' || Array.isArray(pr)) return out;
  if (pr.kind != null) out.kind = clean(pr.kind, 20);
  for (const k of ['unit', 'unitPlural', 'label']) if (pr[k] != null) out[k] = clean(pr[k], 40);
  for (const k of ['standard', 'packageRate', 'bulkRate', 'bulkMin', 'min', 'max', 'maxQty', 'defaultQty']) {
    if (pr[k] != null) out[k] = intIn(pr[k], 0, 100000000, 0);
  }
  if (Array.isArray(pr.tiers)) {
    out.tiers = pr.tiers.slice(0, 20).map(t => {
      const r = {};
      if (!t || typeof t !== 'object') return r;
      if (t.label != null) r.label = clean(t.label, 60);
      if (t.short != null) r.short = clean(t.short, 20);
      for (const k of ['items', 'standard', 'packageRate']) if (t[k] != null) r[k] = intIn(t[k], 0, 100000000, 0);
      return r;
    });
  }
  return out;
}

async function products(req, res) {
  const admin = isAdmin(req);

  if (req.method === 'GET') {
    // anon role: Supabase RLS only returns listed (active) products
    const rows = await supa(admin ? 'products?select=*&order=sort.asc,name.asc' : 'products?select=*&order=sort.asc,name.asc&active=eq.true', { role: admin ? 'service' : 'anon' });
    return json(res, 200, Array.isArray(rows) ? rows : []);
  }

  if (!admin) return bad(res, 401, 'Admin token required');

  if (req.method === 'POST') {
    const p = readBody(req);
    if (p.kind === 'delete') {
      if (!p.id) return bad(res, 400, 'id required');
      await supa(`products?${eqStr(p.id)}`, { method: 'DELETE', prefer: 'return=minimal' });
      return json(res, 200, { ok: true });
    }
    if (!p.id || !p.name || !p.pricing) return bad(res, 400, 'id, name and pricing are required');
    const id = String(p.id).trim();
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return bad(res, 400, 'id must be 1-80 chars (letters, digits, dash, underscore)');
    const row = {
      id,
      category: CATEGORIES.includes(p.category) ? p.category : 'graphic',
      name: clean(p.name, 120),
      tagline: clean(p.tagline, 300),
      note: p.note ? clean(p.note, 500) : null,
      icon: clean(p.icon || 'Package', 40),
      sort: intIn(p.sort, 0, 9999, 0),
      active: p.active !== false,
      pricing: sanitizePricing(p.pricing),
    };
    if (Object.keys(row.pricing).length === 0) return bad(res, 400, 'pricing has no valid fields');
    try {
      const rows = await supa('products', { method: 'POST', body: [row] });
      return json(res, 201, rows[0]);
    } catch (e) {
      if (e.status === 409) return bad(res, 409, 'A product with that id already exists');
      throw e;
    }
  }

  if (req.method === 'PUT') {
    const updates = readBody(req).products;
    if (!Array.isArray(updates)) return bad(res, 400, 'body.products array required');
    let count = 0;
    for (const u of updates) {
      if (!u || !u.id) continue;
      const fields = {};
      if (u.name !== undefined) fields.name = clean(u.name, 120);
      if (u.tagline !== undefined) fields.tagline = clean(u.tagline, 300);
      if (u.note !== undefined) fields.note = u.note ? clean(u.note, 500) : null;
      if (u.icon !== undefined) fields.icon = clean(u.icon, 40);
      if (u.category !== undefined && CATEGORIES.includes(u.category)) fields.category = u.category;
      if (u.active !== undefined) fields.active = u.active !== false;
      if (u.sort !== undefined) fields.sort = intIn(u.sort, 0, 9999, 0);
      if (u.pricing !== undefined) {
        const pricing = sanitizePricing(u.pricing);
        if (Object.keys(pricing).length) fields.pricing = pricing;
      }
      if (Object.keys(fields).length === 0) continue;
      await supa(`products?${eqStr(u.id)}`, { method: 'PATCH', body: fields });
      count++;
    }
    return json(res, 200, { ok: true, updated: count });
  }

  return bad(res, 405, 'GET, POST or PUT only');
}

export default on(products);
