/* Godzilla Cinegraph — browser runtime.
   The HTML for every page is rendered on the server (api/ssr): the store
   cards, the portfolio and the site config are already in the document and
   summarised in <script id="gc-state">. This script only adds behaviour:
     1. mobile menu, reveal animations, frosted header on scroll
     2. store: category tabs, quantity controls, currency switch, cart
        (package aside + mobile drawer), enquiry form → POST /api/orders
     3. portfolio category filters
     4. contact form → POST /api/orders
     5. page-view tracking (POST /api/stats)
     6. a background config refresh, so a page hidden in the admin panel is
        left immediately even when the cached HTML still lists it.
   Every piece of UI created here uses a gc- class styled in css/gc-overrides.css. */
import { esc, money, lineTotal, tierFor, cardHTML, cartLineHTML, projectHTML, logoHTML, testimonialHTML } from './gc-markup.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- server state ----------
function readState() {
  const el = document.getElementById('gc-state');
  if (!el) return null;
  try { return JSON.parse(el.textContent); } catch { return null; }
}
const STATE = readState();
const PAGE_KEYS = ['index', 'agency', 'services', 'store', 'portfolio', 'process', 'contact'];
const HIDDEN_BY_DEFAULT = { index: true, agency: true, services: true, store: true, portfolio: false, process: true, contact: true };

function pageFromPath() {
  const m = location.pathname.match(/([a-z]+)(?:\.html)?\/?$/);
  if (!m) return 'index';
  return PAGE_KEYS.includes(m[1]) ? m[1] : 'index';
}

let CFG = (STATE && STATE.config) || { pagesVisible: HIDDEN_BY_DEFAULT, usdRate: 305, packageMinQty: 2 };
let PRODUCTS = (STATE && Array.isArray(STATE.products) && STATE.products) || null;
const page = (STATE && STATE.page) || pageFromPath();
const hiddenKeys = cfg => PAGE_KEYS.filter(k => !cfg.pagesVisible || cfg.pagesVisible[k] === false);

// ---------- currency (Rs. / $ toggle on the store page) ----------
const CUR_KEY = 'gc_currency';
const getCurrency = () => (localStorage.getItem(CUR_KEY) === 'USD' ? 'USD' : 'LKR');
const usdRate = () => (Number(CFG.usdRate) > 0 ? Number(CFG.usdRate) : 305);
const fmt = n => money(n, getCurrency(), usdRate());
const priceOpts = () => ({ currency: getCurrency(), usdRate: usdRate(), icons: (STATE && STATE.icons) || {} });

// ---------- store ----------
const CART_KEY = 'gc_cart';
const cart = new Map(); // productId -> { product, qty }
const productById = id => (PRODUCTS || []).find(p => p.id === id) || { pricing: {} };
const cartQty = () => [...cart.values()].reduce((n, l) => n + l.qty, 0);
const packageMode = () => cartQty() >= minQty();
const minQty = () => Number(CFG.packageMinQty) || 2;

function saveCart() {
  try { sessionStorage.setItem(CART_KEY, JSON.stringify([...cart.entries()].map(([id, l]) => ({ id, qty: l.qty })))); } catch { /* private mode */ }
}
function restoreCart() {
  try {
    (JSON.parse(sessionStorage.getItem(CART_KEY) || '[]') || []).forEach(({ id, qty }) => {
      const p = (PRODUCTS || []).find(x => x.id === id);
      if (p && qty > 0) cart.set(id, { product: p, qty: Math.min(999, qty) });
    });
  } catch { /* corrupt — ignore */ }
}

