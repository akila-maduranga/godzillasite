/* HTML builders shared by the server renderer (Node) and the browser.
   Everything rendered here comes from the database, i.e. from text the
   admin typed, so every value goes through esc() and every URL through
   safeUrl() before it reaches the page. */
import { PRODUCT_CATEGORIES, PROJECT_CATEGORIES, BUNDLE_KIND } from './catalog.js';
import { qtyBounds, tierFor, lineTotal, unitPrice } from './pricing.js';
import { SERVICE_ICON_SVG, UI_SVG } from './icons.js';
import { esc, safeUrl } from './text.js';

// price display: whole rupees, or dollars at the admin's rate
export function money(n, { currency = 'LKR', usdRate = 305, symbol = 'Rs.' } = {}) {
  const v = Number(n) || 0;
  if (currency === 'USD' && usdRate > 0) return '$' + Math.round(v / usdRate).toLocaleString('en-US');
  return `${symbol} ${Math.round(v).toLocaleString('en-US')}`;
}

const productCategory = p => PRODUCT_CATEGORIES[p.category] || 'Service';
export const projectCategory = p => (PROJECT_CATEGORIES[p.category] || {}).label || p.category || 'Other';
const toKebab = s => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
const iconSvg = (name, icons) => (icons && icons[toKebab(name)]) || '';
const stars = n => `${'★'.repeat(n)}${'☆'.repeat(5 - n)}`;

// ---- store ----
function qtyControlHTML(p, icons) {
  const { qty } = qtyBounds(p);
  const minus = (icons && icons.minus) || UI_SVG.minus;
  const plus = (icons && icons.plus) || UI_SVG.plus;
  return `<div role="group" aria-label="${esc(p.name)} quantity" class="inline-flex items-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.04] p-0.5">
      <button type="button" class="gc-dec flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white disabled:cursor-not-allowed disabled:opacity-30" aria-label="Decrease ${esc(p.name)} quantity">${minus}</button>
      <span aria-live="polite" class="gc-qty min-w-9 text-center text-sm font-semibold tabular-nums text-white">${qty}</span>
      <button type="button" class="gc-inc flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white disabled:cursor-not-allowed disabled:opacity-30" aria-label="Increase ${esc(p.name)} quantity">${plus}</button>
    </div>`;
}

const CARD_SHELL = 'glass group relative flex flex-col overflow-hidden rounded-2xl p-5 transition-all duration-500 hover:-translate-y-1.5 hover:border-peri/35 hover:shadow-[0_20px_50px_rgba(38,92,187,0.25)] sm:p-6';
function cardHead(p, icons, badge) {
  return `
  <div class="relative flex items-start justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6"><span class="text-peri">${iconSvg(p.icon || 'Package', icons)}</span></span>
      <div class="min-w-0">
        <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${esc(productCategory(p))}</p>
        <h3 class="font-display mt-0.5 text-base font-semibold leading-tight text-white sm:text-lg">${esc(p.name)}</h3>
      </div>
    </div>
    ${badge}
  </div>`;
}

const saveBadge = (save, icons) => (save > 0
  ? `<span class="inline-flex shrink-0 items-center gap-1 rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">${(icons && icons['badge-percent']) || UI_SVG.percent}Save ${save}% bundled</span>`
  : '');

const ADD_BUTTON = (p, icons) => `<button type="button" class="glow-border gc-add flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-royal to-twilight text-sm font-semibold text-white shadow-[0_0_20px_rgba(38,92,187,0.3)] transition-all duration-300 hover:shadow-[0_0_34px_rgba(74,47,150,0.5)] active:scale-[0.98]" aria-label="Add ${esc(p.name)} to your package">${(icons && icons.plus) || UI_SVG.plus}Add to package</button>`;

