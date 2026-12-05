// POST /api/stats — public: record a page-view event (fire and forget)
// GET  /api/stats — admin only: dashboard statistics
export default async function handler(req, res) {
  const { json, supa, isAdmin, bad, clean } = require('./_lib');

  if (req.method === 'POST') {
    const b = req.body || {};
    const page = String(b.page || '').slice(0, 60);
    if (!page) return bad(res, 400, 'page is required');
    try {
      await supa('page_views', {
        method: 'POST',
        body: [{
          page: clean(b.page, 60),
          referrer: b.referrer ? clean(b.referrer, 200) : null,
          visitor_id: clean(b.visitorId || 'anon', 60),
          session_id: b.sessionId ? clean(b.sessionId, 60) : null,
        }],
      });
    } catch (e) {
      // analytics must never break the site
    }
    return json(res, 204, {});
  }

  if (req.method === 'GET') {
    if (!isAdmin(req)) return bad(res, 401, 'Admin token required');
    try {
      const [views, daily, topPages, ordersRows] = await Promise.all([
        supa('page_views?select=*&limit=10000'),
        supa('v_views_daily?limit=90'),
        supa('v_top_pages?limit=8'),
        supa('orders?select=id,kind,customer_name,email,phone,message,items,total,currency,status,created_at&order=created_at.desc&limit=1000'),
      ]);
      const totalViews = views.length;
      const uniqueVisitors = new Set(views.map(v => v.visitor_id)).size;
      const now = Date.now();
      const day = 24 * 3600 * 1000;
      const viewsToday = views.filter(v => now - new Date(v.created_at).getTime() < day).length;
      const orders = ordersRows || [];
      const newOrders = orders.filter(o => o.status === 'new').length;
      const revenue = orders.filter(o => o.status !== 'archived')
        .reduce((s, o) => s + Number(o.total || 0), 0);
      return json(res, 200, {
        totalViews, uniqueVisitors, viewsToday,
        ordersCount: orders.length, newOrders, revenue,
        daily: daily || [], topPages: topPages || [], orders,
      });
    } catch (e) {
      return bad(res, 502, 'Could not load stats: ' + e.message);
    }
  }

  return bad(res, 405, 'GET or POST only');
}