function bindCard(article) {
  const id = article.dataset.product;
  const max = parseInt((article.querySelector('.gc-max') || {}).value, 10) || 99;
  const tier = article.querySelector('.gc-tier');
  const qtyEl = article.querySelector('.gc-qty');
  const line = article.querySelector('.gc-line');
  const getQty = () => (tier ? parseInt(tier.value, 10) : parseInt(qtyEl.textContent, 10)) || 1;
  const setQty = q => {
    q = Math.max(1, Math.min(max, q));
    if (tier) tier.value = String(q); else qtyEl.textContent = q;
    line.textContent = fmt(lineTotal(productById(id), q, packageMode()));
  };

  // tiered cards (catalog setup): radiogroup buttons replace the old <select>.
  // picking a size also updates the label/price/estimated box like the reference.
  const tierBtns = [...article.querySelectorAll('.gc-tier-btn')];
  if (tierBtns.length) {
    const label = article.querySelector('.gc-tier-label');
    const priceEl = article.querySelector('.gc-price');
    const applyTier = btn => {
      const q = parseInt(btn.dataset.tier, 10) || 1;
      tierBtns.forEach(b => {
        const on = b === btn;
        b.setAttribute('aria-checked', on ? 'true' : 'false');
        b.classList.toggle('border-peri/60', on);
        b.classList.toggle('bg-gradient-to-b', on);
        b.classList.toggle('from-royal/30', on);
        b.classList.toggle('to-twilight/30', on);
        b.classList.toggle('text-white', on);
        b.classList.toggle('shadow-[0_0_18px_rgba(38,92,187,0.35)]', on);
        b.classList.toggle('border-white/10', !on);
        b.classList.toggle('bg-white/[0.03]', !on);
        b.classList.toggle('text-white/55', !on);
      });
      const p = productById(id);
      const t = tierFor(p, q) || (p.pricing.tiers || [])[0];
      if (label) label.textContent = t.label || `Up to ${t.items} items`;
      if (priceEl) priceEl.textContent = fmt(t.standard);
      if (line) line.textContent = fmt(lineTotal(p, q, packageMode()));
      article.dataset.qty = String(q);
    };
    tierBtns.forEach(b => b.addEventListener('click', () => applyTier(b)));
    const q0 = parseInt(article.dataset.qty, 10) || 0;
    const cur = tierBtns.find(b => (parseInt(b.dataset.tier, 10) || 0) === q0) || tierBtns[0];
    if (cur !== tierBtns[0]) applyTier(cur);
    article.dataset.qty = String(parseInt(cur.dataset.tier, 10) || 1);
  } else if (tier) {
    tier.addEventListener('change', () => setQty(getQty()));
  } else if (qtyEl) {
    article.querySelector('.gc-dec').addEventListener('click', () => setQty(getQty() - 1));
    article.querySelector('.gc-inc').addEventListener('click', () => setQty(getQty() + 1));
  }

  article.querySelector('.gc-add').addEventListener('click', () => {
    // tiered: qty from the active radiobutton; one-off: qty 1; else stepper
    const q = tierBtns.length ? parseInt(article.dataset.qty, 10) || 1
      : oneOffCard(article) ? 1 : getQty();
    addToCart(id, q);
  });
}

// one-off flat cards render no stepper; their quantity is always 1
function oneOffCard(article) {
  return !article.querySelector('.gc-qty') && !article.querySelector('.gc-tier') && !article.querySelector('.gc-tier-btn');
}

// (re)draw the product cards from PRODUCTS — used when the server did not
// render them, or when the currency changes
function renderStore(products) {
  const shelf = document.getElementById('store-shelf');
  if (!shelf || !Array.isArray(products)) return;
  PRODUCTS = products;
  shelf.innerHTML = products.map(p => cardHTML(p, priceOpts())).join('');
  shelf.dataset.currency = getCurrency();
  bindStore(shelf);
}

function bindStore(shelf) {
  $$('article[data-product]', shelf || document).forEach(bindCard);
}

// ---- category tabs above the shelf ----
const TAB_ACTIVE = 'bg-gradient-to-r from-royal to-twilight text-white shadow-[0_0_22px_rgba(38,92,187,0.4)]';
const TAB_IDLE = 'border border-white/10 bg-white/[0.03] text-white/55 hover:border-white/25 hover:text-white';
function bindStoreTabs() {
  const tabs = $$('[id^="store-tab-"]');
  if (!tabs.length || tabs[0].dataset.bound) return;
  tabs.forEach(b => {
    b.dataset.bound = '1';
    b.addEventListener('click', () => {
      const cat = b.id.replace('store-tab-', '');
      tabs.forEach(x => {
        const on = x === b;
        x.setAttribute('aria-selected', String(on));
        x.classList.remove(...TAB_ACTIVE.split(' '), ...TAB_IDLE.split(' '));
        x.classList.add(...(on ? TAB_ACTIVE : TAB_IDLE).split(' '));
      });
      $$('#store-shelf article[data-cat]').forEach(a => a.classList.toggle('hidden', cat !== 'all' && a.dataset.cat !== cat));
    });
  });
}

