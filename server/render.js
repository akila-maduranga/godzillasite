// SSR renderer: turns a compiled page layout + the public data snapshot
// into the final HTML. Pure function, no I/O.
//
// The layouts (server/layouts.generated.js, made by scripts/build.mjs) hold
// the page as literal text with small tokens where something can vary per
// request: the site base URL, the admin's contact details, links to pages
// the admin switched off, the data-driven regions and the structured data.
import { LAYOUTS, ICONS } from './layouts.generated.js';
import { DEFAULT_CONFIG, PAGES, SITE, pageKey as toPageKey } from '../shared/catalog.js';
import { esc } from '../shared/text.js';
import { filterButtonsHTML, money, productCardHTML, bundleCardHTML, serviceCardHTML, projectHTML, logoHTML, testimonialHTML } from '../shared/markup.js';
import { BUNDLE_KIND } from '../shared/catalog.js';

export { toPageKey as pageKey };

// JSON that is safe inside <script>: "<" and line separators are escaped so
// no database value can close the tag or start a new element.
export function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const EMPTY = '<p class="gc-empty-grid sm:col-span-2 lg:col-span-3">';
const contact = {
  email: cfg => esc(cfg.contactEmail),
  phone: cfg => esc(cfg.contactPhone),
  tel: cfg => '+' + String(cfg.contactPhone || '').replace(/\D/g, ''),
  whatsapp: cfg => esc(cfg.whatsapp),
};

function priceRange(products, opts) {
  const values = [];
  for (const p of products) {
    const pr = p.pricing || {};
    if (pr.kind === 'tiered') (pr.tiers || []).forEach(t => values.push(Number(t.standard)));
    else if (Number(pr.standard)) values.push(Number(pr.standard));
  }
  if (!values.length) return null;
  return `${money(Math.min(...values), opts)} - ${money(Math.max(...values), opts)}`;
}

function headBlock(page, ctx) {
  const { config, products } = ctx;
  const state = jsonForScript({
    page,
    base: ctx.base,
    config,
    products,
    services: page === 'services' ? ctx.services : undefined,
    portfolio: page === 'portfolio' ? ctx.portfolio : undefined,
    icons: page === 'store' ? ICONS : undefined,
  });
  let extra = '';
  // store-only structured data: one Service per listed product with its price
  if (page === 'store' && products.length) {
    const graph = products.map(p => {
      const pr = p.pricing || {};
      const prices = pr.kind === 'tiered' ? (pr.tiers || []).map(t => Number(t.standard)) : [Number(pr.standard)];
      return {
        '@type': 'Service',
        name: p.name,
        description: p.tagline || undefined,
        serviceType: String(p.category || 'design service').replace(/^./, c => c.toUpperCase()),
        provider: { '@type': 'LocalBusiness', name: ctx.siteName },
        areaServed: 'LK',
        offers: { '@type': 'Offer', priceCurrency: 'LKR', price: String(Math.min(...prices.filter(Number.isFinite))), availability: 'https://schema.org/InStock' },
      };
    });
    extra = `<script type="application/ld+json">${jsonForScript({ '@context': 'https://schema.org', '@graph': graph })}</script>`;
  }
  return `<script type="application/json" id="gc-state">${state}</script>${extra}`;
}

