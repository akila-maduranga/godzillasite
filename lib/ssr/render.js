// SSR renderer: pure functions that turn a page template + database data into
// the final HTML. No I/O here, so it is unit-tested directly (test/ssr.test.mjs).
import { TEMPLATES, ICONS, BASE_MARK, MARK, MARK_COUNT } from './templates.js';
import { cardHTML, serviceHTML, projectHTML, logoHTML, testimonialHTML, esc, money } from '../../js/gc-markup.js';
import { PAGE_KEYS, PAGES } from '../server/config.js';

const PATHS = new Map(PAGES.map(([key, path]) => [key, path]));

// 'index' | '/' | '' -> index; 'store.html' -> store; unknown -> null
export function pageKey(raw) {
  let s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\.html$/, '').replace(/^\/+|\/+$/g, '');
  if (s === '' || s === 'index') s = 'index';
  return PAGE_KEYS.includes(s) ? s : null;
}

const CONTACT = {
  contactEmail: 'godzillagraphic7323@gmail.com',
  contactPhone: '+94 77 423 2772',
  whatsapp: 'https://wa.link/4urkaw',
};

// JSON that is safe inside <script>: "<" and line separators are escaped so
// no database value can close the tag or start a new element.
function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

// add a class to a single opening tag
function withClass(tag, cls) {
  const m = tag.match(/\sclass="([^"]*)"/);
  if (!m) return tag.replace(/^<([a-z0-9]+)/i, `<$1 class="${cls}"`);
  if (m[1].split(/\s+/).includes(cls)) return tag;
  return tag.replace(m[0], ` class="${m[1]} ${cls}"`);
}

// hide every link that points at a page the admin switched off
function hideLinks(html, path, cls) {
  const needle = `href="${path}"`;
  return html.replace(/<a\b[^>]*>/g, tag => (tag.includes(needle) ? withClass(tag, cls) : tag));
}

function priceRange(products) {
  const values = [];
  for (const p of products) {
    const pr = p.pricing || {};
    if (pr.kind === 'tiered') (pr.tiers || []).forEach(t => values.push(Number(t.standard)));
    else if (Number(pr.standard)) values.push(Number(pr.standard));
  }
  if (!values.length) return null;
  return `${money(Math.min(...values))} - ${money(Math.max(...values))}`;
}