// ---- cart ----
function addToCart(id, qty) {
  const product = productById(id);
  if (!product.id) return;
  const card = $(`article[data-product="${CSS.escape(id)}"]`);
  const max = parseInt((card && card.querySelector('.gc-max') || {}).value, 10) || 99;
  const line = cart.get(id) || { product, qty: 0 };
  line.qty = Math.min(max, line.qty + qty);
  cart.set(id, line);
  saveCart();
  renderCart();
  cartToast(product, qty);
}

function removeFromCart(id) {
  const line = cart.get(id);
  if (!line) return;
  cart.delete(id);
  saveCart();
  renderCart();
  cartToastRemoved(line.product);
}

let removedTimer = null;
function cartToastRemoved(product) {
  let t = document.getElementById('gc-cart-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'gc-cart-toast';
    t.className = 'gc-cart-toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = `Removed ${product.name} from your package`;
  t.classList.add('is-shown');
  clearTimeout(removedTimer);
  removedTimer = setTimeout(() => t.classList.remove('is-shown'), 2200);
  // fab may now be empty -> hide it
  if (cartQty() === 0) {
    const fab = document.getElementById('gc-cart-fab');
    if (fab) fab.hidden = true;
  }
}

function cartTotals() {
  const pkg = packageMode();
  let total = 0, n = 0;
  cart.forEach(l => { n += l.qty; total += lineTotal(l.product, l.qty, pkg); });
  return { total, n, pkg };
}

let toastTimer = null;
function cartToast(product, qty) {
  let t = document.getElementById('gc-cart-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'gc-cart-toast';
    t.className = 'gc-cart-toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = `Added ${qty} × ${product.name} to your package`;
  t.classList.add('is-shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-shown'), 2200);
  const fab = document.getElementById('gc-cart-fab');
  if (fab) { fab.classList.remove('gc-bump'); void fab.offsetWidth; fab.classList.add('gc-bump'); }
}

// floating "Your package" button: shown on phones (the aside is desktop-only)
function updateFab(n, total) {
  let b = document.getElementById('gc-cart-fab');
  if (n === 0) { if (b) b.hidden = true; return; }
  if (!b) {
    b = document.createElement('button');
    b.id = 'gc-cart-fab';
    b.type = 'button';
    b.className = 'gc-cart-fab';
    b.setAttribute('aria-label', 'Open your package');
    b.addEventListener('click', openDrawer);
    document.body.appendChild(b);
  }
  b.innerHTML = `Your package · ${n} ${n === 1 ? 'item' : 'items'} · <span class="gc-tabular">${esc(fmt(total))}</span>`;
  b.hidden = false;
}

// ---- mobile cart drawer ----
function drawerEl() {
  let d = document.getElementById('gc-cart-drawer');
  if (d) return d;
  d = document.createElement('div');
  d.id = 'gc-cart-drawer';
  d.className = 'gc-drawer';
  d.hidden = true;
  d.innerHTML = `
    <div class="gc-drawer-backdrop" data-close></div>
    <div class="gc-drawer-panel" role="dialog" aria-modal="true" aria-label="Your package">
      <button type="button" class="gc-x" aria-label="Close" data-close>×</button>
      <h2 class="gc-h2">Your package</h2>
      <p class="gc-sub gc-drawer-sub"></p>
      <ul class="gc-drawer-list"></ul>
      <div class="gc-drawer-total"><span>Package total</span><span class="gc-total gc-drawer-sum"></span></div>
      <button type="button" class="gc-btn gc-drawer-send">Enquire about this package</button>
      <p class="gc-note">No payment now — we reply with a quote within 24h.</p>
    </div>`;
  d.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeDrawer(); });
  d.querySelector('.gc-drawer-send').addEventListener('click', () => { closeDrawer(); openOrderForm(); });
  document.body.appendChild(d);
  return d;
}
function openDrawer() {
  const d = drawerEl();
  fillDrawer();
  d.hidden = false;
  requestAnimationFrame(() => d.classList.add('is-open'));
  document.body.style.overflow = 'hidden';
}
function closeDrawer() {
  const d = document.getElementById('gc-cart-drawer');
  if (!d || d.hidden) return;
  d.classList.remove('is-open');
  d.hidden = true;
  document.body.style.overflow = '';
}
function fillDrawer() {
  const d = drawerEl();
  const { total, n } = cartTotals();
  d.querySelector('.gc-drawer-sub').textContent = n === 0 ? 'Nothing added yet.'
    : `Bundle discounts apply from ${minQty()} items.`;
  d.querySelector('.gc-drawer-list').innerHTML = cartLinesHTML() || '<li class="gc-empty">Nothing added yet.</li>';
  d.querySelector('.gc-drawer-sum').textContent = fmt(total);
  d.querySelector('.gc-drawer-send').disabled = n === 0;
}
function cartLinesHTML() {
  const opts = { currency: getCurrency(), usdRate: usdRate(), packageMinQty: minQty() };
  return [...cart.values()].map(l => `<li>${cartLineHTML(l, { ...opts, packageMode: packageMode() })}</li>`).join('');
}

