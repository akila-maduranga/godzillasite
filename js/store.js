/* Godzilla Cinegraph — browser runtime, part 2: the store (/store only).
       1. category tabs, quantity controls, tiered "catalog size" buttons
       2. currency switch (Rs. / $)
       3. the package: desktop aside, phone drawer, floating button
       4. the enquiry form → POST /api/orders, with an email / WhatsApp
          fallback when the order could not be saved
   The cards are drawn by shared/markup.js and priced by shared/pricing.js —
   the same two modules the server uses, so the total shown here is the total
   the server stores. */
import { $$, $, CFG, STATE, CUR_KEY, getCurrency, usdRate, readJson, onConfigChange } from './core.js';
import { esc } from '../shared/text.js';
import { money, productCardHTML, bundleCardHTML, cartLineHTML } from '../shared/markup.js';
import { lineTotal, tierFor, quote } from '../shared/pricing.js';

const fmt = n => money(n, { currency: getCurrency(), usdRate: usdRate() });
const priceOpts = () => ({ currency: getCurrency(), usdRate: usdRate(), icons: (STATE && STATE.icons) || {} });

let PRODUCTS = (STATE && Array.isArray(STATE.products) && STATE.products) || null;
const productById = id => (PRODUCTS || []).find(p => p.id === id) || { pricing: {} };
const minQty = () => Number(CFG.packageMinQty) || 2;

// ---------- cart ----------
const CART_KEY = 'gc_cart';
const cart = new Map(); // productId -> { product, qty }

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

// One call to the shared pricing engine prices the whole package.
function cartQuote() {
  const items = [...cart.values()].map(l => ({ productId: l.product.id, qty: l.qty }));
  const byId = new Map((PRODUCTS || []).map(p => [p.id, p]));
  return quote(items, byId, { packageMinQty: minQty() });
}
function cartTotals() {
  const q = cartQuote();
  return q.ok ? { total: q.total, pkg: q.packageMode } : { total: 0, pkg: false };
}
const cartQty = () => [...cart.values()].reduce((n, l) => n + l.qty, 0);
const packageMode = () => cartTotals().pkg;

// ---------- product cards ----------
// one-off flat cards (and bundles) render no stepper; their quantity is always 1

function bindCard(article) {
  const id = article.dataset.product;
  const max = parseInt((article.querySelector('.gc-max') || {}).value, 10) || 99;
  const qtyEl = article.querySelector('.gc-qty');
  const line = article.querySelector('.gc-line');
  // flat one-off cards (and bundles) have no stepper: quantity is always 1
  const oneOff = !qtyEl && !article.querySelector('.gc-tier-btn');
  // read the stepper when it exists; never touch qtyEl when it does not
  const getQty = () => (oneOff ? 1 : Math.max(1, Math.min(max, parseInt(qtyEl.textContent, 10) || 1)));
  const setQty = q => {
    if (!qtyEl) return;
    q = Math.max(1, Math.min(max, q));
    qtyEl.textContent = q;
    if (line) line.textContent = fmt(lineTotal(productById(id), q, packageMode()));
  };

  // tiered cards (catalog setup): the size buttons pick the tier and update
  // the label, the price and the estimated box
  const tierBtns = [...article.querySelectorAll('.gc-tier-btn')];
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
    const t = tierFor(p.pricing, q) || (p.pricing.tiers || [])[0];
    if (t) {
      if (label) label.textContent = t.label || `Up to ${t.items} items`;
      if (priceEl) priceEl.textContent = fmt(t.standard);
    }
    if (line) line.textContent = fmt(lineTotal(p, q, packageMode()));
    article.dataset.qty = String(q);
  };
  if (tierBtns.length) {
    tierBtns.forEach(b => b.addEventListener('click', () => applyTier(b)));
    applyTier(tierBtns[0]);
  } else if (qtyEl) {
    article.querySelector('.gc-dec').addEventListener('click', () => setQty(getQty() - 1));
    article.querySelector('.gc-inc').addEventListener('click', () => setQty(getQty() + 1));
  }

  article.querySelector('.gc-add').addEventListener('click', () => {
    // tiered: quantity of the active size button; one-off/bundle: 1; else the stepper
    const q = tierBtns.length ? parseInt(article.dataset.qty, 10) || 1 : getQty();
    addToCart(id, q);
  });
}

function bindStore(shelf) {
  $$('article[data-product]', shelf || document).forEach(bindCard);
}

