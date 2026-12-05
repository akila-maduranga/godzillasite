// POST  /api/orders   — public: submit a package / contact enquiry
// GET   /api/orders   — admin only: list orders (newest first)
// PATCH /api/orders   — admin only: update the status of an order
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa } from '../../lib/server/db.js';
import { isAdmin } from '../../lib/server/auth.js';
import { clean, intIn } from '../../lib/server/inputs.js';

const STATUSES = ['new', 'contacted', 'won', 'archived'];

// Prices are re-computed server-side from the CURRENT catalogue so a client
// cannot send a made-up unit price through to the admin dashboard. Package &
// Save rates apply once the bundle reaches the configured minimum quantity.
async function priceItems(rawItems, packageMinQty) {
  const items = (Array.isArray(rawItems) ? rawItems : [])
    .filter(i => i && typeof i === 'object' && i.productId)
    .slice(0, 50)
    .map(i => ({ productId: clean(i.productId, 60), qty: intIn(i.qty, 1, 999, 1) }));
  if (!items.length) return [];
  const ids = [...new Set(items.map(i => i.productId))].filter(id => /^[a-zA-Z0-9_-]{1,80}$/.test(id));
  const catalogue = ids.length
    ? await supa(`products?select=id,name,pricing&active=eq.true&id=in.(${ids.map(encodeURIComponent).join(',')})`)
    : [];
  const byId = new Map((catalogue || []).map(p => [p.id, p]));
  if (items.some(i => !byId.has(i.productId))) return null; // a product was removed or unlisted meanwhile
  const pkg = items.reduce((s, i) => s + i.qty, 0) >= packageMinQty;
  return items.map(i => {
    const p = byId.get(i.productId);
    const pr = p.pricing || {};
    const rate = t => Number(pkg && t.packageRate != null ? t.packageRate : t.standard) || 0;
    if (pr.kind === 'tiered') {
      const tiers = pr.tiers || [];
      const t = tiers.find(t => i.qty <= Number(t.items)) || tiers[tiers.length - 1];
      const total = t ? Math.round(rate(t)) : 0;
      return { productId: i.productId, name: clean(p.name, 120), qty: i.qty, unitPrice: total, total };
    }
    let unit = rate(pr);
    if (pr.kind === 'unit' && pr.bulkRate != null && pr.bulkMin && i.qty >= pr.bulkMin) unit = Number(pr.bulkRate) || 0;
    unit = Math.round(unit);
    return { productId: i.productId, name: clean(p.name, 120), qty: i.qty, unitPrice: unit, total: unit * i.qty };
  });
}

async function orders(req, res) {
  if (req.method === 'POST') {
    const b = readBody(req);
    const name = clean(b.name, 200).trim();
    const email = clean(b.email, 200).trim();
    if (!name || !email) return bad(res, 400, 'name and email are required');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 400, 'invalid email');
    const kind = b.kind === 'contact' ? 'contact' : 'package';

    let items = [];
    if (kind === 'package') {
      let minQty = 2;
      try {
        const cfg = await supa('site_config?key=eq.site&select=value');
        minQty = intIn(cfg && cfg[0] && cfg[0].value && cfg[0].value.packageMinQty, 2, 50, 2);
      } catch { /* default threshold */ }
      items = await priceItems(b.items, minQty);
      if (items === null) return bad(res, 400, 'Some services in your package are no longer available. Please reload the store and try again.');
      if (!items.length) return bad(res, 400, 'your package is empty');
    }
    const rows = await supa('orders', {
      method: 'POST',
      body: [{
        kind,
        customer_name: name,
        email,
        phone: b.phone ? clean(b.phone, 60) : null,
        message: b.message ? clean(b.message, 4000) : null,
        items,
        total: items.reduce((s, i) => s + i.total, 0),
        currency: 'LKR',
      }],
    });
    return json(res, 201, { ok: true, id: rows && rows[0] && rows[0].id });
  }

  if (!isAdmin(req)) return bad(res, 401, 'Admin token required');

  if (req.method === 'GET') {
    const limit = Math.min(200, Math.max(1, intIn(req.query && req.query.limit, 1, 200, 100)));
    const rows = await supa(`orders?select=*&order=created_at.desc&limit=${limit}`);
    return json(res, 200, Array.isArray(rows) ? rows : []);
  }

  if (req.method === 'PATCH') {
    const b = readBody(req);
    if (!b.id || !STATUSES.includes(b.status)) return bad(res, 400, 'id and valid status required');
    const id = clean(b.id, 60);
    if (!/^[a-fA-F0-9-]{36}$/.test(id)) return bad(res, 400, 'invalid order id');
    await supa(`orders?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: b.status }, prefer: 'return=minimal' });
    return json(res, 200, { ok: true });
  }

  return bad(res, 405, 'GET, POST or PATCH only');
}

export default on(orders);