// ---- desktop package aside ----
let emptyPackageHTML = null;
const packageAside = () => $('aside[aria-label="Your package"]');
const enquireButton = () => [...(packageAside()?.querySelectorAll('button') || [])]
  .find(b => /Enquire about this package/i.test(b.textContent));

function renderCart() {
  const aside = packageAside();
  const { total, n } = cartTotals();
  updateFab(n, total);
  if (aside) {
    const badge = aside.querySelector('span.rounded-full');
    if (badge) badge.textContent = n;
    const list = aside.querySelector('.overflow-y-auto');
    if (list) {
      if (cart.size === 0 && emptyPackageHTML) list.innerHTML = emptyPackageHTML;
      else if (cart.size) list.innerHTML = cartLinesHTML();
    }
    const totalEl = aside.querySelector('.text-bio-bright');
    if (totalEl) totalEl.textContent = fmt(total);
    const btn = enquireButton();
    if (btn) { btn.disabled = n === 0; btn.style.opacity = n === 0 ? '.5' : ''; btn.style.cursor = n === 0 ? 'not-allowed' : ''; }
  }
  const drawer = document.getElementById('gc-cart-drawer');
  if (drawer && !drawer.hidden) fillDrawer();
}

// re-price the cards and the cart after a currency change
function refreshPrices() {
  const shelf = document.getElementById('store-shelf');
  if (PRODUCTS && shelf && shelf.dataset.currency !== getCurrency() && shelf.querySelector('article[data-product]')) {
    renderStore(PRODUCTS);
  }
  renderCart();
  $$('select[data-currency]').forEach(s => { s.value = getCurrency(); });
}

// one delegated listener covers remove buttons wherever the cart is drawn
// (desktop aside, phone drawer, order modal)
document.addEventListener('click', e => {
  const btn = e.target.closest('[data-remove]');
  if (btn) removeFromCart(btn.dataset.remove);
});