// (re)draw the product cards — when the server could not render them, or
// when the currency changes. Bundles need the whole catalogue to show what
// they contain, so they are drawn with it.
function renderStore(products) {
  const shelf = document.getElementById('store-shelf');
  if (!shelf || !Array.isArray(products)) return;
  PRODUCTS = products;
  const byId = new Map(products.map(p => [p.id, p]));
  const plain = products.filter(p => !(p.pricing && p.pricing.kind === 'bundle'));
  const bundles = products.filter(p => p.pricing && p.pricing.kind === 'bundle');
  const priceOpt = { ...priceOpts(), icons: (STATE && STATE.icons) || {} };
  let html = '';
  if (bundles.length) {
    html += `<div class="gc-bundles"><p class="mb-3 text-[11px] font-semibold uppercase tracking-[0.3em] text-peri">Bundles &amp; offers</p><div class="grid gap-4 sm:grid-cols-2 sm:gap-5">${bundles.map(p => bundleCardHTML(p, priceOpt, byId)).join('')}</div></div>`;
  }
  html += plain.map(p => productCardHTML(p, priceOpt)).join('');
  shelf.innerHTML = html;
  shelf.dataset.currency = getCurrency();
  bindStore(shelf);
  applyStoreOpen();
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

// ---- adding and removing ----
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
  toast(`Added ${qty} × ${product.name} to your package`);
  bumpFab();
}

function removeFromCart(id) {
  const line = cart.get(id);
  if (!line) return;
  cart.delete(id);
  saveCart();
  renderCart();
  toast(`Removed ${line.product.name} from your package`);
}

// ---------- floating "Your package" button (phones: the aside is desktop-only) ----------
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
function bumpFab() {
  const fab = document.getElementById('gc-cart-fab');
  if (fab) { fab.classList.remove('gc-bump'); void fab.offsetWidth; fab.classList.add('gc-bump'); }
}

let toastTimer = null;
function toast(text) {
  let t = document.getElementById('gc-cart-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'gc-cart-toast';
    t.className = 'gc-cart-toast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.classList.add('is-shown');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-shown'), 2200);
}

// ---------- phone cart drawer ----------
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
  const n = cartQty();
  const { total, pkg } = cartTotals();
  d.querySelector('.gc-drawer-sub').textContent = n === 0 ? 'Nothing added yet.'
    : `Bundle discounts apply from ${minQty()} items.`;
  d.querySelector('.gc-drawer-list').innerHTML = cartLinesHTML(pkg) || '<li class="gc-empty">Nothing added yet.</li>';
  d.querySelector('.gc-drawer-sum').textContent = fmt(total);
  d.querySelector('.gc-drawer-send').disabled = n === 0;
}
function cartLinesHTML(pkg = packageMode()) {
  const opts = { currency: getCurrency(), usdRate: usdRate(), packageMode: pkg };
  return [...cart.values()].map(l => `<li>${cartLineHTML(l, opts)}</li>`).join('');
}

// ---------- desktop package aside ----------
let emptyPackageHTML = null;
const packageAside = () => $('aside[aria-label="Your package"]');
const enquireButton = () => [...(packageAside()?.querySelectorAll('button') || [])]
  .find(b => /Enquire about this package/i.test(b.textContent));

function renderCart() {
  const aside = packageAside();
  const n = cartQty();
  const { total } = cartTotals();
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
  }
  const drawer = document.getElementById('gc-cart-drawer');
  if (drawer && !drawer.hidden) fillDrawer();
  applyStoreOpen();
}

