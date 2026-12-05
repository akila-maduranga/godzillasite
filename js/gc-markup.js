/* Godzilla Cinegraph — markup shared by the SSR function (Node) and the
   browser (js/site.js). Everything rendered here comes from the database
   (admin-editable text), so every value goes through esc()/safeUrl(). */

const CATEGORIES = { graphic: 'Graphic Design', logo: 'Logo Design', web: 'Web Management',
  social: 'Social Media Management', content: 'Content Creation', branding: 'Branding & Identity',
  video: 'Video & Motion', marketing: 'Ads & Marketing', other: 'Other' };

const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// only absolute http(s) URLs or site-relative paths may reach href/src
function safeUrl(u) {
  const s = String(u == null ? '' : u).trim();
  if (/^https?:\/\//i.test(s)) return s.slice(0, 500);
  if (/^\/(?!\/)/.test(s)) return s.slice(0, 500);
  return null;
}

function money(n, currency = 'LKR', usdRate = 305) {
  const v = Number(n) || 0;
  if (currency === 'USD' && usdRate > 0) return '$' + Math.round(v / usdRate).toLocaleString('en-US');
  return 'Rs. ' + Math.round(v).toLocaleString('en-US');
}

const toKebab = s => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

// ---- pricing (same rules on the server and in the browser) ----
function unitPrice(p, qty, packageMode) {
  const pr = p.pricing || {};
  if (pr.kind === 'unit' && pr.bulkRate != null && pr.bulkMin && qty >= pr.bulkMin) return pr.bulkRate;
  return packageMode && pr.packageRate != null ? pr.packageRate : pr.standard;
}

function tierFor(p, qty) {
  const tiers = (p.pricing && p.pricing.tiers) || [];
  // the first (smallest) tier whose cap covers the quantity
  return tiers.find(t => qty <= (Number(t.items) || 0)) || tiers[tiers.length - 1] || null;
}

function lineTotal(p, qty, packageMode) {
  const pr = p.pricing || {};
  if (pr.kind === 'tiered') {
    const t = tierFor(p, qty);
    return t ? (packageMode && t.packageRate != null ? t.packageRate : t.standard) : 0;
  }
  return (Number(unitPrice(p, qty, packageMode)) || 0) * qty;
}

function qtyBounds(p) {
  const pr = p.pricing || {};
  const tiered = pr.kind === 'tiered';
  const max = tiered ? Math.max(...((pr.tiers || []).map(t => Number(t.items) || 0)), 1)
    : Math.max(1, Number(pr.maxQty ?? pr.max) || 1);
  const qty = Math.min(max, Math.max(1, Number(pr.defaultQty) || 1));
  return { qty, max, tiered };
}

function iconSvg(name, icons) {
  const svg = icons && icons[toKebab(name)];
  return svg ? `<span class="text-peri">${svg}</span>` : '';
}

function qtyControlHTML(p, e, icons) {
  const { qty, max, tiered } = qtyBounds(p);
  const svgMinus = (icons && icons.minus) || '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-minus h-4 w-4" aria-hidden="true"><path d="M5 12h14"></path></svg>';
  const svgPlus = (icons && icons.plus) || '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-plus h-4 w-4" aria-hidden="true"><path d="M5 12h14"></path><path d="M12 5v14"></path></svg>';
  if (tiered && (p.pricing.tiers || []).length) {
    const opts = p.pricing.tiers.map(t =>
      `<option value="${Number(t.items) || 0}"${Number(t.items) === qty ? ' selected' : ''}>${e(t.label || `Up to ${t.items} items`)}</option>`).join('');
    return `<select class="gc-tier" aria-label="${e(p.name)} package size">${opts}</select>`;
  }
  return `<div role="group" aria-label="${e(p.name)} quantity" class="inline-flex items-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.04] p-0.5">
      <button type="button" class="gc-dec flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white disabled:cursor-not-allowed disabled:opacity-30" aria-label="Decrease ${e(p.name)} quantity">${svgMinus}</button>
      <span aria-live="polite" class="gc-qty min-w-9 text-center text-sm font-semibold tabular-nums text-white">${qty}</span>
      <button type="button" class="gc-inc flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white disabled:cursor-not-allowed disabled:opacity-30" aria-label="Increase ${e(p.name)} quantity">${svgPlus}</button>
    </div>`;
}

// flat products that are one-off purchases (no packageRate, qty locked to 1)
// render without a stepper, exactly like "Digital Business Card" on the
// reference site
// all flat products on the reference render without a stepper: quantity is
// always 1 (the card shows only price + bundle line + Add button)
const isOneOff = p => (p.pricing || {}).kind === 'flat';

function cardHTML(p, opts = {}) {
  const { currency = 'LKR', usdRate = 305, icons = {} } = opts;
  const pr = p.pricing || {};
  const e = esc;
  const m = n => money(n, currency, usdRate);
  const { qty, max } = qtyBounds(p);
  const tiered = pr.kind === 'tiered';
  const oneOff = isOneOff(p);
  const firstTier = tiered ? (pr.tiers || [])[0] : null;
  // reference shows the default-quantity line total as the headline price for
  // unit products (carousel: 5 pages -> Rs. 3,250) and the flat standard price
  const priceMain = tiered ? `${m(firstTier ? firstTier.standard : 0)}+`
    : pr.kind === 'unit' ? m(lineTotal(p, qty, false)) : m(pr.standard);
  const per = pr.kind === 'unit'
    ? `${m(pr.standard)} per ${e(pr.unit)}${pr.bulkRate != null ? ` · bulk ${m(pr.bulkRate)} from ${e(pr.bulkMin)}` : ''}`
    : '';
  const save = tiered
    ? (firstTier && firstTier.packageRate != null ? Math.round((1 - firstTier.packageRate / firstTier.standard) * 100) : 0)
    : pr.packageRate != null && pr.standard ? Math.round((1 - pr.packageRate / pr.standard) * 100) : 0;
  const category = CATEGORIES[p.category] || 'Service';
  // bundle line — reference wording per pricing kind
  const bundleLine = pr.packageRate == null ? '' :
    pr.kind === 'unit'
      ? `<p class="gc-pkg mt-2 flex items-center gap-1.5 text-[11px] font-medium text-peri/80">${(icons && icons.lock) || ''}${m(pr.packageRate)} per ${e(pr.unit)} when bundled</p>`
      : `<p class="gc-pkg mt-2 flex items-center gap-1.5 text-[11px] font-medium text-peri/80">${(icons && icons.lock) || ''}${m(pr.packageRate)} when bundled with another service</p>`;
  const svgPlus = (icons && icons.plus) || '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-plus h-4 w-4" aria-hidden="true"><path d="M5 12h14"></path><path d="M12 5v14"></path></svg>';
  const lockIcon = (icons && icons.lock) || '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-lock h-3 w-3 shrink-0" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>';
  const pctIcon = (icons && icons['badge-percent']) || '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-badge-percent h-3 w-3" aria-hidden="true"><path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"></path><path d="m15 9-6 6"></path><path d="M9 9h.01"></path><path d="M15 15h.01"></path></svg>';

  // ---- tiered card: catalog setup, mirrors the reference layout ----
  if (tiered) {
    const tiers = pr.tiers || [];
    const cur = tierFor(p, qty) || tiers[0];
    const includes = (pr.includes || []).map(i => `<li class="flex items-center gap-1.5 text-[11px] leading-relaxed text-mist/70">${(icons && icons.check) || '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check mt-0.5 h-3 w-3 shrink-0 text-peri" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>'}${e(i)}</li>`).join('');
    const sizeBtns = tiers.map(t => `<button type="button" role="radio" aria-checked="${cur === t}" data-tier="${Number(t.items) || 0}" title="${e(t.label || `Up to ${t.items} items`)} · ${m(t.standard)}${t.items ? ` (${m(Math.round(t.standard / t.items))} per item)` : ''}" class="gc-tier-btn min-w-[86px] flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border px-3 py-2.5 text-center transition-all duration-300 ${cur === t ? 'border-peri/60 bg-gradient-to-b from-royal/30 to-twilight/30 text-white shadow-[0_0_18px_rgba(38,92,187,0.35)]' : 'border-white/10 bg-white/[0.03] text-white/55 hover:border-white/30 hover:text-white/85'}"><span class="text-xs font-semibold">${e(`${t.short || t.items} items`)}</span><span class="text-[10px] tabular-nums">${m(t.standard)}</span></button>`).join('');
    return `<article class="glass group relative flex flex-col overflow-hidden rounded-2xl p-5 transition-all duration-500 hover:-translate-y-1.5 hover:border-peri/35 hover:shadow-[0_20px_50px_rgba(38,92,187,0.25)] sm:p-6" data-product="${e(p.id)}" data-cat="${e(p.category)}">
  <div class="relative flex items-start justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6">${iconSvg(p.icon || 'Package', icons)}</span>
      <div class="min-w-0">
        <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${e(category)}</p>
        <h3 class="font-display mt-0.5 text-base font-semibold leading-tight text-white sm:text-lg">${e(p.name)}</h3>
      </div>
    </div>
    ${save > 0 ? `<span class="inline-flex shrink-0 items-center gap-1 rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">${pctIcon}Save ${save}% bundled</span>` : ''}
  </div>
  <p class="relative mt-3 text-sm leading-relaxed text-mist/70">${e(p.tagline || '')}</p>
  ${includes ? `<ul class="relative mt-3 space-y-1.5">${includes}</ul>` : ''}
  <div class="relative mt-4">
    <p class="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45">Catalog size</p>
    <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Catalog size">${sizeBtns}</div>
    <p class="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45">Variations per product</p>
    <div class="flex flex-wrap gap-2" role="radiogroup" aria-label="Variations per product">
      <div class="min-w-[104px] flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border border-peri/60 bg-gradient-to-b from-royal/30 to-twilight/30 px-3 py-2.5 text-center text-white shadow-[0_0_18px_rgba(38,92,187,0.35)]" title="Up to 3 variations · Free"><span class="text-xs font-semibold">Up to 3</span><span class="text-[10px]">Free</span></div>
      <div class="min-w-[104px] flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-center text-white/55" title="4 to 8 variations · Rs. 300 per product"><span class="text-xs font-semibold">4 to 8</span><span class="text-[10px]">+ Rs. 300/product</span></div>
      <div class="min-w-[104px] flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-center text-white/55" title="9+ variations · Rs. 600 per product"><span class="text-xs font-semibold">9+</span><span class="text-[10px]">+ Rs. 600/product</span></div>
    </div>
    <div class="mt-4 rounded-xl border border-white/8 bg-black/30 p-3 text-xs">
      <div class="flex justify-between text-white/60"><span class="gc-tier-label">${e(cur.label || '')}</span><span class="tabular-nums gc-price">${m(cur.standard)}</span></div>
      <div class="mt-2 flex items-center justify-between border-t border-white/8 pt-2 font-semibold text-white"><span>Estimated</span><span class="gc-line inline-block tabular-nums">${m(lineTotal(p, qty, false))}</span></div>
    </div>
    ${pr.packageRate != null ? `<p class="gc-pkg mt-2 flex items-center gap-1.5 text-[11px] font-medium text-peri/80">${lockIcon}${m(cur.packageRate)} when bundled with another service</p>` : ''}
  </div>
  <div class="relative mt-auto pt-5">
    <button type="button" class="glow-border gc-add flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-royal to-twilight text-sm font-semibold text-white shadow-[0_0_20px_rgba(38,92,187,0.3)] transition-all duration-300 hover:shadow-[0_0_34px_rgba(74,47,150,0.5)] active:scale-[0.98]" aria-label="Add ${e(p.name)} to your package">${svgPlus}Add to package</button>
  </div>
  <input type="hidden" class="gc-max" value="${max}">
  <input type="hidden" class="gc-qty-hidden" value="${qty}">
</article>`;
  }

  // ---- one-off flat card (e.g. Digital Business Card): price + Add only ----

  return `<article class="glass group relative flex flex-col overflow-hidden rounded-2xl p-5 transition-all duration-500 hover:-translate-y-1.5 hover:border-peri/35 hover:shadow-[0_20px_50px_rgba(38,92,187,0.25)] sm:p-6" data-product="${e(p.id)}" data-cat="${e(p.category)}">
  <div class="relative flex items-start justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6">${iconSvg(p.icon || 'Package', icons)}</span>
      <div class="min-w-0">
        <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${e(category)}</p>
        <h3 class="font-display mt-0.5 text-base font-semibold leading-tight text-white sm:text-lg">${e(p.name)}</h3>
      </div>
    </div>
    ${save > 0 ? `<span class="inline-flex shrink-0 items-center gap-1 rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">${pctIcon}Save ${save}% bundled</span>` : ''}
  </div>
  <p class="relative mt-3 text-sm leading-relaxed text-mist/70">${e(p.tagline || '')}</p>
  ${p.note ? `<p class="relative mt-2 text-[11px] leading-relaxed text-white/45">${e(p.note)}</p>` : ''}
  <div class="relative mt-4">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-display text-2xl font-bold text-white"><span class="gc-price inline-block tabular-nums">${priceMain}</span></span>
    </div>
    ${per ? `<p class="gc-per mt-1 text-[11px] tabular-nums text-white/45">${per}</p>` : ''}
    ${bundleLine}
  </div>
  <div class="relative mt-auto pt-5">
    ${oneOff ? '' : `<div class="mb-3 flex flex-wrap items-center justify-between gap-3">
      ${qtyControlHTML(p, e, icons)}
      <p class="gc-line text-right text-xs tabular-nums text-white/50">${m(lineTotal(p, qty, false))}</p>
    </div>`}
    <button type="button" class="glow-border gc-add flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-royal to-twilight text-sm font-semibold text-white shadow-[0_0_20px_rgba(38,92,187,0.3)] transition-all duration-300 hover:shadow-[0_0_34px_rgba(74,47,150,0.5)] active:scale-[0.98]" aria-label="Add ${e(p.name)} to your package">${svgPlus}Add to package</button>
  </div>
  <input type="hidden" class="gc-max" value="${max}">
</article>`;
}

// one line of the cart (package aside, mobile drawer)
function cartLineHTML(l, opts = {}) {
  const { currency = 'LKR', usdRate = 305, packageMinQty = 2 } = opts;
  const p = l.product || {};
  const m = n => money(n, currency, usdRate);
  const pr = p.pricing || {};
  const pkg = l.packageMode;
  let detail;
  if (pr.kind === 'tiered') {
    const t = tierFor(p, l.qty);
    detail = `${esc(t ? (t.label || `Up to ${t.items} items`) : l.qty)} package`;
  } else {
    detail = `${l.qty} × ${m(unitPrice(p, l.qty, pkg))}`;
  }
  const discount = pkg && lineTotal(p, l.qty, false) > lineTotal(p, l.qty, true);
  return `<div class="rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
    <div class="flex items-baseline justify-between gap-3">
      <p class="text-sm font-medium text-white/85">${esc(p.name)}</p>
      <p class="text-xs tabular-nums text-white/50">${detail}</p>
    </div>
    <p class="mt-1 text-xs tabular-nums text-white/45">Line total ${m(lineTotal(p, l.qty, pkg))}${discount ? ` <span class="text-peri/80">(Package &amp; Save applied)</span>` : ''}</p>
    <button type="button" class="gc-remove" data-remove="${esc(p.id)}" aria-label="Remove ${esc(p.name)} from your package">Remove</button>
  </div>`;
}


// ---- services page ----
// the six lucide icons the original /services cards used; admin can pick any
// of these names when creating a card
const SERVICE_ICONS = {
  "compass": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" class=\"lucide lucide-compass h-6 w-6 text-peri\" aria-hidden=\"true\"><path d=\"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z\"></path><circle cx=\"12\" cy=\"12\" r=\"10\"></circle></svg>",
  "clapperboard": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" class=\"lucide lucide-clapperboard h-6 w-6 text-peri\" aria-hidden=\"true\"><path d=\"M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z\"></path><path d=\"m6.2 5.3 3.1 3.9\"></path><path d=\"m12.4 3.4 3.1 4\"></path><path d=\"M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z\"></path></svg>",
  "film": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" class=\"lucide lucide-film h-6 w-6 text-peri\" aria-hidden=\"true\"><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"></rect><path d=\"M7 3v18\"></path><path d=\"M3 7.5h4\"></path><path d=\"M3 12h18\"></path><path d=\"M3 16.5h4\"></path><path d=\"M17 3v18\"></path><path d=\"M17 7.5h4\"></path><path d=\"M17 16.5h4\"></path></svg>",
  "camera": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" class=\"lucide lucide-camera h-6 w-6 text-peri\" aria-hidden=\"true\"><path d=\"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z\"></path><circle cx=\"12\" cy=\"13\" r=\"3\"></circle></svg>",
  "megaphone": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" class=\"lucide lucide-megaphone h-6 w-6 text-peri\" aria-hidden=\"true\"><path d=\"M11 6a13 13 0 0 0 8.4-2.8A1 1 0 0 1 21 4v12a1 1 0 0 1-1.6.8A13 13 0 0 0 11 14H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z\"></path><path d=\"M6 14a12 12 0 0 0 2.4 7.2 2 2 0 0 0 3.2-2.4A8 8 0 0 1 10 14\"></path><path d=\"M8 6v8\"></path></svg>",
  "users": "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" class=\"lucide lucide-users h-6 w-6 text-peri\" aria-hidden=\"true\"><path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"></path><path d=\"M16 3.128a4 4 0 0 1 0 7.744\"></path><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"></path><circle cx=\"9\" cy=\"7\" r=\"4\"></circle></svg>"
};

function serviceHTML(s, i, icons) {
  const e = esc;
  const svg = SERVICE_ICONS[s.icon] || SERVICE_ICONS.compass;
  const features = Array.isArray(s.features) ? s.features.slice(0, 12) : [];
  const link = safeUrl(s.link) || '/contact';
  const num = String((i || 0) + 1).padStart(2, '0');
  return `<article class="glass group relative overflow-hidden rounded-2xl p-7 transition-all duration-500 hover:-translate-y-2 hover:border-peri/35 hover:shadow-[0_24px_60px_rgba(38,92,187,0.28)] sm:p-8">
  <div aria-hidden="true" class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_0%,rgba(38,92,187,0.16),transparent_60%)] opacity-0 transition-opacity duration-500 group-hover:opacity-100"></div>
  <span class="font-display absolute right-6 top-5 text-sm font-bold tracking-widest text-white/12 transition-colors duration-500 group-hover:text-peri/50">${num}</span>
  <div class="relative">
    <div class="glow-border inline-flex h-13 w-13 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6">${svg}</div>
    <h3 class="font-display mt-6 text-xl font-semibold leading-snug text-white">${e(s.title)}</h3>
    ${s.description ? `<p class="mt-3 text-sm leading-relaxed text-mist/75">${e(s.description)}</p>` : ''}
    ${features.length ? `<ul class="mt-5 flex flex-wrap gap-2" aria-label="Related platforms">${features.map(f => `<li class="rounded-full border border-white/8 bg-white/[0.03] px-3 py-1 text-[11px] font-medium text-white/55">${e(f)}</li>`).join('')}</ul>` : ''}
    <a href="${esc(link)}" class="mt-6 inline-flex -mb-2 items-center gap-1.5 py-2 text-sm font-semibold text-peri/80 transition-colors duration-300 hover:text-peri" aria-label="Enquire about ${e(s.title)}">Enquire<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-up-right h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></svg></a>
  </div>
</article>`;
}

// ---- portfolio ----
function projectHTML(p, i) {
  const img = safeUrl(p.image_url) || '/images/cover-art.webp';
  const link = safeUrl(p.link);
  return `<article class="glass group relative overflow-hidden rounded-2xl p-0 transition-all duration-500 hover:-translate-y-2 hover:border-peri/35 hover:shadow-[0_24px_60px_rgba(38,92,187,0.28)]" data-pid="${esc(p.id)}" data-category="${esc(p.category)}">
      <div class="gc-cover-box relative overflow-hidden">
        <img alt="${esc(p.title)}" loading="${i < 3 ? 'eager' : 'lazy'}" decoding="async" src="${esc(img)}" class="gc-cover h-full w-full transition-transform duration-700 group-hover:scale-105">
        <div aria-hidden="true" class="gc-cover-shade absolute inset-0"></div>
        <span class="gc-card-index font-display absolute right-4">${String(i + 1).padStart(2, '0')}</span>
      </div>
      <div class="relative p-6 sm:p-7">
        <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-peri">${esc(p.client || 'Client')} · ${esc(CATEGORIES[p.category] || p.category)}</p>
        <h3 class="mt-2 font-display text-xl font-semibold text-white sm:text-2xl">${esc(p.title)}</h3>
        <p class="mt-2.5 text-sm leading-relaxed text-mist/80">${esc(p.summary)}</p>
        <div class="mt-4 flex flex-wrap gap-1.5">${(Array.isArray(p.tags) ? p.tags : []).slice(0, 12).map(t => `<span class="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-medium text-white/60">${esc(t)}</span>`).join('')}</div>
        ${p.description ? `<p class="mt-4 text-xs leading-relaxed text-white/45">${esc(p.description)}</p>` : ''}
        ${link ? `<div class="mt-5"><a href="${esc(link)}" target="_blank" rel="noopener nofollow" class="inline-flex items-center gap-1.5 text-sm font-medium text-bio-bright hover:text-white transition-colors">View case <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></svg></a></div>` : ''}
      </div>
    </article>`;
}

function logoHTML(l) {
  const link = safeUrl(l.link);
  const img = safeUrl(l.image_url);
  const open = link ? `<a href="${esc(link)}" target="_blank" rel="noopener nofollow" class="glass flex h-20 w-full items-center justify-center rounded-2xl px-6">`
    : `<div class="glass flex h-20 w-full items-center justify-center rounded-2xl px-6">`;
  const close = link ? '</a>' : '</div>';
  const body = img
    ? `<img alt="${esc(l.name)}" loading="lazy" decoding="async" src="${esc(img)}" class="gc-logo-img">`
    : `<span class="gc-logo-text font-display text-lg font-semibold uppercase tracking-[0.18em] text-white/45 transition-colors duration-500">${esc(l.name)}</span>`;
  return `<li>${open}${body}${close}</li>`;
}

function testimonialHTML(t) {
  const rating = Math.max(1, Math.min(5, Number(t.rating) || 5));
  return `<figure class="glass relative rounded-2xl p-7 sm:p-8">
      <div aria-hidden="true" class="gc-quote-mark font-display absolute">“</div>
      <div class="gc-stars flex items-center gap-1 text-sm tracking-[0.2em] text-bio-bright" aria-label="${rating} out of 5 stars">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}</div>
      <blockquote class="mt-4 text-base leading-relaxed text-mist/90">${esc(t.quote)}</blockquote>
      <figcaption class="mt-6 flex items-center gap-3">
        <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 font-display text-sm font-bold text-white">${esc(String(t.author || '?').slice(0, 1))}</span>
        <div><p class="font-semibold text-white">${esc(t.author)}</p><p class="text-xs text-white/45">${esc(t.role)}</p></div>
      </figcaption>
    </figure>`;
}

export {
  CATEGORIES, esc, safeUrl, money, unitPrice, lineTotal, tierFor, qtyBounds,
  cardHTML, cartLineHTML, serviceHTML, SERVICE_ICONS, projectHTML, logoHTML, testimonialHTML,
};
