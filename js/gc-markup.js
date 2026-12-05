/* Godzilla Cinegraph — markup shared by the SSR function (Node) and the
   browser (js/site.js). Everything rendered here comes from the database
   (admin-editable text), so every value goes through esc()/safeUrl(). */

const CATEGORIES = { graphic: 'Graphic Design', logo: 'Logo Design', web: 'Web Management', other: 'Other' };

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
  return [...tiers].reverse().find(t => qty <= t.items) || tiers[0] || null;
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

function qtyControlHTML(p, e) {
  const { qty, max, tiered } = qtyBounds(p);
  if (tiered && (p.pricing.tiers || []).length) {
    const opts = p.pricing.tiers.map(t =>
      `<option value="${Number(t.items) || 0}"${Number(t.items) === qty ? ' selected' : ''}>${e(t.label || `Up to ${t.items} items`)}</option>`).join('');
    return `<select class="gc-tier" aria-label="${e(p.name)} package size">${opts}</select>`;
  }
  return `<div role="group" aria-label="${e(p.name)} quantity" class="inline-flex items-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.04] p-0.5">
      <button type="button" class="gc-dec flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white" aria-label="Decrease ${e(p.name)} quantity">−</button>
      <span aria-live="polite" class="gc-qty min-w-9 text-center text-sm font-semibold tabular-nums text-white">${qty}</span>
      <button type="button" class="gc-inc flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white" aria-label="Increase ${e(p.name)} quantity">+</button>
    </div>`;
}

function cardHTML(p, opts = {}) {
  const { currency = 'LKR', usdRate = 305, icons = {} } = opts;
  const pr = p.pricing || {};
  const e = esc;
  const m = n => money(n, currency, usdRate);
  const { qty, max } = qtyBounds(p);
  const tiered = pr.kind === 'tiered';
  const firstTier = tiered ? (pr.tiers || [])[0] : null;
  const priceMain = tiered ? `${m(firstTier ? firstTier.standard : 0)}+` : m(pr.standard);
  const per = pr.kind === 'unit'
    ? `${m(pr.standard)} per ${e(pr.unit)}${pr.bulkRate != null ? ` · bulk ${m(pr.bulkRate)} from ${e(pr.bulkMin)}` : ''}`
    : '';
  const save = pr.packageRate != null && pr.standard ? Math.round((1 - pr.packageRate / pr.standard) * 100) : 0;
  const category = CATEGORIES[p.category] || 'Service';
  return `<article class="glass group relative flex flex-col overflow-hidden rounded-2xl p-5 transition-all duration-500 hover:-translate-y-1.5 hover:border-peri/35 hover:shadow-[0_20px_50px_rgba(38,92,187,0.25)] sm:p-6" data-product="${e(p.id)}" data-cat="${e(p.category)}">
  <div class="relative flex items-start justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6">${iconSvg(p.icon || 'Package', icons)}</span>
      <div class="min-w-0">
        <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${e(category)}</p>
        <h3 class="font-display mt-0.5 text-base font-semibold leading-tight text-white sm:text-lg">${e(p.name)}</h3>
      </div>
    </div>
    ${save > 0 ? `<span class="inline-flex shrink-0 items-center gap-1 rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">Save ${save}% bundled</span>` : ''}
  </div>
  <p class="relative mt-3 text-sm leading-relaxed text-mist/70">${e(p.tagline || '')}</p>
  ${p.note ? `<p class="relative mt-2 text-[11px] leading-relaxed text-white/45">${e(p.note)}</p>` : ''}
  <div class="relative mt-4">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-display text-2xl font-bold text-white"><span class="gc-price inline-block tabular-nums">${priceMain}</span></span>
    </div>
    ${per ? `<p class="gc-per mt-1 text-[11px] tabular-nums text-white/45">${per}</p>` : ''}
    ${pr.packageRate != null ? `<p class="gc-pkg mt-2 text-[11px] font-medium text-peri/80">${m(pr.packageRate)} each when bundled</p>` : ''}
  </div>
  <div class="relative mt-auto pt-5">
    <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
      ${qtyControlHTML(p, e)}
      <p class="gc-line text-right text-xs tabular-nums text-white/50">${m(lineTotal(p, qty, false))}</p>
    </div>
    <button type="button" class="glow-border gc-add flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-royal to-twilight text-sm font-semibold text-white shadow-[0_0_20px_rgba(38,92,187,0.3)] transition-all duration-300 hover:shadow-[0_0_34px_rgba(74,47,150,0.5)] active:scale-[0.98]" aria-label="Add ${e(p.name)} to your package">Add to package</button>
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
    detail = `${e(t ? (t.label || `Up to ${t.items} items`) : l.qty)} package`;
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
  </div>`;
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
  CATEGORIES, esc, safeUrl, money, unitPrice, lineTotal, qtyBounds,
  cardHTML, cartLineHTML, projectHTML, logoHTML, testimonialHTML,
};
