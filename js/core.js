/* Godzilla Cinegraph — browser runtime, part 1: every page.
   The HTML for every page is rendered on the server (server/render.js): the
   store cards, the portfolio and the site config are already in the document
   and summarised in <script id="gc-state">. This script only adds behaviour:
     1. mobile menu, reveal animations, frosted header on scroll
     2. portfolio category filters
     3. contact form → POST /api/orders
     4. page-view tracking (POST /api/stats)
     5. a background config refresh, so a page hidden in the admin panel is
        left immediately even when the cached HTML still lists it.
   The store (tabs, cart, checkout) is a second bundle, store.js, that is
   loaded only on /store. Every piece of UI created here uses a gc- class
   styled in css/gc-overrides.css. */
import { DEFAULT_CONFIG, PAGE_KEYS } from '../shared/catalog.js';
import { esc } from '../shared/text.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- server state ----------
export function readState() {
  const el = document.getElementById('gc-state');
  if (!el) return null;
  try { return JSON.parse(el.textContent); } catch { return null; }
}
export const STATE = readState();

export const pageFromPath = () => {
  const m = location.pathname.match(/([a-z]+)(?:\.html)?\/?$/);
  return m && PAGE_KEYS.includes(m[1]) ? m[1] : 'index';
};

// the configuration as the page was rendered; replaced by refreshConfig()
export let CFG = (STATE && STATE.config) || { ...DEFAULT_CONFIG, pagesVisible: { ...DEFAULT_CONFIG.pagesVisible } };
export const page = (STATE && STATE.page) || pageFromPath();
export const hiddenKeys = cfg => PAGE_KEYS.filter(k => !cfg.pagesVisible || cfg.pagesVisible[k] === false);
const configListeners = [];
// store.js registers here to re-price the catalogue when the exchange rate changes
export const onConfigChange = fn => configListeners.push(fn);

// ---------- currency preference (Rs. / $) ----------
export const CUR_KEY = 'gc_currency';
export const getCurrency = () => (localStorage.getItem(CUR_KEY) === 'USD' ? 'USD' : 'LKR');
export const usdRate = () => (Number(CFG.usdRate) > 0 ? Number(CFG.usdRate) : DEFAULT_CONFIG.usdRate);

// ---------- helpers ----------
export async function readJson(r) {
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { error: `The server returned an unexpected response (${r.status}).` }; }
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// ---------- page visibility ----------
export function hideLinks(keys) {
  if (!keys.length) return;
  $$('a[href]').forEach(a => {
    const m = (a.getAttribute('href') || '').match(/^\/([a-z]+)(\.html)?$/);
    if (m && keys.includes(m[1])) a.classList.add('gc-page-hidden');
  });
  $$('#gc-menu a').forEach(a => {
    const m = (a.getAttribute('href') || '').match(/^\/([a-z]+)$/);
    if (m && keys.includes(m[1])) a.closest('li').classList.add('gc-page-hidden');
  });
}

// background refresh: pick up admin changes made after this HTML was cached
async function refreshConfig() {
  try {
    const r = await fetch('/api/config', { headers: { 'Content-Type': 'application/json' } });
    if (!r.ok) return;
    const fresh = await r.json();
    const menuChanges = hiddenKeys(CFG).join() !== hiddenKeys(fresh).join();
    CFG = { ...CFG, ...fresh };
    if (hiddenKeys(CFG).includes(page)) { location.replace('/'); return; }
    hideLinks(hiddenKeys(CFG));
    if (menuChanges) buildMenu(true);
    configListeners.forEach(fn => fn(fresh));
  } catch { /* the server-rendered config stays in effect */ }
}

// ---------- mobile menu ----------
// The links follow the site's page list, so a page the admin switched off
// never appears in the menu.
function buildMenu(rebuild) {
  const btn = $('button[aria-label="Open menu"]');
  if (!btn) return;
  let menu = document.getElementById('gc-menu');
  if (menu && !rebuild) return;
  if (menu) menu.remove();
  const hidden = hiddenKeys(CFG);
  const arrow = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M17 7 7 17"></path></svg>';
  const link = (label, href, extra = '') => `<li${hidden.includes(href.slice(1)) ? ' class="gc-page-hidden"' : ''}><a href="${href}"${page === href.slice(1) ? ' aria-current="page"' : ''}${extra}>${label}${arrow}</a></li>`;
  menu = document.createElement('div');
  menu.id = 'gc-menu';
  menu.hidden = true;
  menu.innerHTML = `
      <div class="gc-menu-veil"></div>
      <div class="gc-menu-panel">
        <ul>
          ${[['Agency', '/agency'], ['Services', '/services'], ['Store', '/store'], ['Portfolio', '/portfolio'], ['Process', '/process'], ['Contact', '/contact']].map(([l, h]) => link(l, h)).join('')}
        </ul>
        <a class="gc-menu-cta${hidden.includes('contact') ? ' gc-page-hidden' : ''}" href="/contact">Start a project</a>
      </div>`;
  document.body.appendChild(menu);
  const setOpen = open => {
    menu.dataset.open = String(open);
    menu.hidden = false;
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    document.body.dataset.menuOpen = String(open);
  };
  btn.addEventListener('click', () => setOpen(menu.dataset.open !== 'true'));
  menu.querySelector('.gc-menu-veil').addEventListener('click', () => setOpen(false));
  menu.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });
}
addEventListener('keydown', e => { if (e.key === 'Escape') { const m = document.getElementById('gc-menu'); if (m && m.dataset.open === 'true') $('button[aria-label="Close menu"]')?.click(); } });