// rewrite the page's LocalBusiness JSON-LD with the admin's contact details
function updateJsonLd(html, ctx) {
  return html.replace(/(<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/g, (all, open, body, close) => {
    let data;
    try { data = JSON.parse(body); } catch { return all; }
    if (!data || typeof data !== 'object') return all;
    if (ctx.config.contactEmail) data.email = ctx.config.contactEmail;
    if (ctx.config.contactPhone) data.telephone = ctx.config.contactPhone;
    data.url = ctx.base + (PATHS.get(ctx.page) || '/');
    if (ctx.config.whatsapp && /^https?:\/\//.test(ctx.config.whatsapp)) data.sameAs = [ctx.config.whatsapp];
    const range = priceRange(ctx.products);
    if (ctx.page === 'store' && range) data.priceRange = range;
    return open + jsonForScript(data) + close;
  });
}

// store-only structured data: one Service per listed product with its price
function storeJsonLd(ctx) {
  if (ctx.page !== 'store' || !ctx.products.length) return '';
  const graph = ctx.products.map(p => {
    const pr = p.pricing || {};
    const prices = pr.kind === 'tiered' ? (pr.tiers || []).map(t => Number(t.standard)) : [Number(pr.standard)];
    const from = Math.min(...prices.filter(Number.isFinite));
    return {
      '@type': 'Service',
      name: p.name,
      description: p.tagline || undefined,
      serviceType: (p.category || 'design service').replace(/^./, c => c.toUpperCase()),
      provider: { '@type': 'LocalBusiness', name: 'Godzilla Cinegraph' },
      areaServed: 'LK',
      offers: {
        '@type': 'Offer',
        priceCurrency: 'LKR',
        price: String(from),
        availability: 'https://schema.org/InStock',
      },
    };
  });
  return `<script type="application/ld+json">${jsonForScript({ '@context': 'https://schema.org', '@graph': graph })}</script>`;
}

function servicesHTML(ctx) {
  const cards = ctx.services.map((s, i) => serviceHTML(s, i)).join('\n');
  if (cards) return cards;
  return '<p class="gc-empty-grid sm:col-span-2 lg:col-span-3">Our service lines are being updated — email us or WhatsApp for details.</p>';
}

function shelfHTML(ctx) {
  const { products, config } = ctx;
  const opts = { currency: 'LKR', usdRate: config.usdRate, icons: ICONS };
  const cards = products.map(p => cardHTML(p, opts)).join('\n');
  let out = '';
  if (config.storeOpen === false) {
    out += '<p class="gc-store-closed gc-notice glass rounded-2xl p-5">The store is temporarily closed for new orders. Please contact us directly.</p>';
  }
  if (!cards) {
    out += `<p class="gc-notice glass rounded-2xl p-5">Our service catalogue is being updated. Please email <a class="gc-link" href="mailto:${esc(config.contactEmail)}">${esc(config.contactEmail)}</a> or WhatsApp us for a quote.</p>`;
  }
  return out + cards;
}

function portfolioHTML(ctx) {
  const { portfolio } = ctx;
  return {
    projects: portfolio.projects.map((p, i) => projectHTML(p, i)).join('\n')
      || '<p class="gc-empty-grid sm:col-span-2 lg:col-span-3">New work is being added to this page — check back shortly.</p>',
    logos: portfolio.logos.map(l => logoHTML(l)).join('\n'),
    testimonials: portfolio.testimonials.map(t => testimonialHTML(t)).join('\n')
      || '<p class="gc-empty-grid lg:col-span-3">Client testimonials are coming soon.</p>',
  };
}

// data -> { status: 302, location } when the page is hidden, else { status: 200, html }
export function renderPage(page, data) {
  const ctx = {
    page,
    config: data.config,
    products: data.products || [],
    services: data.services || [],
    portfolio: data.portfolio || { projects: [], logos: [], testimonials: [] },
    base: data.base || 'https://godzillacinegraph.vercel.app',
  };
  if (!PAGE_KEYS.includes(page)) return { status: 404 };
  if (!ctx.config.pagesVisible || ctx.config.pagesVisible[page] === false) {
    // switched off in admin → the page does not exist for visitors
    return { status: 302, location: '/' };
  }

  let html = TEMPLATES[page];
  if (!html) return { status: 404 };
  html = html.split(BASE_MARK).join(ctx.base);

  // 1. contact details from the admin panel
  for (const key of ['contactEmail', 'contactPhone', 'whatsapp']) {
    const value = ctx.config[key];
    if (value && value !== CONTACT[key]) html = html.split(CONTACT[key]).join(value);
  }

  // 2. hide links to pages that are switched off
  const hiddenCls = 'gc-page-hidden';
  for (const [key, path] of PAGES) {
    if (ctx.config.pagesVisible[key] === false) html = hideLinks(html, path, hiddenCls);
  }

  // 3. data-driven regions
  if (page === 'store') {
    html = html.replace(MARK.shelf, () => shelfHTML(ctx));
    for (const cat of Object.keys(MARK_COUNT)) {
      html = html.replace(MARK_COUNT[cat], String(ctx.products.filter(p => p.category === cat).length));
    }
  }
  if (page === 'services') {
    html = html.replace(MARK.services, () => servicesHTML(ctx));
  }
  if (page === 'portfolio') {
    const parts = portfolioHTML(ctx);
    html = html.replace(MARK.projects, () => parts.projects);
    html = html.replace(MARK.logos, () => parts.logos);
    html = html.replace(MARK.testimonials, () => parts.testimonials);
  }

  // 4. structured data
  html = updateJsonLd(html, ctx);

  // 5. state for the browser runtime: no API round-trip needed for first paint
  const state = jsonForScript({
    page,
    base: ctx.base,
    config: ctx.config,
    products: ctx.products,
    services: page === 'services' ? ctx.services : undefined,
    portfolio: page === 'portfolio' ? ctx.portfolio : undefined,
    icons: page === 'store' ? ICONS : undefined,
  });
  const head = `<script type="application/json" id="gc-state">${state}</script>${page === 'store' ? storeJsonLd(ctx) : ''}`;
  html = html.replace(MARK.head, () => head);

  // 6. the hide rule for switched-off links (inline: must apply before any stylesheet swap)
  html = html.replace('</head>', () => `<style>.${hiddenCls}{display:none!important}</style></head>`);
  return { status: 200, html };
}
