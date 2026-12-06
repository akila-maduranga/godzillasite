// POST /api/orders — public: submit a package / contact enquiry
// GET  /api/orders — admin only: list orders (newest first)
// PUT  /api/orders?id=<id>&status=<status> — admin only: change an order's status
import { isAdmin } from '../auth.js';
import { allow, json, readBody } from '../http.js';
import { clean, intIn } from '../inputs.js';
import { catalogueById, getSnapshot, insertOrder, listOrders, setOrderStatus } from '../repo.js';
import { ORDER_STATUSES } from '../../shared/catalog.js';
import { quote } from '../../shared/pricing.js';

// Prices are re-computed server-side from the CURRENT catalogue, with the
// same quote() the browser uses, so the total a customer saw is exactly the
// total that is stored — a client cannot send a made-up price.
export async function handler(req, res) {
  if (req.method === 'POST') {
    const b = readBody(req);
    // honeypot: real visitors never see or fill this field
    if (b.website) return json(res, 201, { ok: true, id: null });
    const name = clean(b.name, 200).trim();
    const email = clean(b.email, 200).trim();
    if (!name || !email) return json(res, 400, { error: 'name and email are required' });
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, { error: 'invalid email' });
    const kind = b.kind === 'contact' ? 'contact' : 'package';

    let items = [];
    let total = 0;
    const displayCurrency = b.currency === 'USD' ? 'USD' : 'LKR';
    if (kind === 'package') {
      const snapshot = await getSnapshot();
      if (snapshot.config.storeOpen === false) return json(res, 400, { error: 'The store is temporarily closed for new orders. Please contact us directly.', storeClosed: true });
      const priced = quote(b.items, catalogueById(snapshot.products), { packageMinQty: snapshot.config.packageMinQty });
      if (!priced.ok) return json(res, 400, { error: priced.error });
      ({ lines: items, total } = priced);
    }

    const id = await insertOrder({
      kind,
      customer_name: name,
      email,
      phone: b.phone ? clean(b.phone, 60).trim() : null,
      message: b.message ? clean(b.message, 4000).trim() : null,
      items,
      total,
      currency: 'LKR',            // totals are always stored in rupees
      display_currency: displayCurrency,
    });
    return json(res, 201, { ok: true, id });
  }

  allow(req, res, ['GET', 'PUT']);
  if (!isAdmin(req)) return json(res, 401, { error: 'Admin token required' });

  if (req.method === 'GET') {
    const limit = intIn(req.query && req.query.limit, 1, 200, 100);
    return json(res, 200, await listOrders(limit));
  }

  const { id, status } = req.query || {};
  if (!ORDER_STATUSES.includes(status) || !/^[a-fA-F0-9-]{36}$/.test(String(id || ''))) {
    return json(res, 400, { error: 'id and a valid status are required' });
  }
  return json(res, 200, await setOrderStatus(id, status));
}