// "temporarily closed": the notice goes on top of the shelf and ordering is
// switched off, in the page and in any tab that is already open
function applyStoreOpen() {
  const shelf = document.getElementById('store-shelf');
  if (!shelf) return;
  const closed = CFG.storeOpen === false;
  if (closed && !$('.gc-store-closed')) {
    shelf.insertAdjacentHTML('afterbegin',
      `<p class="gc-store-closed gc-notice glass rounded-2xl p-5">The store is temporarily closed for new orders. Please contact us directly.</p>`);
  }
  if (!closed) $('.gc-store-closed')?.remove();
  $$('button.gc-add', shelf).forEach(b => { b.disabled = closed; });
  const btn = enquireButton();
  if (btn) { btn.disabled = closed || cart.size === 0; btn.style.opacity = closed || cart.size === 0 ? '.5' : ''; btn.style.cursor = closed || cart.size === 0 ? 'not-allowed' : ''; }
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

// ---------- currency switch ----------
// value=true styling for the glass segmented toggle (select stays native)
function bindCurrencySwitch() {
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
// the admin changed the exchange rate (background config refresh)
onConfigChange(fresh => { if (fresh.usdRate !== undefined && getCurrency() === 'USD') refreshPrices(); });

// ---------- enquiry form ----------
// A form in the page replaces the browser prompt() dialogs, which several
// in-app browsers block — the enquiry then silently did nothing.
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
          <!-- hidden "website" field: only spam bots fill it in -->
          <input type="text" name="website" tabindex="-1" autocomplete="off" hidden aria-hidden="true">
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
          <p class="gc-sub gc-done-ref"></p>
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
  if (cart.size === 0 || CFG.storeOpen === false) return;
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

// The package as a plain-text message, for the email / WhatsApp fallback.
function enquiryText() {
  const q = cartQuote();
  const lines = q.ok ? q.lines.map(l => `- ${l.name} × ${l.qty} — ${fmt(l.total)}`) : [];
  return ['Hello Godzilla Cinegraph, I would like a quote for this package:', ...lines,
    `Estimated total: ${fmt(q.ok ? q.total : 0)}${q.ok && q.packageMode ? ' (Package & Save rates)' : ''}`].join('\n');
}

// Shown when the order could not be saved: the same enquiry, one click away.
function fallbackHTML() {
  const text = encodeURIComponent(enquiryText());
  const digits = String(CFG.contactPhone || '').replace(/\D/g, '');
  const whatsapp = digits.length >= 9
    ? `https://wa.me/${digits}?text=${text}`
    : `${CFG.whatsapp}${CFG.whatsapp.includes('?') ? '&' : '?'}text=${text}`;
  return `You can also send it directly by <a class="gc-link" href="mailto:${esc(CFG.contactEmail)}?subject=${encodeURIComponent('Package enquiry')}&body=${text}">email</a> or <a class="gc-link" href="${esc(whatsapp)}" target="_blank" rel="noopener noreferrer">WhatsApp</a>.`;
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
        currency: getCurrency(),
        phone: (data.phone || '').trim() || undefined,
        message: (data.message || '').trim() || undefined,
        website: data.website || undefined,
        // quantities only — the server recomputes every price from the catalogue
        items: [...cart.values()].map(l => ({ productId: l.product.id, qty: l.qty })),
      }),
    });
    const j = await readJson(r);
    if (!r.ok || !j.ok) throw new Error(j.error || 'The enquiry could not be saved.');
    // success: empty the package and confirm
    cart.clear(); saveCart(); renderCart(); closeDrawer(); form.reset();
    showOrderDone(email, j.id);
  } catch (err) {
    msg.innerHTML = `${esc(err.message)} ${fallbackHTML()}`;
    msg.hidden = false;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Send enquiry';
  }
}
function showOrderDone(email, id) {
  const m = orderModal();
  m.querySelector('.gc-done-mail').textContent = email;
  // the first characters of the order id let the customer refer to it later
  m.querySelector('.gc-done-ref').textContent = id ? `Your reference is GC-${String(id).replace(/-/g, '').slice(0, 6).toUpperCase()}.` : '';
  m.querySelector('form').hidden = true;
  m.querySelector('.gc-order-done').hidden = false;
}

// ---------- store boot ----------
function initStore() {
  const shelf = document.getElementById('store-shelf');
  if (!shelf) return;
  const aside = packageAside();
  const list = aside && aside.querySelector('.overflow-y-auto');
  if (list) emptyPackageHTML = list.innerHTML;
  const ready = () => { restoreCart(); renderCart(); enquireButton()?.addEventListener('click', openOrderForm); bindStoreTabs(); bindCurrencySwitch(); };
  if (PRODUCTS && PRODUCTS.length) {
    // server-rendered cards: bind them as they are (re-draw only for a saved USD preference)
    if (getCurrency() === 'USD') renderStore(PRODUCTS);
    else shelf.dataset.currency = 'LKR';
    bindStore(shelf);
    ready();
    return;
  }
  // no cards in the HTML: try once more from the API
  fetch('/api/products', { headers: { 'Content-Type': 'application/json' } })
    .then(r => r.json())
    .then(products => {
      if (!Array.isArray(products) || !products.length) return;
      renderStore(products);
      ready();
    })
    .catch(() => {});
}

document.addEventListener('DOMContentLoaded', initStore);