// ---- enquiry form. Replaces the browser prompt() dialogs, which several
//      in-app browsers block — the enquiry then silently did nothing. ----
function orderModal() {
  let m = document.getElementById('gc-order-modal');
  if (m) return m;
  m = document.createElement('div');
  m.id = 'gc-order-modal';
  m.className = 'gc-modal';
  m.hidden = true;
  m.innerHTML = `
    <div class="gc-modal-backdrop" data-close></div>
    <div class="gc-modal-panel" role="dialog" aria-modal="true" aria-labelledby="gc-order-title">
      <button type="button" class="gc-x" aria-label="Close" data-close>×</button>
      <div class="gc-order-body">
        <h2 class="gc-h2" id="gc-order-title">Enquire about this package</h2>
        <p class="gc-sub">No payment now — tell us where to reply and we will send a quote within 24 hours.</p>
        <ul class="gc-order-list"></ul>
        <div class="gc-drawer-total"><span>Package total</span><span class="gc-total gc-order-total"></span></div>
        <form class="gc-form" novalidate>
          <label class="gc-field">Your name
            <input name="name" required maxlength="200" autocomplete="name" placeholder="e.g. Nimal Perera">
          </label>
          <label class="gc-field">Email
            <input name="email" type="email" required maxlength="200" autocomplete="email" placeholder="you@example.com">
          </label>
          <label class="gc-field">Phone / WhatsApp <span class="gc-opt">(optional)</span>
            <input name="phone" type="tel" maxlength="60" autocomplete="tel" placeholder="+94 7x xxx xxxx">
          </label>
          <label class="gc-field">Anything we should know? <span class="gc-opt">(optional)</span>
            <textarea name="message" rows="3" maxlength="4000" placeholder="Deadlines, brand names, file links…"></textarea>
          </label>
          <p class="gc-form-msg" role="alert" hidden></p>
          <button type="submit" class="gc-btn gc-form-send">Send enquiry</button>
        </form>
        <div class="gc-order-done" hidden>
          <p class="gc-done-title">Enquiry received</p>
          <p class="gc-sub">Thank you! We will reply to <span class="gc-done-mail"></span> with your quote.</p>
          <button type="button" class="gc-btn" data-close>Close</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(m);
  m.addEventListener('click', e => { if (e.target.closest('[data-close]')) closeOrderForm(); });
  m.addEventListener('keydown', e => { if (e.key === 'Escape') closeOrderForm(); });
  m.querySelector('form').addEventListener('submit', submitOrder);
  return m;
}

function openOrderForm() {
  if (cart.size === 0) return;
  const m = orderModal();
  m.querySelector('.gc-order-list').innerHTML = cartLinesHTML();
  m.querySelector('.gc-order-total').textContent = fmt(cartTotals().total);
  m.querySelector('form').hidden = false;
  m.querySelector('.gc-order-done').hidden = true;
  m.querySelector('.gc-form-msg').hidden = true;
  m.hidden = false;
  requestAnimationFrame(() => m.classList.add('is-open'));
  document.body.style.overflow = 'hidden';
  m.querySelector('input[name="name"]').focus();
}
function closeOrderForm() {
  const m = document.getElementById('gc-order-modal');
  if (!m) return;
  m.classList.remove('is-open');
  m.hidden = true;
  document.body.style.overflow = '';
}

async function readJson(r) {
  const text = await r.text();
  try { return JSON.parse(text); } catch { return { error: `The server returned an unexpected response (${r.status}).` }; }
}

async function submitOrder(e) {
  e.preventDefault();
  const form = e.target;
  const msg = form.querySelector('.gc-form-msg');
  const data = Object.fromEntries(new FormData(form).entries());
  const name = (data.name || '').trim();
  const email = (data.email || '').trim();
  msg.hidden = true;
  if (!name) { msg.textContent = 'Please tell us your name.'; msg.hidden = false; form.name.focus(); return; }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = 'Please enter a valid email address.'; msg.hidden = false; form.email.focus(); return; }

  const btn = form.querySelector('.gc-form-send');
  btn.disabled = true;
  btn.textContent = 'Sending…';
  try {
    const r = await fetch('/api/orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'package', name, email,
        phone: (data.phone || '').trim() || undefined,
        message: (data.message || '').trim() || undefined,
        // quantities only — the server recomputes every price from the catalogue
        items: [...cart.values()].map(l => ({ productId: l.product.id, qty: l.qty })),
      }),
    });
    const j = await readJson(r);
    if (!r.ok || !j.ok) throw new Error(j.error || 'The enquiry could not be saved.');
    // success: empty the package and confirm
    cart.clear(); saveCart(); renderCart(); closeDrawer(); form.reset();
    showOrderDone(email);
  } catch (err) {
    msg.textContent = `${err.message} Please try again or email us directly.`;
    msg.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send enquiry';
  }
}
function showOrderDone(email) {
  const m = orderModal();
  m.querySelector('.gc-done-mail').textContent = email;
  m.querySelector('form').hidden = true;
  m.querySelector('.gc-order-done').hidden = false;
}

// ---------- page visibility ----------
function hideLinks(keys) {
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
    const rateBefore = usdRate();
    CFG = { ...CFG, ...fresh };
    if (hiddenKeys(fresh).includes(page)) { location.replace('/'); return; }
    hideLinks(hiddenKeys(fresh));
    if (usdRate() !== rateBefore && getCurrency() === 'USD') refreshPrices();
    if (fresh.storeOpen === false && page === 'store' && !$('.gc-store-closed')) {
      document.getElementById('store-shelf')?.insertAdjacentHTML('afterbegin',
        '<p class="gc-store-closed gc-notice glass rounded-2xl p-5">The store is temporarily closed for new orders. Please contact us directly.</p>');
    }
  } catch { /* the server-rendered config stays in effect */ }
}

// ---------- mobile menu ----------
function buildMenu() {
  const btn = $('button[aria-label="Open menu"]');
  if (!btn) return;
  const hidden = hiddenKeys(CFG);
  const links = [
    ['Agency', '/agency'], ['Services', '/services'], ['Store', '/store'],
    ['Portfolio', '/portfolio'], ['Process', '/process'], ['Contact', '/contact'],
  ];
  const arrow = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></svg>';
  const menu = document.createElement('div');
  menu.id = 'gc-menu';
  menu.hidden = true;
  menu.innerHTML = `
      <div class="gc-menu-veil"></div>
      <div class="gc-menu-panel">
        <ul>
          ${links.map(([label, href]) => `<li${hidden.includes(href.slice(1)) ? ' class="gc-page-hidden"' : ''}><a href="${href}"${page === href.slice(1) ? ' aria-current="page"' : ''}>${label}${arrow}</a></li>`).join('')}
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
  addEventListener('keydown', e => { if (e.key === 'Escape') setOpen(false); });
  menu.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });
}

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
  const apply = el => el.classList.toggle('is-scrolled', window.scrollY > 24);
  $$('header.fixed').forEach(apply);
  $$('[data-glass-scroll]').forEach(apply);
}

