// GET  /api/products        — active products for the public store
// PUT  /api/products        — admin only: bulk-replace the editable fields
// POST /api/products        — admin only: create a new product
export default async function handler(req, res) {
  const { json, supa, isAdmin, bad, eqStr, clean } = require('./_lib');

  if (req.method === 'GET') {
    try {
      const rows = await supa('products?select=*&order=sort.asc', { role: 'anon' });
      return json(res, 200, rows || []);
    } catch (e) {
      return bad(res, 502, 'Products unavailable: ' + e.message);
    }
  }

  if (!isAdmin(req)) return bad(res, 401, 'Admin token required');

  if (req.method === 'POST') {
    const p = req.body || {};
    if (!p.id || !p.name || !p.pricing) return bad(res, 400, 'id, name and pricing are required');
    try {
      const id = String(p.id).trim();
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return bad(res, 400, 'id must be 1-80 chars (letters, digits, dash, underscore)');
      const pricing = p.pricing && typeof p.pricing === 'object' && !Array.isArray(p.pricing) ? p.pricing : null;
      if (!pricing) return bad(res, 400, 'pricing must be an object');
      const rows = await supa('products', {
        method: 'POST',
        body: [{
          id,
          category: ['graphic', 'logo', 'web'].includes(p.category) ? p.category : 'graphic',
          name: clean(p.name, 120),
          tagline: clean(p.tagline, 300),
          note: p.note ? clean(p.note, 500) : null,
          icon: clean(p.icon || 'Package', 40),
          sort: Math.max(0, Math.min(9999, Number(p.sort) || 0)),
          active: p.active !== false,
          pricing,
        }],
      });
      return json(res, 201, rows[0]);
    } catch (e) {
      if (String(e.message).includes('409') || String(e.message).includes('duplicate'))
        return bad(res, 409, 'A product with that id already exists');
      return bad(res, 502, 'Could not create: ' + e.message);
    }
  }

  if (req.method === 'PUT') {
    const updates = req.body && req.body.products;
    if (!Array.isArray(updates)) return bad(res, 400, 'body.products array required');
    try {
      const results = [];
      for (const u of updates) {
        if (!u.id) continue;
        const fields = {};
        for (const k of ['name', 'tagline', 'note', 'icon', 'category', 'active', 'sort', 'pricing']) {
          if (u[k] !== undefined) fields[k] = u[k];
        }
        if (Object.keys(fields).length === 0) continue;
        const rows = await supa(`products?${eqStr(u.id)}`, {
          method: 'PATCH', body: fields,
        });
        results.push(rows[0] || { id: u.id });
      }
      return json(res, 200, { ok: true, updated: results.length });
    } catch (e) {
      return bad(res, 502, 'Could not update: ' + e.message);
    }
  }

  return bad(res, 405, 'GET, POST or PUT only');
}