// opts: { currency, usdRate, symbol, icons }
export function productCardHTML(p, opts = {}) {
  const icons = opts.icons || {};
  const m = n => money(n, opts);
  const pr = p.pricing || {};
  const { qty, max } = qtyBounds(p);
  const tiered = pr.kind === 'tiered';
  const firstTier = tiered ? (pr.tiers || [])[0] : null;
  // a flat product that is one purchase (Digital Business Card) has no stepper
  const oneOff = pr.kind === 'flat';
  const priceMain = tiered ? `${m(firstTier ? firstTier.standard : 0)}+`
    : pr.kind === 'unit' ? m(lineTotal(p, qty, false)) : m(pr.standard);
  const per = pr.kind === 'unit'
    ? `${m(pr.standard)} per ${esc(pr.unit)}${pr.bulkRate != null ? ` · bulk ${m(pr.bulkRate)} from ${esc(pr.bulkMin)}` : ''}`
    : '';
  const save = tiered
    ? (firstTier && firstTier.packageRate != null ? Math.round((1 - firstTier.packageRate / firstTier.standard) * 100) : 0)
    : pr.packageRate != null && pr.standard ? Math.round((1 - pr.packageRate / pr.standard) * 100) : 0;
  const lock = (icons && icons.lock) || UI_SVG.lock;
  const bundleLine = pr.packageRate == null ? '' :
    pr.kind === 'unit'
      ? `<p class="gc-pkg mt-2 flex items-center gap-1.5 text-[11px] font-medium text-peri/80">${lock}${m(pr.packageRate)} per ${esc(pr.unit)} when bundled</p>`
      : `<p class="gc-pkg mt-2 flex items-center gap-1.5 text-[11px] font-medium text-peri/80">${lock}${m(pr.packageRate)} when bundled with another service</p>`;

  // ---- tiered card: catalog setup, size buttons pick the tier ----
  if (tiered) {
    const tiers = pr.tiers || [];
    const cur = tierFor(pr, qty) || tiers[0];
    const check = (icons && icons.check) || UI_SVG.check;
    const includes = (pr.includes || []).map(i => `<li class="flex items-center gap-1.5 text-[11px] leading-relaxed text-mist/70">${check}${esc(i)}</li>`).join('');
    const sizeBtns = tiers.map(t => `<button type="button" role="radio" aria-checked="${cur === t}" data-tier="${Number(t.items) || 0}" title="${esc(t.label || `Up to ${t.items} items`)} · ${m(t.standard)}${t.items ? ` (${m(Math.round(t.standard / t.items))} per item)` : ''}" class="gc-tier-btn min-w-[86px] flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border px-3 py-2.5 text-center transition-all duration-300 ${cur === t ? 'border-peri/60 bg-gradient-to-b from-royal/30 to-twilight/30 text-white shadow-[0_0_18px_rgba(38,92,187,0.35)]' : 'border-white/10 bg-white/[0.03] text-white/55 hover:border-white/30 hover:text-white/85'}"><span class="text-xs font-semibold">${esc(`${t.short || t.items} items`)}</span><span class="text-[10px] tabular-nums">${m(t.standard)}</span></button>`).join('');
    return `<article class="${CARD_SHELL}" data-product="${esc(p.id)}" data-cat="${esc(p.category)}">
  ${cardHead(p, icons, saveBadge(save, icons))}
  <p class="relative mt-3 text-sm leading-relaxed text-mist/70">${esc(p.tagline || '')}</p>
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
      <div class="flex justify-between text-white/60"><span class="gc-tier-label">${esc(cur.label || '')}</span><span class="tabular-nums gc-price">${m(cur.standard)}</span></div>
      <div class="mt-2 flex items-center justify-between border-t border-white/8 pt-2 font-semibold text-white"><span>Estimated</span><span class="gc-line inline-block tabular-nums">${m(lineTotal(p, qty, false))}</span></div>
    </div>
    ${pr.packageRate != null ? `<p class="gc-pkg mt-2 flex items-center gap-1.5 text-[11px] font-medium text-peri/80">${lock}${m(cur.packageRate)} when bundled with another service</p>` : ''}
  </div>
  <div class="relative mt-auto pt-5">
    ${ADD_BUTTON(p, icons)}
  </div>
  <input type="hidden" class="gc-max" value="${max}">
  <input type="hidden" class="gc-qty-hidden" value="${qty}">
</article>`;
    }

  // ---- flat / unit card: price, optional quantity stepper, Add button ----
  return `<article class="${CARD_SHELL}" data-product="${esc(p.id)}" data-cat="${esc(p.category)}">  ${cardHead(p, icons, saveBadge(save, icons))}
  <p class="relative mt-3 text-sm leading-relaxed text-mist/70">${esc(p.tagline || '')}</p>
  ${p.note ? `<p class="relative mt-2 text-[11px] leading-relaxed text-white/45">${esc(p.note)}</p>` : ''}
  <div class="relative mt-4">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-display text-2xl font-bold text-white"><span class="gc-price inline-block tabular-nums">${priceMain}</span></span>
    </div>
    ${per ? `<p class="gc-per mt-1 text-[11px] tabular-nums text-white/45">${per}</p>` : ''}
    ${bundleLine}
  </div>
  <div class="relative mt-auto pt-5">
    ${oneOff ? '' : `<div class="mb-3 flex flex-wrap items-center justify-between gap-3">
      ${qtyControlHTML(p, icons)}
      <p class="gc-line text-right text-xs tabular-nums text-white/50">${m(lineTotal(p, qty, false))}</p>
    </div>`}
    ${ADD_BUTTON(p, icons)}
  </div>
  <input type="hidden" class="gc-max" value="${max}">
</article>`;
}