// the page's LocalBusiness structured data, with the admin's contact details
function jsonLd(page, ctx) {
  const data = structuredClone(ctx.layout.ld);
  if (!data || typeof data !== 'object') return '';
  const { config } = ctx;
  if (config.contactEmail) data.email = config.contactEmail;
  if (config.contactPhone) data.telephone = config.contactPhone;
  data.url = ctx.base + (PATHS.get(page) || '/');
  if (/^https?:\/\//.test(config.whatsapp || '')) data.sameAs = [config.whatsapp];
  if (page === 'store') {
    const range = priceRange(ctx.products, ctx.opts);
    if (range) data.priceRange = range;
  }
  return `<script type="application/ld+json">${jsonForScript(data)}</script>`;
}

const PATHS = new Map(PAGES.map(p => [p.key, p.path]));

// data -> { status: 302, location } when the page is hidden, else { status: 200, html }
export function renderPage(page, data) {
  const layout = LAYOUTS[page];
  const config = data.config || DEFAULT_CONFIG;
  if (!layout) return { status: 404 };
  if (!config.pagesVisible || config.pagesVisible[page] === false) {
    // switched off in admin → the page does not exist for visitors
    return { status: 302, location: '/' };
  }
  const products = data.products || [];
  const opts = { currency: 'LKR', usdRate: config.usdRate, symbol: config.currencySymbol, icons: ICONS };
  const ctx = {
    page, layout, config, products, opts,
    base: data.base || 'https://godzillacinegraph.vercel.app',
    services: data.services || [],
    portfolio: data.portfolio || { projects: [], logos: [], testimonials: [] },
    siteName: SITE.name,
  };
  const { portfolio } = ctx;
  let shelf;
  if (page === 'store') {
    // bundles & offers are shown in their own shelf at the top; plain
    // products below, exactly as the tabs' counts say
    const byId = new Map(products.map(p => [p.id, p]));
    const bundles = products.filter(p => p.pricing && p.pricing.kind === BUNDLE_KIND);
    const plain = products.filter(p => !(p.pricing && p.pricing.kind === BUNDLE_KIND));
    const bundleCards = bundles.map(p => bundleCardHTML(p, opts, byId)).join('\n');
    const cards = plain.map(p => productCardHTML(p, opts)).join('\n');
    shelf = (config.storeOpen === false ? '<p class="gc-store-closed gc-notice glass rounded-2xl p-5">The store is temporarily closed for new orders. Please contact us directly.</p>' : '')
      + (bundleCards ? `<div class="gc-bundles"><p class="mb-3 text-[11px] font-semibold uppercase tracking-[0.3em] text-peri">Bundles &amp; offers</p><div class="grid gap-4 sm:grid-cols-2 sm:gap-5">${bundleCards}</div></div>` : '')
      + (cards || `${bundleCards ? '' : `<p class="gc-notice glass rounded-2xl p-5">Our service catalogue is being updated. Please email <a class="gc-link" href="mailto:${esc(config.contactEmail)}">${esc(config.contactEmail)}</a> or WhatsApp us for a quote.</p>`}`);
  }
  const servicesHTML = ctx.services.map((s, i) => serviceCardHTML(s, i)).join('\n');

  let out = '';
  const { s, t } = layout;
  for (let i = 0; i < s.length; i++) {
    out += s[i];
    const token = t[i];
    if (token === undefined) break;
    if (typeof token === 'string') {
      switch (token[0]) {
        case 'B': out += esc(ctx.base); break;
        case 'H': out += headBlock(page, ctx); break;
        case 'J': out += jsonLd(page, ctx); break;
        case 'C': out += contact[token.slice(2)](config); break;
        // tab counts: bundles have their own shelf, so they never count in the tabs
        case 'N': {
          const cat = token.slice(2);
          const plain = products.filter(p => !(p.pricing && p.pricing.kind === BUNDLE_KIND));
          out += String(cat === 'all' ? plain.length : plain.filter(p => p.category === cat).length);
          break;
        }
        case 'S': out += shelf; break;
        case 'V': out += servicesHTML || `${EMPTY}Our service lines are being updated — email us or WhatsApp for details.</p>`; break;
        case 'F': out += filterButtonsHTML(); break;
        case 'P': out += portfolio.projects.map((p, i) => projectHTML(p, i)).join('\n') || `${EMPTY}New work is being added to this page — check back shortly.</p>`; break;
        case 'G': out += portfolio.logos.map(l => logoHTML(l)).join('\n'); break;
        case 'T': out += portfolio.testimonials.map(x => testimonialHTML(x)).join('\n') || '<p class="gc-empty-grid lg:col-span-3">Client testimonials are coming soon.</p>'; break;
        default: out += token; break;
      }
    } else {
      // a link to a page the admin can switch off
      if (token.link) out += config.pagesVisible[token.link[0]] === false ? token.link[2] : token.link[1];
      // a link whose address holds a contact detail (mailto:, tel:, WhatsApp)
      else out += token.tag.map(part => (part[0] === 'C' ? contact[part.slice(2)](config) : part)).join('');
    }
  }
  return { status: 200, html: out };
}
