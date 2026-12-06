// GET /api/admin — admin only. Everything the panel needs on start-up in a
// single response: settings, all editable rows (listed or not), the orders, the dashboard
// figures, and which environment variables are set and whether the database
// answers — so a misconfiguration is visible instead of silent.
import { isAdmin } from '../auth.js';
import { envStatus } from '../env.js';
import { allow, json } from '../http.js';
import { checkDatabase, getSnapshot, listEntity, listOrders, readStats } from '../repo.js';

const LISTS = { products: 'products', services: 'services', projects: 'portfolio_projects', logos: 'client_logos', testimonials: 'testimonials' };

export async function handler(req, res) {
  allow(req, res, ['GET']);
  if (!isAdmin(req)) return json(res, 401, { error: 'Admin token required' });

  const snapshot = await getSnapshot(); // make sure there is a snapshot to report on
  const entries = Object.entries(LISTS);
  // the panel must open even when the database is down or a table is missing:
  // a failed list comes back empty and the health block says why
  const [loaded, stats, database, orders] = await Promise.all([
    Promise.all(entries.map(([, name]) => listEntity(name).catch(() => []))),
    readStats(),
    checkDatabase(),
    listOrders(200).catch(() => []),
  ]);

  return json(res, 200, {
    ...Object.fromEntries(entries.map(([key], i) => [key, loaded[i]])),
    config: snapshot.config,
    orders,
    stats,
    health: {
      env: envStatus(),                        // which variables are set (booleans only)
      database,                                // 'ok' | 'down'
      serving: snapshot.source,                // 'database' data or the bundled 'seed' copy
    },
  });
}