// ---- bundles & offers ----
// A bundle card lists what it contains, what those services cost separately
// and what the bundle price saves. `catalogue` is a Map/object of id->product.
export function bundleCardHTML(p, opts = {}, catalogue) {
  const icons = opts.icons || {};
  const m = n => money(n, opts);
  const pr = p.pricing || {};
  const get = id => (catalogue && typeof catalogue.get === 'function' ? catalogue.get(id) : (catalogue || {})[id]);
  const contained = (pr.items || []).map(id => ({ id, product: get(id) })).filter(x => x.product);
  const separate = contained.reduce((s, x) => s + (Number(x.product.pricing && x.product.pricing.standard) || 0), 0);
  const price = Number(pr.standard) || 0;
  const save = separate > price ? Math.round((1 - price / separate) * 100) : 0;
  const gift = (icons && icons.gift) || UI_SVG.gift;
  const rows = contained.map(x => `<li class="flex items-center justify-between gap-3 text-[12px] leading-relaxed">
      <span class="flex min-w-0 items-center gap-2 text-white/70">${(icons && icons.check) || UI_SVG.check}<span class="truncate">${esc(x.product.name)}</span></span>
      <span class="shrink-0 tabular-nums text-white/45 line-through">${m(x.product.pricing.standard)}</span>
    </li>`).join('');
  return `<article class="glass group relative flex flex-col overflow-hidden rounded-2xl p-5 transition-all duration-500 hover:-translate-y-1.5 hover:border-peri/35 hover:shadow-[0_20px_50px_rgba(38,92,187,0.25)] sm:p-6 gc-bundle" data-product="${esc(p.id)}" data-cat="${esc(p.category)}">
  <div aria-hidden="true" class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_0%,rgba(38,92,187,0.16),transparent_60%)] opacity-0 transition-opacity duration-500 group-hover:opacity-100"></div>
  <div class="relative flex items-start justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6"><span class="text-peri">${iconSvg(p.icon || 'Package', icons)}</span></span>
      <div class="min-w-0">
        <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${esc(productCategory(p))}</p>
        <h3 class="font-display mt-0.5 text-base font-semibold leading-tight text-white sm:text-lg">${esc(p.name)}</h3>
      </div>
    </div>
    ${save > 0 ? `<span class="inline-flex shrink-0 items-center gap-1 rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">${gift}Save ${save}% separately</span>` : ''}
  </div>
  ${p.tagline ? `<p class="relative mt-3 text-sm leading-relaxed text-mist/70">${esc(p.tagline)}</p>` : ''}
  ${rows ? `<ul class="relative mt-4 space-y-2.5 rounded-xl border border-white/8 bg-black/30 p-3.5">${rows}
    <li class="flex items-center justify-between gap-3 border-t border-white/8 pt-2.5 text-[12px] font-medium text-white/60"><span>Bought separately</span><span class="tabular-nums line-through">${m(separate)}</span></li>
  </ul>` : ''}
  <div class="relative mt-4">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-display text-2xl font-bold text-white"><span class="gc-price inline-block tabular-nums">${m(price)}</span></span>
      <span class="text-[11px] font-semibold uppercase tracking-[0.14em] text-peri">bundle price</span>
    </div>
    ${pr.packageRate != null && pr.packageRate !== pr.standard ? `<p class="gc-pkg mt-2 flex items-center gap-1.5 text-[11px] font-medium text-peri/80">${(icons && icons.lock) || UI_SVG.lock}${m(pr.packageRate)} when bundled with another service</p>` : ''}
  </div>
  <div class="relative mt-auto pt-5">
    <button type="button" class="glow-border gc-add flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-royal to-twilight text-sm font-semibold text-white shadow-[0_0_20px_rgba(38,92,187,0.3)] transition-all duration-300 hover:shadow-[0_0_34px_rgba(74,47,150,0.5)] active:scale-[0.98]" aria-label="Add ${esc(p.name)} to your package">${(icons && icons.plus) || UI_SVG.plus}Add to package</button>
  </div>
  <input type="hidden" class="gc-max" value="1">
</article>`;
}