// ---------- reveal animations ----------
function reveals() {
  if (reducedMotion || !('IntersectionObserver' in window)) return;
  const targets = $$([
    'main h2', 'main h3',
    'main section > div p:not(:empty)',
    'main section article',
    'main section li',
    'form', 'aside',
  ].join(',')).filter(el => {
    if (el.closest('button, a, label, nav, header, #gc-menu, #gc-cart-drawer, #gc-order-modal')) return false;
    if (el.tagName === 'P' && el.textContent.trim().length < 12) return false;
    return true;
  });
  const io = new IntersectionObserver(entries => {
    for (const en of entries) if (en.isIntersecting) {
      en.target.classList.add('gc-in');
      io.unobserve(en.target);
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.05 });
  targets.forEach((t, i) => {
    t.classList.add('gc-reveal');
    t.style.setProperty('--d', `${Math.min(0.4, (i % 6) * 0.07)}s`);
    io.observe(t);
  });
}

// ---------- glass header on scroll ----------
function glassScroll() {
  const scrolled = window.scrollY > 24;
  $$('header.fixed, [data-glass-scroll]').forEach(el => el.classList.toggle('is-scrolled', scrolled));
}

// ---------- tracking ----------
function track() {
  try {
    let vid = localStorage.getItem('gc_vid');
    if (!vid) { vid = crypto.randomUUID(); localStorage.setItem('gc_vid', vid); }
    let sid = sessionStorage.getItem('gc_sid');
    if (!sid) { sid = crypto.randomUUID(); sessionStorage.setItem('gc_sid', sid); }
    // defer until the browser is idle so tracking never delays first paint
    const send = () => fetch('/api/stats', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ page: page === 'index' ? '/' : '/' + page, referrer: document.referrer || null, visitorId: vid, sessionId: sid }),
    }).catch(() => {});
    ('requestIdleCallback' in window ? requestIdleCallback : f => setTimeout(f, 1500))(send);
  } catch { /* never break the page */ }
}

// ---------- portfolio ----------
function initPortfolio() {
  const grid = document.getElementById('project-grid');
  if (!grid) return;
  $('#portfolio-filter')?.addEventListener('click', e => {
    const b = e.target.closest('.fbtn');
    if (!b) return;
    $$('.fbtn').forEach(x => {
      const on = x === b;
      x.setAttribute('aria-pressed', String(on));
      x.classList.toggle('border-peri/40', on);
      x.classList.toggle('bg-white/10', on);
      x.classList.toggle('text-white', on);
      x.classList.toggle('border-white/10', !on);
      x.classList.toggle('text-white/60', !on);
    });
    $$('#project-grid article').forEach(a => a.classList.toggle('hidden', b.dataset.f !== 'all' && a.dataset.category !== b.dataset.f));
  });
}

// ---------- contact form ----------
function bindContactForm() {
  const form = $('form');
  if (!form || !document.getElementById('idea')) return;
  let status = form.querySelector('.gc-form-msg');
  if (!status) {
    status = document.createElement('p');
    status.className = 'gc-form-msg';
    status.setAttribute('role', 'status');
    form.appendChild(status);
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const name = ($('#name') || {}).value?.trim() || 'Anonymous';
    const email = ($('#email') || {}).value?.trim() || '';
    const message = ($('#idea') || {}).value?.trim() || '';
    status.hidden = true;
    if (!EMAIL_PATTERN.test(email)) {
      status.classList.add('is-error');
      status.textContent = 'Please enter a valid email address so we can reply.';
      status.hidden = false;
      return;
    }
    try {
      const r = await fetch('/api/orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'contact', name, email, message }),
      });
      const j = await readJson(r);
      if (!r.ok || !j.ok) throw new Error(j.error || 'Could not send.');
      status.classList.remove('is-error');
      status.textContent = `Message sent! We will reply to ${email}.`;
      status.hidden = false;
      form.reset();
    } catch (err) {
      status.classList.add('is-error');
      status.innerHTML = `${esc(err.message)} Please email us directly at <a class="gc-link" href="mailto:${esc(CFG.contactEmail)}">${esc(CFG.contactEmail)}</a>.`;
      status.hidden = false;
    }
  });
}

// ---------- back to top ----------
$$('[aria-label="Scroll back to top"]').forEach(a => {
  a.addEventListener('click', e => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
});

// ---------- boot ----------
document.addEventListener('DOMContentLoaded', () => {
  buildMenu(false);
  reveals();
  track();
  glassScroll();
  addEventListener('scroll', () => requestAnimationFrame(glassScroll), { passive: true });
  hideLinks(hiddenKeys(CFG));
  initPortfolio();
  bindContactForm();
  refreshConfig();
});
