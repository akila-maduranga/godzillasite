/* Pricing rules for the store. One implementation is used by the browser
   (to show prices) and by the order API (to charge), so the total a customer
   sees is exactly the total that is stored. Prices are always whole rupees.

   A product's `pricing` object has a `kind`:
     flat   — one price per order line (optionally a lower bundled rate)
     unit   — price per unit, with optional bulk and bundled rates
     tiered — the quantity selects a tier (e.g. 15 / 25 / 50 items) */
import { PRICING_KINDS } from './catalog.js';

const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

export function tierFor(pricing, qty) {
  const tiers = (pricing && pricing.tiers) || [];
  // the first (smallest) tier whose cap covers the quantity
  return tiers.find(t => qty <= num(t.items)) || tiers[tiers.length - 1] || null;
}

// true once the package holds enough items for the Package & Save rates
export function isPackageMode(totalQty, packageMinQty) {
  return totalQty >= (num(packageMinQty) || 2);
}

export function unitPrice(product, qty, packageMode) {
  const pr = product.pricing || {};
  if (pr.kind === 'tiered') {
    const t = tierFor(pr, qty);
    return t ? num(packageMode && t.packageRate != null ? t.packageRate : t.standard) : 0;
  }
  if (pr.kind === 'unit' && pr.bulkRate != null && pr.bulkMin && qty >= num(pr.bulkMin)) return num(pr.bulkRate);
  return num(packageMode && pr.packageRate != null ? pr.packageRate : pr.standard);
}

export function lineTotal(product, qty, packageMode) {
  const pr = product.pricing || {};
  if (pr.kind === 'tiered') return unitPrice(product, qty, packageMode);
  return unitPrice(product, qty, packageMode) * qty;
}

// starting quantity and the largest quantity a card may offer
export function qtyBounds(product) {
  const pr = product.pricing || {};
  if (pr.kind === 'tiered') {
    const max = Math.max(1, ...(pr.tiers || []).map(t => num(t.items)));
    return { qty: Math.min(max, Math.max(1, num(pr.defaultQty) || 1)), max, tiered: true };
  }
  const max = Math.max(1, num(pr.maxQty ?? pr.max) || 1);
  return { qty: Math.min(max, Math.max(1, num(pr.defaultQty) || 1)), max, tiered: false };
}

// Price a list of { productId, qty } against a catalogue.
//   productsById: Map or plain object of active products
//   packageMinQty: items needed before the bundled rates apply
// Returns { ok: true, lines, total } or { ok: false, error }.
export function quote(rawItems, productsById, { packageMinQty = 2 } = {}) {
  const items = (Array.isArray(rawItems) ? rawItems : [])
    .filter(i => i && typeof i === 'object' && i.productId != null)
    .slice(0, 50)
    .map(i => {
      const q = Math.round(Number(i.qty));
      return { productId: String(i.productId), qty: Number.isFinite(q) && q > 0 ? Math.min(999, q) : 1 };
    });
  if (!items.length) return { ok: false, error: 'Your package is empty.' };

  const get = id => (typeof productsById.get === 'function' ? productsById.get(id) : productsById[id]);
  if (items.some(i => !get(i.productId))) {
    return { ok: false, error: 'Some services in your package are no longer available. Please reload the store and try again.' };
  }

  const pkg = isPackageMode(items.reduce((n, i) => n + i.qty, 0), packageMinQty);
  const lines = items.map(i => {
    const product = get(i.productId);
    const unitPrice_ = Math.round(unitPrice(product, i.qty, pkg));
    return { productId: i.productId, name: product.name, qty: i.qty, unitPrice: unitPrice_, total: unitPrice_ * (product.pricing.kind === 'tiered' ? 1 : i.qty) };
  });
  return { ok: true, lines, total: lines.reduce((s, l) => s + l.total, 0), packageMode: pkg };
}

// ---- pricing object sanitation (admin input -> stored jsonb) ----
const AMOUNTS = ['standard', 'packageRate', 'bulkRate', 'bulkMin', 'min', 'max', 'maxQty', 'defaultQty'];
const cap = n => Math.max(0, Math.min(100000000, Math.round(Number(n) || 0)));

// Keeps only known keys with sane values. Returns {} when nothing usable is left.
export function sanitizePricing(pr) {
  const out = {};
  if (!pr || typeof pr !== 'object' || Array.isArray(pr)) return out;
  if (PRICING_KINDS.includes(pr.kind)) out.kind = pr.kind;
  for (const k of ['unit', 'unitPlural', 'label']) if (pr[k] != null && String(pr[k]).trim()) out[k] = String(pr[k]).trim().slice(0, 40);
  for (const k of AMOUNTS) if (pr[k] != null && Number.isFinite(Number(pr[k]))) out[k] = cap(pr[k]);
  if (Array.isArray(pr.includes)) out.includes = pr.includes.slice(0, 12).map(x => String(x).slice(0, 120));
  if (Array.isArray(pr.tiers)) {
    out.tiers = pr.tiers.slice(0, 20).filter(t => t && typeof t === 'object').map(t => {
      const r = {};
      if (t.label != null) r.label = String(t.label).slice(0, 60);
      if (t.short != null) r.short = String(t.short).slice(0, 20);
      for (const k of ['items', 'standard', 'packageRate']) if (t[k] != null && Number.isFinite(Number(t[k]))) r[k] = cap(t[k]);
      return r;
    });
  }
  return out;
}
