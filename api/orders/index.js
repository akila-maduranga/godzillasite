// GET  /api/orders         — admin only: list orders (newest first)
// POST /api/orders         — public: submit a package/contact order
// PATCH /api/orders        — admin only: update status of an order
export default async function handler(req, res) {
  const { json, supa, isAdmin, bad, eqStr, qLimit, clean } = require('./_lib');

  if (req.method === 'POST') {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    const email = String(b.email || '').trim();
    if (!name || !email) return bad(res, 400, 'name and email are required');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return bad(res, 400, 'invalid email');
    const items = Array.isArray(b.items)
      ? b.items.filter(i => i && i.productId).slice(0, 50) : [];
    for (const it of items) {
      it.qty = Math.max(1, Math.min(999, Number(it.qty) || 1));
      it.unitPrice = Math.max(0, Number(it.unitPrice) || 0);
      it.total = Math.round(it.qty * it.unitPrice);
      it.productId = clean(it.productId, 60);
      it.name = clean(it.name || '', 120);
    }
    try {
      const rows = await supa('orders', {
        method: 'POST',
        body: [{
          kind: b.kind === 'contact' ? 'contact' : 'package',
          customer_name: name.slice(0, 200),
          email: email.slice(0, 200),
          phone: b.phone ? String(b.phone).slice(0, 60) : null,
          message: b.message ? String(b.message).slice(0, 4000) : null,
          items: items.map(i => ({
            productId: String(i.productId).slice(0, 60),
            name: String(i.name || '').slice(0, 120),
            qty: i.qty, unitPrice: i.unitPrice, total: i.total,
          })),
          total: items.reduce((s, i) => s + i.total, 0),
          currency: b.currency || 'LKR',
        }],
      });
      return json(res, 201, { ok: true, id: rows[0] && rows[0].id });
    } catch (e) {
      return bad(res, 502, 'Could not save the order: ' + e.message);
    }
  }

  if (!isAdmin(req)) return bad(res, 401, 'Admin token required');

  if (req.method === 'GET') {
    const limit = qLimit(req.query.limit, 200, 100);
    try {
      const rows = await supa(`orders?select=*&order=created_at.desc&limit=${limit}`);
      return json(res, 200, rows || []);
    } catch (e) {
      return bad(res, 502, 'Could not load orders: ' + e.message);
    }
  }

  if (req.method === 'PATCH') {
    const id = req.body && req.body.id;
    const status = req.body && req.body.status;
    const allowed = ['new', 'contacted', 'won', 'archived'];
    if (!id || !allowed.includes(status)) return bad(res, 400, 'id and valid status required');
    const oid = clean(id, 60);
    try {
      await supa(`orders?id=eq.${encodeURIComponent(oid)}`, { method: 'PATCH', body: { status } });
      return json(res, 200, { ok: true });
    } catch (e) {
      return bad(res, 502, 'Could not update: ' + e.message);
    }
  }

  return bad(res, 405, 'GET, POST or PATCH only');
}
