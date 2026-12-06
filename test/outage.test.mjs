// Database outages. This file runs in its own process (as every test file
// does), so it can cover the very first data load happening while the
// database is unreachable — the case where the bundled catalogue is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, call } from './helpers.mjs';
import { makeToken } from '../server/auth.js';
import { handler as ssr } from '../server/routes/ssr.js';
import { handler as ordersRoute } from '../server/routes/orders.js';
import { handler as adminRoute } from '../server/routes/admin.js';
import { on } from '../server/http.js';
import { withDefaults } from '../server/config.js';
import { dataChanged, getSnapshot } from '../server/repo.js';
import { SEED_DATA } from '../server/seed-data.generated.js';

// the JSON data block embedded in a rendered page
const state = html => JSON.parse(html.match(/<script type="application\/json" id="gc-state">([\s\S]*?)<\/script>/)[1]);

const orders = on(ordersRoute);

test('database outage: the public site keeps working on the bundled catalogue', async t => {
  const { setDown, db } = await setup(t);
  setDown(true);
  const snap = await getSnapshot();
  assert.equal(snap.source, 'seed');
  assert.equal(snap.degraded, true);
  assert.equal(snap.products.length, SEED_DATA.products.length);
  assert.equal(snap.config.contactEmail, withDefaults(null).contactEmail);
  assert.equal(state((await call(ssr, 'GET', '/api/ssr?page=store')).text).products.length, SEED_DATA.products.length);
  // nothing can be saved: the customer is told so instead of losing the order silently
  const order = await call(orders, 'POST', '/api/orders', { body: { name: 'B', email: 'b@x.co', items: [{ productId: 'paper-card', qty: 1 }] } });
  assert.equal(order.status, 503);
  assert.equal(db.orders.length, 0);
  // the admin panel still opens and reports the outage
  const panel = await call(on(adminRoute), 'GET', '/api/admin', { headers: { authorization: `Bearer ${(await import('../server/auth.js')).makeToken()}` } });
  assert.equal(panel.status, 200);
  assert.equal(panel.json.health.database, 'down');
  assert.equal(panel.json.health.serving, 'seed');
  // the database is back: the next read returns to live data
  setDown(false);
  dataChanged();
  const back = await getSnapshot();
  assert.equal(back.source, 'db');
  assert.equal(back.degraded, false);
});

test('database outage after a good read: the last good data is kept until the database answers again', async t => {
  const { setDown } = await setup(t);
  assert.equal((await getSnapshot()).source, 'db');
  setDown(true);
  dataChanged();
  const stale = await getSnapshot();
  assert.equal(stale.source, 'db');
  assert.equal(stale.degraded, true);
  assert.equal(stale.products.length, SEED_DATA.products.length);
  setDown(false);
  dataChanged();
  assert.equal((await getSnapshot()).degraded, false);
});