// one line of the package (desktop aside, phone drawer, enquiry form)
export function cartLineHTML(l, opts = {}) {
  const p = l.product || {};
  const m = n => money(n, opts);
  const pr = p.pricing || {};
  const pkg = !!l.packageMode;
  const detail = pr.kind === 'tiered'
    ? `${esc(tierFor(pr, l.qty) ? (tierFor(pr, l.qty).label || `Up to ${tierFor(pr, l.qty).items} items`) : l.qty)} package`
    : `${l.qty} × ${m(unitPrice(p, l.qty, pkg))}`;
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

// ---- services ----
export function serviceCardHTML(s, i) {
  const svg = SERVICE_ICON_SVG[s.icon] || SERVICE_ICON_SVG.compass;
  const features = Array.isArray(s.features) ? s.features.slice(0, 12) : [];
  const link = safeUrl(s.link) || '/contact';
  const num = String((i || 0) + 1).padStart(2, '0');
  return `<article class="glass group relative overflow-hidden rounded-2xl p-7 transition-all duration-500 hover:-translate-y-2 hover:border-peri/35 hover:shadow-[0_24px_60px_rgba(38,92,187,0.28)] sm:p-8">
  <div aria-hidden="true" class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_30%_0%,rgba(38,92,187,0.16),transparent_60%)] opacity-0 transition-opacity duration-500 group-hover:opacity-100"></div>
  <span class="font-display absolute right-6 top-5 text-sm font-bold tracking-widest text-white/12 transition-colors duration-500 group-hover:text-peri/50">${num}</span>
  <div class="relative">
    <div class="glow-border inline-flex h-13 w-13 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6">${svg}</div>
    <h3 class="font-display mt-6 text-xl font-semibold leading-snug text-white">${esc(s.title)}</h3>
    ${s.description ? `<p class="mt-3 text-sm leading-relaxed text-mist/75">${esc(s.description)}</p>` : ''}
    ${features.length ? `<ul class="mt-5 flex flex-wrap gap-2" aria-label="Related platforms">${features.map(f => `<li class="rounded-full border border-white/8 bg-white/[0.03] px-3 py-1 text-[11px] font-medium text-white/55">${esc(f)}</li>`).join('')}</ul>` : ''}
    <a href="${esc(link)}" class="mt-6 inline-flex -mb-2 items-center gap-1.5 py-2 text-sm font-semibold text-peri/80 transition-colors duration-300 hover:text-peri" aria-label="Enquire about ${esc(s.title)}">Enquire<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-up-right h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true"><path d="M7 7h10v10"></path><path d="M17 7 7 17"></path></svg></a>
  </div>
</article>`;
}

// ---- portfolio ----
const FILTER_IDLE = 'rounded-full border border-white/10 px-5 py-2 text-sm font-medium text-white/60 hover:text-white hover:border-white/25';
const FILTER_ON = 'rounded-full border border-peri/40 bg-white/10 px-5 py-2 text-sm font-medium text-white';
export const FILTER_ACTIVE_CLASSES = ['border-peri/40', 'bg-white/10', 'text-white'];
export const FILTER_IDLE_CLASSES = ['border-white/10', 'text-white/60'];
const filterButton = (f, label, on) => `<button type="button" class="fbtn ${on ? FILTER_ON : FILTER_IDLE}" data-f="${f}" aria-pressed="${on}">${label}</button>`;

// category pills above the project grid, generated from the catalog
export function filterButtonsHTML() {
  return [filterButton('all', 'All', true)]
    // 'other' has no pill, exactly like the original page; those projects show under All
    .concat(Object.entries(PROJECT_CATEGORIES).filter(([key]) => key !== 'other').map(([key, c]) => filterButton(key, c.short, false)))
    .join('\n');
}

export function projectHTML(p, i) {
  const img = safeUrl(p.image_url) || '/images/cover-art.webp';
  const link = safeUrl(p.link);
  return `<article class="glass group relative overflow-hidden rounded-2xl p-0 transition-all duration-500 hover:-translate-y-2 hover:border-peri/35 hover:shadow-[0_24px_60px_rgba(38,92,187,0.28)]" data-pid="${esc(p.id)}" data-category="${esc(p.category)}">
      <div class="gc-cover-box relative overflow-hidden">
        <img alt="${esc(p.title)}" loading="${i < 3 ? 'eager' : 'lazy'}" decoding="async" src="${esc(img)}" class="gc-cover h-full w-full transition-transform duration-700 group-hover:scale-105">
        <div aria-hidden="true" class="gc-cover-shade absolute inset-0"></div>
        <span class="gc-card-index font-display absolute right-4">${String(i + 1).padStart(2, '0')}</span>
      </div>
      <div class="relative p-6 sm:p-7">
        <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-peri">${esc(p.client || 'Client')} · ${esc(projectCategory(p))}</p>
        <h3 class="mt-2 font-display text-xl font-semibold text-white sm:text-2xl">${esc(p.title)}</h3>
        <p class="mt-2.5 text-sm leading-relaxed text-mist/80">${esc(p.summary)}</p>
        <div class="mt-4 flex flex-wrap gap-1.5">${(Array.isArray(p.tags) ? p.tags : []).slice(0, 12).map(t => `<span class="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-medium text-white/60">${esc(t)}</span>`).join('')}</div>
        ${p.description ? `<p class="mt-4 text-xs leading-relaxed text-white/45">${esc(p.description)}</p>` : ''}
        ${link ? `<div class="mt-5"><a href="${esc(link)}" target="_blank" rel="noopener nofollow" class="inline-flex items-center gap-1.5 text-sm font-medium text-bio-bright hover:text-white transition-colors">View case <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M17 7 7 17"></path></svg></a></div>` : ''}
      </div>
    </article>`;
}

export function logoHTML(l) {
  const link = safeUrl(l.link);
  const img = safeUrl(l.image_url);
  const open = link ? `<a href="${esc(link)}" target="_blank" rel="noopener nofollow" class="glass flex h-20 w-full items-center justify-center rounded-2xl px-6">`
    : `<div class="glass flex h-20 w-full items-center justify-center rounded-2xl px-6">`;
  const body = img
    ? `<img alt="${esc(l.name)}" loading="lazy" decoding="async" src="${esc(img)}" class="gc-logo-img">`
    : `<span class="gc-logo-text font-display text-lg font-semibold uppercase tracking-[0.18em] text-white/45 transition-colors duration-500">${esc(l.name)}</span>`;
  return `<li>${open}${body}${link ? '</a>' : '</div>'}</li>`;
}

export function testimonialHTML(t) {
  const rating = Math.max(1, Math.min(5, Math.round(Number(t.rating)) || 5));
  return `<figure class="glass relative rounded-2xl p-7 sm:p-8">
      <div aria-hidden="true" class="gc-quote-mark font-display absolute">“</div>
      <div class="gc-stars flex items-center gap-1 text-sm tracking-[0.2em] text-bio-bright" aria-label="${rating} out of 5 stars">${stars(rating)}</div>
      <blockquote class="mt-4 text-base leading-relaxed text-mist/90">${esc(t.quote)}</blockquote>
      <figcaption class="mt-6 flex items-center gap-3">
        <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 font-display text-sm font-bold text-white">${esc(String(t.author || '?').slice(0, 1))}</span>
        <div><p class="font-semibold text-white">${esc(t.author)}</p><p class="text-xs text-white/45">${esc(t.role)}</p></div>
      </figcaption>
    </figure>`;
}
