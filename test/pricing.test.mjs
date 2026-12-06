// Pricing rules and the sanitation of admin pricing input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { isPackageMode, lineTotal, qtyBounds, quote, sanitizePricing, tierFor, unitPrice } from '../shared/pricing.js';
import { SEED_DATA } from '../server/seed-data.generated.js';

const byId = id => SEED_DATA.products.find(p => p.id === id);
const tiered = byId('web-upload');
const unit = byId('artwork');        // priced per item, with a bulk and a bundled rate
const flat = byId('paper-card');     // one price per item, lower when bundled
const oneOff = byId('digital-card'); // one purchase, no stepper

test('tiered: the quantity selects the first tier whose cap covers it', () => {
  const tiers = tiered.pricing.tiers;
  assert.equal(tierFor(tiered.pricing, 1), tiers[0]);
  assert.equal(tierFor(tiered.pricing, tiers[0].items), tiers[0]);
  assert.equal(tierFor(tiered.pricing, tiers[0].items + 1), tiers[1]);
  // above the largest tier the largest size is used
  assert.equal(tierFor(tiered.pricing, 9999), tiers[tiers.length - 1]);
  assert.equal(tierFor({}, 5), null);
});

test('tiered: a package is priced as a whole, not per item', () => {
  const t = tiered.pricing.tiers[1];
  assert.equal(lineTotal(tiered, t.items, false), t.standard);
  assert.equal(lineTotal(tiered, t.items, true), t.packageRate);
});

test('flat: one price, lower when bundled', () => {
  assert.equal(lineTotal(flat, 2, false), flat.pricing.standard * 2);
  assert.equal(lineTotal(flat, 2, true), flat.pricing.packageRate * 2);
  // a one-purchase product has no stepper
  assert.deepEqual(qtyBounds(oneOff), { qty: 1, max: 1, tiered: false });
  assert.equal(qtyBounds(flat).max, flat.pricing.maxQty);
});

test('unit: quantity times the price, bulk rate from the minimum, bundled rate in a package', () => {
  const pr = unit.pricing;
  assert.equal(unitPrice(unit, unit.pricing.bulkMin, false), unit.pricing.bulkRate);
  assert.equal(unitPrice(unit, unit.pricing.bulkMin - 1, false), unit.pricing.standard);
  assert.equal(lineTotal(unit, 3, false), unit.pricing.standard * 3);
  assert.equal(lineTotal(unit, 3, true), unit.pricing.packageRate * 3);
});

test('quantity limits: never below 1, never above the maximum', () => {
  const { max } = qtyBounds(unit);
  assert.equal(qtyBounds(unit).qty, 1);
  assert.equal(qtyBounds({ pricing: { kind: 'unit', standard: 5, maxQty: 4, defaultQty: 99 } }).qty, 4);
  assert.equal(qtyBounds({ pricing: { kind: 'unit', standard: 5, maxQty: 4, defaultQty: 0 } }).qty, 1);
  assert.equal(max >= 1, true);
});

test('Package & Save applies once the package holds enough items', () => {
  assert.equal(isPackageMode(1, 2), false);
  assert.equal(isPackageMode(2, 2), true);
  // no setting: two items
  assert.equal(isPackageMode(2, undefined), true);
  assert.equal(isPackageMode(1, undefined), false);
});

test('quote(): the total is the sum of the priced lines', () => {
  const q = quote([{ productId: unit.id, qty: 3 }, { productId: flat.id, qty: 1 }], new Map(SEED_DATA.products.map(p => [p.id, p])));
  assert.equal(q.ok, true);
  assert.equal(q.total, q.lines.reduce((s, l) => s + l.total, 0));
  // 4 items: Package & Save rates for every line that has one
  assert.equal(q.packageMode, true);
  assert.equal(q.total, unit.pricing.packageRate * 3 + flat.pricing.packageRate);
  assert.deepEqual(q.lines.map(l => l.productId), [unit.id, flat.id]);
});

test('quote(): a single line is not a package and pays the standard rate', () => {
  const q = quote([{ productId: flat.id, qty: 1 }], new Map(SEED_DATA.products.map(p => [p.id, p])));
  assert.equal(q.packageMode, false);
  assert.equal(q.lines[0].total, flat.pricing.standard);
});

test('quote(): a price sent by the customer is ignored — the catalogue decides', () => {
  const items = [{ productId: flat.id, qty: 1, unitPrice: 1, total: 1 }];
  const q = quote(items, new Map(SEED_DATA.products.map(p => [p.id, p])));
  assert.equal(q.total, flat.pricing.standard);
  assert.equal(q.lines[0].unitPrice, flat.pricing.standard);
});

test('quote(): unusable input is refused or made safe', () => {
  const map = new Map(SEED_DATA.products.map(p => [p.id, p]));
  assert.deepEqual(quote([], map), { ok: false, error: 'Your package is empty.' });
  assert.equal(quote('nope', map).ok, false);
  assert.equal(quote([{ productId: 'does-not-exist', qty: 1 }], map).ok, false);
  const q = quote([{ productId: unit.id, qty: -4 }, { productId: unit.id, qty: 1e9 }, null, 'x'], map);
  assert.deepEqual(q.lines.map(l => l.qty), [1, 999]);
});

test('sanitizePricing(): keeps known fields, drops the rest, caps amounts', () => {
  const s = sanitizePricing({
    kind: 'unit', standard: '1500.6', unit: ' flyer ', maxQty: 100000000000, evil: '<script>',
    tiers: 'not a list', includes: ['a', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14],
  });
  assert.deepEqual(s, {
    kind: 'unit', standard: 1501, unit: 'flyer', maxQty: 100000000,
    includes: ['a', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'],
  });
});

test('sanitizePricing(): tiers keep numbers as numbers', () => {
  const s = sanitizePricing({ kind: 'tiered', tiers: [{ items: '15', standard: '6500', packageRate: 5500, junk: 1 }, null, { items: 'abc' }] });
  assert.equal(s.kind, 'tiered');
  assert.deepEqual(s.tiers[0], { items: 15, standard: 6500, packageRate: 5500 });
  assert.equal(s.tiers.length, 2);
  assert.deepEqual(Object.keys(s.tiers[1]), []);
});

test('sanitizePricing(): nothing usable gives an empty object', () => {
  for (const v of [null, undefined, 'x', 5, [], { kind: 'weird' }, { standard: 'abc' }]) assert.deepEqual(sanitizePricing(v), {});
});
