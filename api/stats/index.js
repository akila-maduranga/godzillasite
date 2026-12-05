// POST /api/stats — public: record a page-view event (fire and forget)
// GET  /api/stats — admin only: dashboard statistics
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa } from '../../lib/server/db.js';
import { isAdmin } from '../../lib/server/auth.js';
import { clean } from '../../lib/server/inputs.js';

async function stats(req, res) {
  if (req.method === 'POST') {
    const b = readBody(req);
    if (!b.page) return bad(res, 400, 'page is required');
    try {
      await supa('page_views', {
        method: 'POST',
        body: [{
          page: clean(b.page, 60),
          referrer: b.referrer ? clean(b.referrer, 200) : null,
          visitor_id: clean(b.visitorId || 'anon', 60),
          session_id: b.sessionId ? clean(b.sessionId, 60) : null,
        }],
        prefer: 'return=minimal',
      });
    } catch {
      // analytics must never break the site
    }
    // 204 must not carry a body — sending JSON with it throws on some runtimes
    return json(res, 200, { ok: true });
  }

  if (req.method === 'GET') {
    if (!isAdmin(req)) return bad(res, 401, 'Admin token required');
    const [views, daily, topPages, ordersRows, topProducts, referrerRows, productsRows, servicesRows] = await Promise.all([
      supa('page_views?select=visitor_id,referrer,page,created_at&order=created_at.desc&limit=10000').catch(() => []),
      supa('v_views_daily?limit=90').catch(() => []),
      supa('v_top_pages?limit=8').catch(() => []),
      supa('orders?select=id,kind,customer_name,email,phone,message,items,total,currency,status,created_at&order=created_at.desc&limit=1000').catch(() => []),
      supa('v_top_products?limit=8').catch(() => []),
      supa('page_views?select=referrer,visitor_id&limit=10000').catch(() => []),
      supa('products?select=id,active').catch(() => []),
      supa('services?select=id,active').catch(() => []),
    ]);
    const viewRows = Array.isArray(views) ? views : [];
    const totalViews = viewRows.length;
    const uniqueVisitors = new Set(viewRows.map(v => v.visitor_id)).size;
    const now = Date.now();
    const day = 24 * 3600 * 1000;
    const viewsToday = viewRows.filter(v => now - new Date(v.created_at).getTime() < day).length;
    const orders = Array.isArray(ordersRows) ? ordersRows : [];
    const newOrders = orders.filter(o => o.status === 'new').length;
    const wonOrders = orders.filter(o => o.status === 'won').length;
    const revenue = orders.filter(o => o.status !== 'archived').reduce((s, o) => s + (Number(o.total) || 0), 0);
    // referrers ranked by distinct visitors (blank referrer = 'direct')
    const refMap = new Map();
    for (const r of (Array.isArray(referrerRows) ? referrerRows : [])) {
      let host = 'direct';
      try { if (r.referrer) host = new URL(r.referrer).hostname; } catch { host = 'other'; }
      const e = refMap.get(host) || { visitors: new Set() };
      e.visitors.add(r.visitor_id);
      refMap.set(host, e);
    }
    const topReferrers = [...refMap.entries()]
      .map(([referrer, e]) => ({ referrer, visitors: e.visitors.size }))
      .sort((a, b) => b.visitors - a.visitors).slice(0, 8);
    const statusCounts = {};
    for (const o of orders) statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
    const products = Array.isArray(productsRows) ? productsRows : [];
    const servicesList = Array.isArray(servicesRows) ? servicesRows : [];
    return json(res, 200, {
      totalViews, uniqueVisitors, viewsToday,
      ordersCount: orders.length, newOrders, wonOrders, revenue,
      lastOrder: orders[0] || null,
      statusCounts, topReferrers,
      productsTotal: products.length,
      productsActive: products.filter(p => p.active !== false).length,
      servicesTotal: servicesList.length,
      servicesActive: servicesList.filter(x => x.active !== false).length,
      daily: Array.isArray(daily) ? daily : [],
      topPages: Array.isArray(topPages) ? topPages : [],
      topProducts: Array.isArray(topProducts) ? topProducts : [],
      orders,
    });
  }

  return bad(res, 405, 'GET or POST only');
}

export default on(stats);