// ---------- tracking ----------
function track() {
  try {
    let vid = localStorage.getItem('gc_vid');
    if (!vid) { vid = crypto.randomUUID(); localStorage.setItem('gc_vid', vid); }
    let sid = sessionStorage.getItem('gc_sid');
    if (!sid) { sid = crypto.randomUUID(); sessionStorage.setItem('gc_sid', sid); }
    fetch('/api/stats', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ page: page === 'index' ? '/' : '/' + page, referrer: document.referrer || null, visitorId: vid, sessionId: sid }),
    }).catch(() => {});
  } catch { /* never break the page */ }
}

// ---------- portfolio ----------
function initPortfolio() {
  const grid = document.getElementById('project-grid');
  if (!grid) return;
  $$('.fbtn').forEach(b => b.addEventListener('click', () => {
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
  }));
  // The projects are server-rendered. Without the state block (HTML from a
  // cache that predates this feature) load them once from the API.
  if (STATE && STATE.portfolio) return;
  fetch('/api/portfolio', { headers: { 'Content-Type': 'application/json' } })
    .then(r => r.json())
    .then(d => {
      const active = rows => (rows || []).filter(r => r.active !== false);
      const projects = active(d.projects);
      if (projects.length) grid.innerHTML = projects.map((p, i) => projectHTML(p, i)).join('');
      const logos = active(d.logos);
      const wall = document.getElementById('logo-wall');
      if (wall && logos.length) wall.innerHTML = logos.map(l => logoHTML(l)).join('');
      const quotes = active(d.testimonials);
      const tg = document.getElementById('testimonial-grid');
      if (tg && quotes.length) tg.innerHTML = quotes.map(t => testimonialHTML(t)).join('');
    })
    .catch(() => {});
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
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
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
      status.textContent = `${err.message} Please email us directly.`;
      status.hidden = false;
    }
  });
}

// ---------- back to top ----------
$$('[aria-label="Scroll back to top"]').forEach(a => {
  a.addEventListener('click', e => { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
});

// ---------- store boot ----------
function bindCurrencySwitch() {
  // value=true styling for the glass segmented toggle (select stays native)
  const markSegment = s => s.classList.toggle('is-usd', s.value === 'USD');
  $$('select[data-currency]').forEach(s => {
    s.value = getCurrency();
    markSegment(s);
    s.addEventListener('change', () => {
      try { localStorage.setItem(CUR_KEY, s.value); } catch { /* ignore */ }
      markSegment(s);
      refreshPrices();
    });
  });
}

function initStore() {
  const shelf = document.getElementById('store-shelf');
  if (!shelf) return;
  const ready = () => { restoreCart(); renderCart(); enquireButton()?.addEventListener('click', openOrderForm); bindStoreTabs(); bindCurrencySwitch(); };
  if (PRODUCTS && PRODUCTS.length) {
    // server-rendered cards: bind them as they are (re-draw only for a saved USD preference)
    if (getCurrency() === 'USD') renderStore(PRODUCTS);
    else shelf.dataset.currency = 'LKR';
    bindStore(shelf);
    ready();
    return;
  }
  // no cards in the HTML (database was unreachable when it was rendered): try once more
  fetch('/api/products', { headers: { 'Content-Type': 'application/json' } })
    .then(r => r.json())
    .then(products => {
      if (!Array.isArray(products) || !products.length) return;
      renderStore(products);
      ready();
    })
    .catch(() => {});
}

// ---------- boot ----------
document.addEventListener('DOMContentLoaded', () => {
  buildMenu();
  reveals();
  track();
  glassScroll();
  addEventListener('scroll', () => requestAnimationFrame(glassScroll), { passive: true });
  hideLinks(hiddenKeys(CFG));
  const aside = packageAside();
  const list = aside && aside.querySelector('.overflow-y-auto');
  if (list) emptyPackageHTML = list.innerHTML;
  initStore();
  initPortfolio();
  bindContactForm();
  refreshConfig();
});
