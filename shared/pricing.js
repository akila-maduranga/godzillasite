/* Pricing rules for the store. One implementation is used by the browser
   (to show prices) and by the order API (to charge), so the total a customer
   sees is exactly the total that is stored. Prices are always whole rupees.

   A product's `pricing` object has a `kind`:
     flat   — one price per order line (optionally a lower bundled rate)
     unit   — price per unit, with optional bulk and bundled rates
     tiered — the quantity selects a tier (e.g. 15 / 25 / 50 items)
     bundle — a fixed set of other products sold together at one price */
import { PRICING_KINDS, BUNDLE_KIND } from './catalog.js';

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

// a bundle holds several services at once: it counts as that many items
// toward Package & Save (buying a package is bundling in itself)
export function lineQty(product, qty) {
  const pr = product.pricing || {};
  return pr.kind === BUNDLE_KIND ? Math.max(1, (pr.items || []).length) * qty : qty;
}

export function unitPrice(product, qty, packageMode) {
  const pr = product.pricing || {};
  if (pr.kind === BUNDLE_KIND) return num(pr.standard);
  if (pr.kind === 'tiered') {
    const t = tierFor(pr, qty);
    return t ? num(packageMode && t.packageRate != null ? t.packageRate : t.standard) : 0;
  }
  if (pr.kind === 'unit' && pr.bulkRate != null && pr.bulkMin && qty >= num(pr.bulkMin)) return num(pr.bulkRate);
  return num(packageMode && pr.packageRate != null ? pr.packageRate : pr.standard);
}

export function lineTotal(product, qty, packageMode) {
  const pr = product.pricing || {};
  if (pr.kind === BUNDLE_KIND) return unitPrice(product, qty, packageMode) * qty;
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

  const pkg = isPackageMode(items.reduce((n, i) => n + lineQty(get(i.productId), i.qty), 0), packageMinQty);
  const lines = items.map(i => {
    const product = get(i.productId);
    const unitPrice_ = Math.round(unitPrice(product, i.qty, pkg));
    const multiple = product.pricing.kind === BUNDLE_KIND || product.pricing.kind === 'tiered' ? 1 : i.qty;
    return { productId: i.productId, name: product.name, qty: i.qty, unitPrice: unitPrice_, total: unitPrice_ * multiple };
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
  if (PRICING_KINDS.includes(pr.kind) || pr.kind === BUNDLE_KIND) out.kind = pr.kind;
  for (const k of ['unit', 'unitPlural', 'label']) if (pr[k] != null && String(pr[k]).trim()) out[k] = String(pr[k]).trim().slice(0, 40);
  for (const k of AMOUNTS) if (pr[k] != null && Number.isFinite(Number(pr[k]))) out[k] = cap(pr[k]);
  if (Array.isArray(pr.includes)) out.includes = pr.includes.slice(0, 12).map(x => String(x).slice(0, 120));
  // bundle: the ids of the products it contains (2–10, stored as slugs)
  if (Array.isArray(pr.items) && pr.kind === BUNDLE_KIND) {
    out.items = pr.items.slice(0, 10)
      .map(x => typeof x === 'object' && x != null ? x.id : x)
      .map(x => String(x == null ? '' : x).toLowerCase().trim().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80))
      .filter(Boolean);
  }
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
