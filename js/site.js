/* Godzilla Cinegraph — client runtime for the static multi-page site.
   Responsibilities:
   1. mobile menu (the hamburger button on small screens)
   2. scroll + reveal animations (IntersectionObserver, reduced-motion aware)
   3. fire-and-forget page-view tracking (POST /api/stats)
   4. load public config (GET /api/config) and apply email/phone/whatsapp
   5. on store.html: hydrate #store-shelf with products (GET /api/products),
      run quantity controls, cart logic (Package & Save rates) and submit
      orders (POST /api/orders); falls back to the server-rendered prices
      when the API is unreachable.
*/
(() => {
  'use strict';

  // ---------- tiny helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  // ---------- currency (Rs. / $ toggle on the store page) ----------
  const CUR_KEY = 'gc_currency';
  const CURRENCIES = {
    LKR: { symbol: 'Rs. ', rate: 1 },
    USD: { symbol: '$', rate: 1 / 305 }, // refreshed from config.usdRate when known
  };
  const getCurrency = () => localStorage.getItem(CUR_KEY) || 'LKR';
  const setCurrency = c => localStorage.setItem(CUR_KEY, c);
  const fmt = n => {
    const cur = getCurrency();
    if (cur === 'USD') {
      const rate = (window.__usdRate && CURRENCIES.USD.rate === 1 / 305) ? (1 / window.__usdRate) : CURRENCIES.USD.rate;
      return '$' + Math.round(n * (rate || 1 / 305)).toLocaleString('en-US');
    }
    return 'Rs. ' + Number(n).toLocaleString('en-US');
  };
  // re-render every visible price when the currency changes
  const refreshPrices = () => {
    const products = window.__GC_PRODUCTS;
    if (products) { renderStore(products); renderCart(); }
    $$('select[data-currency]').forEach(s => s.value = getCurrency());
  };
  const bindCurrencySwitch = () => {
    $$('select[data-currency]').forEach(s => {
      s.value = getCurrency();
      s.addEventListener('change', e => {
        setCurrency(e.target.value);
        refreshPrices();
      });
    });
  };

  const API = path => fetch(path, { headers: { 'Content-Type': 'application/json' } });
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- 0a. mobile menu ----------
  function buildMenu() {
    const btn = $('button[aria-label="Open menu"]');
    if (!btn) return;
    const page = (location.pathname.match(/([a-z]+)\.html/) || [])[1];
    const links = [
      ['Agency', '/agency.html'], ['Services', '/services.html'],
      ['Store', '/store.html'], ['Portfolio', '/portfolio.html'],
      ['Process', '/process.html'], ['Contact', '/contact.html'],
    ];
    const menu = document.createElement('div');
    menu.id = 'gc-menu';
    menu.innerHTML = `
      <div class="gc-menu-veil"></div>
      <div class="gc-menu-panel">
        <ul>
          ${links.map(([label, href]) => `<li><a href="${href}"${page === label.toLowerCase() ? ' aria-current="page"' : ''}>
            ${label}
            <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></svg>
          </a></li>`).join('')}
        </ul>
        <a class="gc-menu-cta" href="/contact.html">Start a project</a>
      </div>`;
    document.body.appendChild(menu);
    const setOpen = open => {
      menu.dataset.open = open;
      menu.hidden = false;
      btn.setAttribute('aria-expanded', open);
      btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      document.body.dataset.menuOpen = open;
    };
    btn.addEventListener('click', () => setOpen(menu.dataset.open !== 'true'));
    menu.querySelector('.gc-menu-veil').addEventListener('click', () => setOpen(false));
    addEventListener('keydown', e => { if (e.key === 'Escape') setOpen(false); });
    // close after choosing a link (navigation takes care of it, but be safe)
    menu.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });
    // lock scroll only while open (CSS body[data-menu-open=true])
  }

  // ---------- 0b. reveal animations ----------
  function reveals() {
    if (reducedMotion || !('IntersectionObserver' in window)) return;
    // match the real DOM: headings/paras sit at varying depths, so select by
    // element type within main, skipping purely structural wrappers.
    const targets = $$([
      'main h2', 'main h3',
      'main section > div p:not(:empty)',
      'main section article',
      'main section li',
      'form', 'aside',
    ].join(',')).filter(el => {
      // keep only meaningful blocks, skip tiny inline bits inside buttons/labels
      if (el.closest('button, a, label, nav, header')) return false;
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
      t.style.setProperty('--d', `${Math.min(0.4, (i % 6) * 0.07)}s`); // subtle stagger
      io.observe(t);
    });
  }


  // ---------- 1. page-view tracking ----------
  const track = () => {
    try {
      let vid = localStorage.getItem('gc_vid');
      if (!vid) { vid = crypto.randomUUID(); localStorage.setItem('gc_vid', vid); }
      let sid = sessionStorage.getItem('gc_sid');
      if (!sid) { sid = crypto.randomUUID(); sessionStorage.setItem('gc_sid', sid); }
      fetch('/api/stats', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          page: location.pathname.replace(/\.html$/, '') || '/',
          referrer: document.referrer || null,
          visitorId: vid,
          sessionId: sid,
        }),
      }).catch(() => {});
    } catch (e) { /* never break the page */ }
  };

  // ---------- 2. config ----------
  const applyConfig = cfg => {
    const setMail = (sel, mail) => {
      const a = $(sel);
      if (a && mail) { a.href = 'mailto:' + mail; a.textContent = a.textContent.replace(/[\w.+-]+@[\w.-]+/, mail); }
    };
    setMail('a[href^="mailto:"]', cfg.contactEmail);
    setMail('a[href^="mailto:"]', cfg.contactEmail); // second link
    $$('a[href^="mailto:"]').forEach(a => {
      a.href = 'mailto:' + cfg.contactEmail;
      a.innerHTML = a.innerHTML.replace(/[\w.+-]+@[\w.-]+\.\w+/, cfg.contactEmail);
    });
    if (cfg.whatsapp) $$('a[href*="wa.link"]').forEach(a => a.href = cfg.whatsapp);
    if (cfg.storeOpen === false && document.body.dataset.page === 'store') {
      const shelf = $('#store-shelf');
      if (shelf) shelf.insertAdjacentHTML('beforebegin',
        '<p class="glass rounded-2xl p-5 text-sm text-mist/80">The store is temporarily closed for new orders. Please contact us directly.</p>');
    }
    // ---- page visibility ----
    // default when the API doesn't say: everything visible EXCEPT the
    // portfolio, which stays private until enabled in admin → Pages tab
    const pages = Object.assign(
      { index: true, agency: true, services: true, store: true, portfolio: false, process: true, contact: true },
      cfg.pagesVisible || {});
    const me = (location.pathname.match(/([a-z]+)\.html$/) || [])[1] || (location.pathname === '/' || location.pathname === '' ? 'index' : '');
    if (me && pages[me] === false) {
      // page turned off in admin — go home (keep admin out of this)
      if (me === 'portfolio') {
        // portfolio can hold unshared client work — wipe the DOM before leaving
        document.body.innerHTML = '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0a0e1a;color:#8b93a7;font:14px sans-serif">Redirecting…</div>';
      }
      location.replace('/');
      return;
    }
    // hide nav pills + footer links + mobile menu entries for invisible pages
    const hidden = Object.entries(pages).filter(([, v]) => v === false).map(([k]) => k);
    if (hidden.length) {
      $$('a[href]').forEach(a => {
        const t = (a.getAttribute('href') || '').match(/^\/([a-z]+)\.html$/);
        if (t && hidden.includes(t[1])) {
          const li = a.closest('li');
          if (li) li.classList.add('hidden');
          else a.classList.add('hidden');
        }
      });
      // mobile menu panel: hide matching entries (and any CTA pointing at a hidden page)
      $$('#gc-menu a').forEach(a => {
        const t = (a.getAttribute('href') || '').match(/^\/([a-z]+)\.html$/);
        if (t && hidden.includes(t[1])) a.closest('li').classList.add('hidden');
      });
    }
    // store currency preference (persisted)
    if (cfg.usdRate) window.__usdRate = cfg.usdRate;
    window.__GC_CFG = cfg; // packageMinQty etc.
  };
  const loadConfig = () => API('/api/config').then(r => r.ok ? r.json() : null)
    .then(c => c && applyConfig(c)).catch(() => {});

  // ---------- 3. store page ----------
  const CATEGORIES = { graphic: 'Graphic Design', logo: 'Logo Design', web: 'Web Management' };

  function unitPrice(p, qty, packageMode) {
    const pr = p.pricing || {};
    if (pr.kind === 'unit' && pr.bulkRate && pr.bulkMin && qty >= pr.bulkMin) return pr.bulkRate;
    return packageMode && pr.packageRate != null ? pr.packageRate : pr.standard;
  }

  function lineTotal(p, qty, packageMode) {
    const pr = p.pricing || {};
    if (pr.kind === 'tiered') {
      const tiers = pr.tiers || [];
      const t = [...tiers].reverse().find(t => qty <= t.items) || tiers[0];
      return t ? (packageMode && t.packageRate != null ? t.packageRate : t.standard) : 0;
    }
    return unitPrice(p, qty, packageMode) * qty;
  }

  function renderStore(products) {
    const shelf = $('#store-shelf');
    if (!shelf) return;
    // group header per category is kept by rendering in sort order
    shelf.innerHTML = products.map(p => cardHTML(p)).join('');
    $$('article[data-product]', shelf).forEach(bindCard);
    window.__GC_PRODUCTS = products;
    window.dispatchEvent(new CustomEvent('gc:products'));
  }

  function cardHTML(p) {
    const pr = p.pricing || {};
    const e = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const priceMain = pr.kind === 'tiered'
      ? `${fmt(pr.tiers[0].standard)}+`
      : fmt(pr.standard);
    const per = pr.kind === 'unit'
      ? `Rs. ${fmt(pr.standard)} per ${e(pr.unit)}` + (pr.bulkRate ? ` · bulk ${fmt(pr.bulkRate)} from ${pr.bulkMin}` : '')
      : '';
    const save = pr.packageRate != null && pr.standard
      ? Math.round((1 - pr.packageRate / pr.standard) * 100) : 0;
    const qty = pr.defaultQty || 1;
    const maxQty = pr.maxQty || (pr.kind === 'tiered' ? (pr.tiers ? pr.tiers[pr.tiers.length - 1].items : 10)
                      : pr.max || 1);
    return `<article class="glass group relative flex flex-col overflow-hidden rounded-2xl p-5 transition-all duration-500 hover:-translate-y-1.5 hover:border-peri/35 hover:shadow-[0_20px_50px_rgba(38,92,187,0.25)] sm:p-6" data-product="${e(p.id)}">
  <div class="relative flex items-start justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 transition-transform duration-500 group-hover:scale-110 group-hover:-rotate-6"></span>
      <div class="min-w-0">
        <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${CATEGORIES[p.category] || 'Service'}</p>
        <h3 class="font-display mt-0.5 text-base font-semibold leading-tight text-white sm:text-lg">${e(p.name)}</h3>
      </div>
    </div>
    ${save > 0 ? `<span class="inline-flex shrink-0 items-center gap-1 rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">Save ${save}% bundled</span>` : ''}
  </div>
  <p class="relative mt-3 text-sm leading-relaxed text-mist/70">${e(p.tagline || '')}</p>
  <div class="relative mt-4">
    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="font-display text-2xl font-bold text-white"><span class="inline-block tabular-nums">${priceMain}</span></span>
    </div>
    ${per ? `<p class="mt-1 text-[11px] tabular-nums text-white/45">${per}</p>` : ''}
    ${pr.packageRate != null ? `<p class="mt-2 text-[11px] font-medium text-peri/80">${fmt(pr.packageRate)} each when bundled</p>` : ''}
  </div>
  <div class="relative mt-auto pt-5">
    <div class="mb-3 flex items-center justify-between gap-3">
      <div role="group" aria-label="${e(p.name)} quantity" class="inline-flex items-center gap-0.5 rounded-xl border border-white/10 bg-white/[0.04] p-0.5">
        <button type="button" class="gc-dec flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white" aria-label="Decrease ${e(p.name)} quantity">−</button>
        <span aria-live="polite" class="gc-qty min-w-9 text-center text-sm font-semibold tabular-nums text-white">${qty}</span>
        <button type="button" class="gc-inc flex h-11 w-11 items-center justify-center rounded-lg text-white/70 transition-colors duration-200 hover:bg-white/8 hover:text-white" aria-label="Increase ${e(p.name)} quantity">+</button>
      </div>
      <p class="gc-line text-right text-xs tabular-nums text-white/50">${fmt(lineTotal(p, qty, false))}</p>
    </div>
    <button type="button" class="glow-border gc-add flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-royal to-twilight text-sm font-semibold text-white shadow-[0_0_20px_rgba(38,92,187,0.3)] transition-all duration-300 hover:shadow-[0_0_34px_rgba(74,47,150,0.5)] active:scale-[0.98]" aria-label="Add ${e(p.name)} to your package">Add to package</button>
  </div>
  <input type="hidden" class="gc-max" value="${maxQty}">
</article>`;
  }

  const cart = new Map(); // productId -> {product, qty}
  const esc2 = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function bindCard(article) {
    const id = article.dataset.product;
    const getQty = () => parseInt(article.querySelector('.gc-qty').textContent, 10) || 1;
    const setQty = q => {
      const max = parseInt(article.querySelector('.gc-max').value, 10) || 99;
      q = Math.max(1, Math.min(max, q));
      article.querySelector('.gc-qty').textContent = q;
      const p = productById(id);
      article.querySelector('.gc-line').textContent = fmt(lineTotal(p, q, packageMode()));
    };
    article.querySelector('.gc-dec').addEventListener('click', () => setQty(getQty() - 1));
    article.querySelector('.gc-inc').addEventListener('click', () => setQty(getQty() + 1));
    article.querySelector('.gc-add').addEventListener('click', () => {
      addToCart(id, getQty());
    });
  }

  const productById = id => (window.__GC_PRODUCTS || []).find(p => p.id === id) || { pricing: {} };
  const packageMode = () => cartQty() >= (window.__GC_CFG ? window.__GC_CFG.packageMinQty : 2);

  function cartQty() { let n = 0; cart.forEach(l => n += l.qty); return n; }

  // persist the cart across reloads (sessionStorage — cleared when the tab closes)
  const CART_KEY = 'gc_cart';
  function saveCart() {
    try { sessionStorage.setItem(CART_KEY, JSON.stringify([...cart.entries()].map(([id, l]) => { return { id: id, qty: l.qty }; }))); } catch (e) { /* private mode */ }
  }
  function restoreCart() {
    try {
      (JSON.parse(sessionStorage.getItem(CART_KEY) || '[]') || []).forEach(({ id, qty }) => {
        if (id && qty > 0) cart.set(id, { product: productById(id), qty: Math.min(999, qty) });
      });
    } catch (e) { /* corrupt — ignore */ }
  }

  function addToCart(id, qty) {
    const line = cart.get(id) || { product: productById(id), qty: 0 };
    const max = parseInt(((document.querySelector(`article[data-product="${id}"] .gc-max`) || {}).value) || 99, 10);
    line.qty = Math.min(max, line.qty + qty);
    cart.set(id, line);
    saveCart();
    renderCart();
    cartToast(line.product, qty);
  }

  // floating confirmation so the add is never silent (esp. mobile, where the
  // aside is hidden below lg breakpoint)
  let toastTimer = null;
  function cartToast(product, qty) {
    let t = document.getElementById('gc-cart-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'gc-cart-toast';
      t.className = 'fixed bottom-4 left-1/2 z-[70] -translate-x-1/2 rounded-full border border-white/10 bg-jet/90 px-5 py-3 text-sm font-medium text-white shadow-[0_10px_40px_rgba(0,0,0,0.5)] backdrop-blur-xl transition-all duration-300 opacity-0 translate-y-3 pointer-events-none';
      t.setAttribute('role', 'status');
      document.body.appendChild(t);
    }
    t.textContent = `Added ${qty} × ${product && product.name ? product.name : 'item'} to your package`;
    requestAnimationFrame(() => { t.classList.remove('opacity-0', 'translate-y-3'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('opacity-0', 'translate-y-3'), 2200);
    // bump the mobile cart badge/drawer hint
    const mBtn = document.getElementById('gc-cart-fab');
    if (mBtn) { mBtn.classList.remove('gc-fab-bump'); void mBtn.offsetWidth; mBtn.classList.add('gc-fab-bump'); }
  }

  function cartTotals() {
    let total = 0, n = 0;
    cart.forEach(l => { n += l.qty; total += lineTotal(l.product, l.qty, packageMode()); });
    return { total, n };
  }

  // ---- mobile cart: floating button + slide-up drawer ----
  // The package aside is `hidden lg:block`, so phones had NO cart at all and
  // add-to-cart appeared broken. This FAB + drawer fixes that.
  function updateCartFab(n, total) {
    if (n === 0) return hideCartFab();
    let b = document.getElementById('gc-cart-fab');
    if (!b) {
      b = document.createElement('button');
      b.id = 'gc-cart-fab';
      b.type = 'button';
      b.className = 'fixed bottom-5 left-1/2 z-[60] -translate-x-1/2 rounded-full bg-gradient-to-r from-royal to-twilight px-6 py-3.5 text-sm font-semibold text-white shadow-[0_10px_40px_rgba(38,92,187,0.5)] transition-all duration-300 lg:hidden';
      b.setAttribute('aria-label', 'Open your package');
      b.addEventListener('click', openCartDrawer);
      document.body.appendChild(b);
    }
    b.innerHTML = `Your package · ${n} ${n === 1 ? 'item' : 'items'} · ${fmt(total)}`;
    b.classList.remove('opacity-0', 'translate-y-4');
    b.style.pointerEvents = '';
  }
  function hideCartFab() {
    const b = document.getElementById('gc-cart-fab');
    if (b) { b.classList.add('opacity-0', 'translate-y-4'); b.style.pointerEvents = 'none'; }
  }
  function openCartDrawer() {
    let d = document.getElementById('gc-cart-drawer');
    if (!d) {
      d = document.createElement('div');
      d.id = 'gc-cart-drawer';
      d.className = 'fixed inset-0 z-[80] hidden';
      d.innerHTML = `
        <div class="gc-drawer-backdrop absolute inset-0 bg-black/60 backdrop-blur-sm"></div>
        <div class="gc-drawer-panel absolute inset-x-0 bottom-0 max-h-[80svh] overflow-y-auto rounded-t-3xl border-t border-white/10 bg-jet/95 p-6 pb-8 backdrop-blur-xl">
          <div class="mx-auto mb-4 h-1 w-12 rounded-full bg-white/20"></div>
          <h2 class="font-display text-lg font-bold text-white">Your package</h2>
          <p id="gc-drawer-sub" class="mt-1 text-xs text-white/45"></p>
          <ul id="gc-drawer-list" class="mt-4 space-y-3"></ul>
          <div class="mt-5 flex items-center justify-between border-t border-white/10 pt-4">
            <span class="text-sm text-white/60">Package total</span>
            <span class="gc-drawer-total font-display text-xl font-bold text-bio-bright tabular-nums"></span>
          </div>
          <button type="button" class="gc-drawer-send glow-border mt-5 h-12 w-full rounded-xl bg-gradient-to-r from-royal to-twilight text-sm font-semibold text-white shadow-[0_0_24px_rgba(38,92,187,0.35)]">Enquire about this package</button>
          <p class="mt-3 text-center text-[11px] text-white/35">No payment now — we reply with a quote within 24h.</p>
        </div>`;
      d.querySelector('.gc-drawer-backdrop').addEventListener('click', closeCartDrawer);
      d.querySelector('.gc-drawer-send').addEventListener('click', () => { closeCartDrawer(); submitOrder(); });
      document.body.appendChild(d);
    }
    // fill contents
    const { total, n } = cartTotals();
    d.querySelector('#gc-drawer-sub').textContent = n === 0 ? 'Nothing added yet.' :
      `${n} ${n === 1 ? 'item' : 'items'} — bundle discounts apply from ${window.__GC_CFG ? window.__GC_CFG.packageMinQty : 2} items`;
    d.querySelector('#gc-drawer-list').innerHTML = [...cart.values()].map(l => `
      <li class="rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
        <div class="flex items-baseline justify-between gap-3">
          <p class="text-sm font-medium text-white/85">${esc2(l.product.name)}</p>
          <p class="text-xs tabular-nums text-white/50">${l.qty} × ${fmt(unitPrice(l.product, l.qty, packageMode()))}</p>
        </div>
        <p class="mt-1 text-xs tabular-nums text-white/45">Line total ${fmt(lineTotal(l.product, l.qty, packageMode()))}</p>
      </li>`).join('') || '<li class="text-sm text-white/45">Nothing added yet.</li>';
    d.querySelector('.gc-drawer-total').textContent = fmt(total);
    d.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }
  function closeCartDrawer() {
    const d = document.getElementById('gc-cart-drawer');
    if (d) d.classList.add('hidden');
    document.body.style.overflow = '';
  }

  function renderCart() {
    const aside = $('aside[aria-label="Your package"]');
    const { total, n } = cartTotals();
    // mobile floating cart button (the aside is hidden below lg)
    updateCartFab(n, total);
    if (!aside) return;
    const badge = aside.querySelector('span.rounded-full');
    if (badge) badge.textContent = n;
    const list = aside.querySelector('.overflow-y-auto');
    if (list && cart.size === 0) {
      // keep the original empty state markup untouched
    } else if (list) {
      list.innerHTML = [...cart.values()].map(l => `
        <div class="rounded-xl border border-white/10 bg-white/[0.03] p-3.5">
          <div class="flex items-baseline justify-between gap-3">
            <p class="text-sm font-medium text-white/85">${esc2(l.product.name)}</p>
            <p class="text-xs tabular-nums text-white/50">${l.qty} × ${fmt(unitPrice(l.product, l.qty, packageMode()))}</p>
          </div>
          <p class="mt-1 text-xs tabular-nums text-white/45">Line total ${fmt(lineTotal(l.product, l.qty, packageMode()))}</p>
        </div>`).join('');
    }
    const totalEl = aside.querySelector('.text-bio-bright');
    if (totalEl) totalEl.innerHTML = `<span class="inline-block tabular-nums">${fmt(total)}</span>`;
    const btn = [...aside.querySelectorAll('button')].find(b => /Enquire about this package/.test(b.textContent));
    if (btn) {
      btn.disabled = n === 0;
      btn.classList.toggle('disabled:opacity-40', n === 0);
      btn.classList.toggle('disabled:shadow-none', n === 0);
    }
  }

  function submitOrder() {
    const items = [...cart.values()].map(l => ({
      productId: l.product.id, name: l.product.name, qty: l.qty,
      unitPrice: unitPrice(l.product, l.qty, packageMode()),
      total: lineTotal(l.product, l.qty, packageMode()),
    }));
    if (!items.length) return;
    // reuse the contact form if present, else prompt for contact details
    const name = prompt('Your name:');
    const email = prompt('Your email:');
    if (!name || !email) return;
    fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'package', name, email, items, currency: 'LKR' }),
    }).then(r => r.json()).then(j => {
      if (j.ok) { alert('Thank you! Your package request was received. We will reply by email.'); cart.clear(); saveCart(); hideCartFab(); closeCartDrawer(); renderCart(); }
      else alert('Sorry, the order could not be saved. Please email us directly.');
    }).catch(() => alert('Network error — please email us directly.'));
  }

  function bindEnquire() {
    const aside = $('aside[aria-label="Your package"]');
    if (!aside) return;
    const btn = [...aside.querySelectorAll('button')].find(b => /Enquire about this package/.test(b.textContent));
    if (btn) btn.addEventListener('click', submitOrder);
  }

  // ---------- 4. contact form (contact.html) ----------
  function bindContactForm() {
    const form = $('form');
    if (!form || !document.getElementById('idea')) return;
    // the original form was intercepted by React; make it work statically:
    form.addEventListener('submit', e => {
      e.preventDefault();
      const name = ($('#name') || {}).value || 'Anonymous';
      const email = ($('#email') || {}).value || '';
      const message = ($('#idea') || {}).value || '';
      const items = [];
      fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'contact', name, email, message, items, currency: 'LKR' }),
      }).then(r => r.json()).then(j => {
        alert(j.ok ? 'Message sent! We will reply to ' + email : 'Could not send. Please email us directly.');
        if (j.ok) form.reset();
      }).catch(() => alert('Network error — please email us directly.'));
    });
  }

  // ---------- 4b. portfolio page ----------
  function initPortfolio() {
    const grid = $('#project-grid');
    if (!grid) return;

    // ----- filter buttons -----
    const setPressed = btn => {
      $$('.fbtn').forEach(b => {
        const on = b === btn;
        b.setAttribute('aria-pressed', on);
        b.classList.toggle('border-peri/40', on);
        b.classList.toggle('bg-white/10', on);
        b.classList.toggle('text-white', on);
        b.classList.toggle('border-white/10', !on);
        b.classList.toggle('text-white/60', !on);
      });
    };
    const applyFilter = f => {
      $$('#project-grid article').forEach(a => {
        a.style.display = (f === 'all' || a.dataset.category === f) ? '' : 'none';
      });
    };
    $$('.fbtn').forEach(b => b.addEventListener('click', () => {
      setPressed(b);
      applyFilter(b.dataset.f);
    }));

    // ----- hydrate from the API (fresher than the static fallback) -----
    API('/api/portfolio').then(r => r.ok ? r.json() : null).then(d => {
      if (!d) return;
      const projects = (d.projects || []).filter(p => p.active !== false);
      const logos = (d.logos || []).filter(l => l.active !== false);
      const testimonials = (d.testimonials || []).filter(t => t.active !== false);
      const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      if (projects.length) {
        grid.innerHTML = projects.map((p, i) => `
          <article class="glass group relative overflow-hidden rounded-2xl p-0 transition-all duration-500 hover:-translate-y-2 hover:border-peri/35 hover:shadow-[0_24px_60px_rgba(38,92,187,0.28)]" data-pid="${esc(p.id)}" data-category="${esc(p.category)}">
            <div class="relative aspect-[16/10] overflow-hidden">
              <img alt="${esc(p.title)}" loading="lazy" decoding="async" src="${esc(p.image_url || 'images/cover-art.webp')}" class="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105">
              <div aria-hidden="true" class="absolute inset-0 bg-gradient-to-t from-abyss/90 via-abyss/30 to-transparent"></div>
              <span class="font-display absolute right-4 top-3 text-sm font-bold tracking-widest text-white/25">${String(i + 1).padStart(2, '0')}</span>
            </div>
            <div class="relative p-6 sm:p-7">
              <p class="text-[10px] font-semibold uppercase tracking-[0.2em] text-peri">${esc(p.client || 'Client')} · ${esc(p.category)}</p>
              <h3 class="mt-2 font-display text-xl font-semibold text-white sm:text-2xl">${esc(p.title)}</h3>
              <p class="mt-2.5 text-sm leading-relaxed text-mist/80">${esc(p.summary)}</p>
              <div class="mt-4 flex flex-wrap gap-1.5">${(p.tags || []).map(t => `<span class="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[10px] font-medium text-white/60">${esc(t)}</span>`).join('')}</div>
              ${p.link ? `<div class="mt-5"><a href="${esc(p.link)}" target="_blank" rel="noopener" class="inline-flex items-center gap-1.5 text-sm font-medium text-bio-bright hover:text-white transition-colors">View case <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10v10"></path><path d="M7 17 17 7"></path></svg></a></div>` : ''}
            </div>
          </article>`).join('');
      }
      const wall = $('#logo-wall');
      if (wall && logos.length) {
        wall.innerHTML = logos.map(l => `
          <li>${l.link ? `<a href="${esc(l.link)}" target="_blank" rel="noopener" class="glass flex h-20 w-full items-center justify-center rounded-2xl px-6">` : `<div class="glass flex h-20 w-full items-center justify-center rounded-2xl px-6">`}
            ${l.image_url ? `<img alt="${esc(l.name)}" loading="lazy" src="${esc(l.image_url)}" class="h-10 w-auto max-w-[140px] object-contain opacity-60 transition-all duration-500 hover:opacity-100">` : `<span class="font-display text-lg font-semibold uppercase tracking-[0.18em] text-white/45 transition-colors duration-500 hover:text-white/90">${esc(l.name)}</span>`}
          ${l.link ? '</a>' : '</div>'}</li>`).join('');
      }
      const tgrid = $('#testimonial-grid');
      if (tgrid && testimonials.length) {
        tgrid.innerHTML = testimonials.map(t => `
          <figure class="glass relative rounded-2xl p-7 sm:p-8">
            <div aria-hidden="true" class="font-display absolute -top-3 left-6 text-6xl leading-none text-peri/25">“</div>
            <div class="ml-6 flex items-center gap-1 text-sm tracking-[0.2em] text-bio-bright" aria-label="${t.rating || 5} out of 5 stars">${'★'.repeat(Math.max(1, Math.min(5, t.rating || 5)))}${'☆'.repeat(5 - Math.max(1, Math.min(5, t.rating || 5)))}</div>
            <blockquote class="mt-4 text-base leading-relaxed text-mist/90">${esc(t.quote)}</blockquote>
            <figcaption class="mt-6 flex items-center gap-3">
              <span class="glow-border inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 font-display text-sm font-bold text-white">${esc((t.author || '?').slice(0, 1))}</span>
              <div><p class="font-semibold text-white">${esc(t.author)}</p><p class="text-xs text-white/45">${esc(t.role)}</p></div>
            </figcaption>
          </figure>`).join('');
      }
      // re-run reveal animations for freshly injected nodes
      if (!reducedMotion) $$('#project-grid article, #logo-wall li, #testimonial-grid figure').forEach(el => {
        el.classList.add('gc-reveal'); el.classList.add('gc-in');
      });
    }).catch(() => {});
  }

  // ---------- 0b. back to top ----------
  // The original export rendered these as <a href="/"> links, which navigated
  // to the home page instead of scrolling. Bind them to scroll smoothly.
  $$('[aria-label="Scroll back to top"]').forEach(a => {
    a.addEventListener('click', e => {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  // ---------- 0c. glassmorphism bars on scroll ----------
  // The fixed header on every page gains a frosted-glass backdrop once the
  // page scrolls past the hero; sticky toolbars (portfolio filters, admin
  // tab bars) get the same treatment.
  function glassScroll() {
    const apply = el => el.classList.toggle('is-scrolled', window.scrollY > 24);
    $$('header.fixed').forEach(apply);
    $$('[data-glass-scroll]').forEach(apply);
  }
  const glassRAF = () => requestAnimationFrame(glassScroll);

  // ---------- boot ----------
  document.addEventListener('DOMContentLoaded', () => {
    buildMenu();
    reveals();
    track();
    initPortfolio();
    bindCurrencySwitch();
    glassScroll();
    addEventListener('scroll', glassRAF, { passive: true });
    loadConfig().then(() => {
      API('/api/products').then(r => r.ok ? r.json() : null).then(products => {
        if (Array.isArray(products) && products.length) {
          renderStore(products);
          restoreCart(); // re-attach saved lines now that product data exists
          renderCart();
          bindEnquire();
          // honour a saved USD preference with the fresh config rate
          if (getCurrency() === 'USD') refreshPrices();
        } else {
          // API down or not seeded: render a clear message so the store never
          // looks mysteriously empty (and add-to-cart 'silently does nothing')
          const shelf = $('#store-shelf');
          if (shelf && !shelf.querySelector('article')) {
            shelf.innerHTML = '<p class="glass rounded-2xl p-5 text-sm text-mist/80">Our service catalogue is being updated. Please email <a class="text-peri underline" href="mailto:godzillagraphic7323@gmail.com">godzillagraphic7323@gmail.com</a> or WhatsApp us for a quote.</p>';
          }
        }
      }).catch(() => {});
    });
    bindContactForm();
  });
})();
