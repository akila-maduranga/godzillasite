/* Godzilla Cinegraph — admin panel logic.
   Password gate -> POST /api/admin-login -> signed token in sessionStorage.
   All admin API calls carry `Authorization: Bearer <token>`. */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const fmt = n => 'Rs. ' + Number(n || 0).toLocaleString('en-US');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TOKEN_KEY = 'gc_admin_token';

  const authHeaders = () => {
    const t = sessionStorage.getItem(TOKEN_KEY);
    return t ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t } : { 'Content-Type': 'application/json' };
  };

  const loggedOut = () => {
    sessionStorage.removeItem(TOKEN_KEY);
    $('#gate').classList.remove('hidden');
    $('#gate').style.display = '';
    $('#panel').classList.add('hidden');
  };
  const loggedIn = () => {
    $('#gate').classList.add('hidden');
    $('#panel').classList.remove('hidden');
    loadStats(); loadPrices(); loadPortfolio(); loadConfig(); loadOrders(); loadServices();
  };

  // ---------- login ----------
  // Parse an API response safely: HTML error pages / empty bodies must not
  // throw a confusing "string did not match the expected pattern".
  async function readJson(r) {
    const ct = (r.headers && r.headers.get('content-type')) || '';
    const text = await r.text();
    if (ct.includes('json')) {
      try { return JSON.parse(text); } catch { return { error: 'Bad JSON from server' }; }
    }
    if (!text) return { error: `Server returned ${r.status} with no body` };
    return { error: `Server returned ${r.status}: ${text.slice(0, 120)}` };
  }

  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('#gate-msg');
    msg.classList.add('hidden');
    // opening admin.html from the local disk has no API to talk to
    if (location.protocol === 'file:') {
      msg.textContent = 'Open the admin panel over http(s) from the deployed site — the API is unreachable from a local file.';
      msg.classList.remove('hidden');
      return;
    }
    try {
      const r = await fetch('/api/admin-login', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: $('#admin-pass').value }),
      });
      const j = await readJson(r);
      if (r.ok && j.token) {
        sessionStorage.setItem(TOKEN_KEY, j.token);
        $('#admin-pass').value = '';
        loggedIn();
      } else if (r.status === 429) {
        msg.textContent = j.error || 'Too many attempts — try again in an hour.';
        msg.classList.remove('hidden');
      } else {
        msg.textContent = j.error || 'Wrong password';
        msg.classList.remove('hidden');
      }
    } catch (err) {
      const offline = !navigator.onLine;
      msg.textContent = offline
        ? 'You appear to be offline — check your connection and try again.'
        : 'Cannot reach the server. This can happen right after a deployment while it wakes up — wait a few seconds and try again.';
      msg.classList.remove('hidden');
    }
  });

  $('#logout').addEventListener('click', loggedOut);

  // ---------- glassmorphism bars on scroll ----------
  function glassScroll() {
    const apply = el => el.classList.toggle('is-scrolled', window.scrollY > 24);
    $$('header.fixed').forEach(apply);
    $$('[data-glass-scroll]').forEach(apply);
  }
  const glassRAF = () => requestAnimationFrame(glassScroll);
  addEventListener('scroll', glassRAF, { passive: true });

  // boot: auto-enter if a live token exists
  (async () => {
    if (sessionStorage.getItem(TOKEN_KEY)) {
      try {
        const r = await fetch('/api/stats', { headers: authHeaders() });
        if (r.ok) { loggedIn(); return; }
      } catch {}
      loggedOut();
    }
  })();

  // ---------- tabs ----------
  $$('.tab-btn').forEach(btn => btn.addEventListener('click', () => {
    $$('.tab-btn').forEach(b => b.classList.remove('bg-white/10', 'text-white'));
    btn.classList.add('bg-white/10', 'text-white');
    $$('.tab').forEach(t => t.classList.add('hidden'));
    $('#tab-' + btn.dataset.tab).classList.remove('hidden');
  }));
  $$('.tab-btn')[0].classList.add('bg-white/10', 'text-white');

  // ---------- dashboard (detailed statistics) ----------
  const pct = (a, b) => (b > 0 ? Math.round(100 * a / b) + '%' : '–');
  const daysAgo = n => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const dayLabel = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  async function loadStats() {
    try {
      const r = await fetch('/api/stats', { headers: authHeaders() });
      if (r.status === 401) return loggedOut();
      const s = await r.json();
      $('#st-views').textContent = s.totalViews.toLocaleString();
      $('#st-views-today').textContent = `${s.viewsToday} today`;
      $('#st-visitors').textContent = s.uniqueVisitors.toLocaleString();
      $('#st-conv').textContent = s.uniqueVisitors ? `≈ ${pct(s.ordersCount, s.uniqueVisitors)} of visitors ordered` : '–';
      $('#st-orders').textContent = s.ordersCount;
      $('#st-new').textContent = s.newOrders ? `(${s.newOrders} new)` : '';
      $('#st-orders-rate').textContent = s.ordersCount ? `${s.newOrders} new · ${s.wonOrders} won` : '–';
      $('#st-revenue').textContent = fmt(s.revenue);
      $('#st-avg-order').textContent = s.ordersCount ? `avg ${fmt(s.revenue / s.ordersCount)} / order` : '–';
      $('#st-today').textContent = s.viewsToday.toLocaleString();
      $('#st-won').textContent = s.wonOrders;
      $('#st-catalog').textContent = `${s.productsActive}/${s.productsTotal} products listed · ${s.servicesActive}/${s.servicesTotal} services`;
      $('#st-last-order').textContent = s.lastOrder
        ? `${s.lastOrder.customer_name} · ${fmt(s.lastOrder.total)} · ${new Date(s.lastOrder.created_at).toLocaleDateString()}`
        : 'No orders yet';
      $('#st-livedate').textContent = 'Updated ' + new Date().toLocaleTimeString();

      // views & visitors per day (bars) — show both series
      const daily = (s.daily || []).slice(0, 14).reverse();
      const maxV = Math.max(1, ...daily.map(d => d.views));
      $('#st-daily').innerHTML = daily.map(d => `
        <div class="flex items-center gap-3">
          <span class="w-24 shrink-0 text-white/45">${dayLabel(d.day)}</span>
          <span class="h-2 flex-1 overflow-hidden rounded-full bg-white/8">
            <span class="block h-full rounded-full bg-gradient-to-r from-royal to-peri" style="width:${Math.min(100, Math.round(100 * d.views / maxV))}%"></span>
          </span>
          <span class="w-28 text-right tabular-nums text-white/60">${d.views} views · ${d.visitors} visitors</span>
        </div>`).join('') || 'No traffic yet.';

      // orders per day — reuse the orders list already shipped by /api/stats
      const byDay = new Map();
      for (const o of (s.orders || [])) {
        const k = new Date(o.created_at).toISOString().slice(0, 10);
        const e = byDay.get(k) || { orders: 0, revenue: 0 };
        if (o.status !== 'archived') { e.orders++; e.revenue += Number(o.total) || 0; }
        byDay.set(k, e);
      }
      const orderRows = [];
      for (let n = 13; n >= 0; n--) {
        const k = daysAgo(n);
        const e = byDay.get(k) || { orders: 0, revenue: 0 };
        orderRows.push({ day: k, ...e });
      }
      const maxO = Math.max(1, ...orderRows.map(r => r.orders));
      $('#st-orders-daily').innerHTML = orderRows.map(d => `
        <div class="flex items-center gap-3">
          <span class="w-24 shrink-0 text-white/45">${dayLabel(d.day)}</span>
          <span class="h-2 flex-1 overflow-hidden rounded-full bg-white/8">
            <span class="block h-full rounded-full bg-gradient-to-r from-bio to-peri" style="width:${Math.min(100, Math.round(100 * d.orders / maxO))}%"></span>
          </span>
          <span class="w-28 text-right tabular-nums text-white/60">${d.orders} orders · ${fmt(d.revenue)}</span>
        </div>`).join('');

      $('#st-pages').innerHTML = (s.topPages || []).slice(0, 8).map(p => `
        <div class="flex items-center justify-between gap-3">
          <span class="text-white/80">${esc(p.page)}</span>
          <span class="tabular-nums text-white/45">${p.views} views · ${p.visitors} visitors</span>
        </div>`).join('') || 'No traffic yet.';

      $('#st-top-products').innerHTML = (s.topProducts || []).slice(0, 8).map(t => `
        <div class="flex items-center justify-between gap-3">
          <span class="text-white/80">${esc(t.product)}</span>
          <span class="tabular-nums text-white/45">${t.times_ordered}× · ${fmt(t.revenue)}</span>
        </div>`).join('') || 'No orders yet.';

      $('#st-referrers').innerHTML = (s.topReferrers || []).slice(0, 8).map(t => `
        <div class="flex items-center justify-between gap-3">
          <span class="truncate text-white/80">${esc(t.referrer || 'direct')}</span>
          <span class="tabular-nums text-white/45">${t.visitors} visitors</span>
        </div>`).join('') || 'No referrer data yet.';

      const statuses = ['new', 'contacted', 'won', 'archived'];
      $('#st-statuses').innerHTML = statuses.map(st => `
        <div class="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p class="text-[11px] font-semibold uppercase tracking-[0.15em] text-white/45">${st}</p>
          <p class="font-display mt-1 text-xl font-bold text-white tabular-nums">${(s.statusCounts || {})[st] || 0}</p>
        </div>`).join('');
    } catch (e) { $('#st-views').textContent = 'unavailable'; }
  }

  // ---------- store prices ----------
  let PRODUCTS = [];

  function priceRows(p) {
    const pr = p.pricing || {};
    const rows = [];
    rows.push({ key: 'standard', label: 'Standard price', value: pr.standard });
    if (pr.packageRate != null) rows.push({ key: 'packageRate', label: 'Package (bundled) rate', value: pr.packageRate });
    if (pr.kind === 'unit') {
      if (pr.bulkRate != null) rows.push({ key: 'bulkRate', label: `Bulk rate (from ${pr.bulkMin || 5})`, value: pr.bulkRate });
      rows.push({ key: 'defaultQty', label: 'Default quantity', value: pr.defaultQty });
      rows.push({ key: 'max', label: 'Max quantity', value: pr.max });
    }
    if (pr.kind === 'tiered' && pr.tiers) {
      pr.tiers.forEach((t, i) => {
        rows.push({ key: `tier-${i}-standard`, label: `Tier "${t.label}" standard`, value: t.standard });
        if (t.packageRate != null) rows.push({ key: `tier-${i}-packageRate`, label: `Tier "${t.label}" package rate`, value: t.packageRate });
      });
    }
    return rows;
  }

  function productCard(p) {
    return `<div class="glass rounded-2xl p-5" data-pid="${esc(p.id)}">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${esc(p.category)}</p>
          <p class="font-display text-base font-semibold text-white sm:text-lg">${esc(p.name)}</p>
        </div>
        <div class="flex items-center gap-3">
          <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" class="p-active h-4 w-4 accent-[#70a0e3]" ${p.active ? 'checked' : ''}> Listed</label>
          <button data-pdel="${esc(p.id)}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-red-300/80 hover:border-red-400/40 hover:text-red-300">Delete</button>
        </div>
      </div>
      <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        ${priceRows(p).map(r => `
        <div>
          <label class="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/45">${r.label}</label>
          <input type="number" min="0" data-key="${r.key}" value="${r.value ?? ''}" class="h-11 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3.5 text-sm tabular-nums text-white focus:border-peri/50 focus:outline-none">
        </div>`).join('')}
      </div>
    </div>`;
  }

  async function loadPrices(filter = 'all') {
    try {
      // the admin token makes the API return unlisted products too
      const r = await fetch('/api/products', { headers: authHeaders() });
      if (r.status === 401) return loggedOut();
      const products = await r.json();
      if (!Array.isArray(products)) throw new Error('bad response');
      PRODUCTS = products;
      renderPrices(filter);
    } catch (e) {
      $('#price-list').textContent = 'Could not load products: ' + e.message;
    }
  }

  function renderPrices(filter = 'all') {
    const list = $('#price-list');
    const shown = filter === 'all' ? PRODUCTS : PRODUCTS.filter(p => p.category === filter);
    list.innerHTML = shown.map(productCard).join('') || '<p class="text-sm text-white/45">No products in this category.</p>';
    $$('[data-pdel]').forEach(btn => btn.addEventListener('click', () => deleteProduct(btn.dataset.pdel)));
  }

  // delete a product (with confirm)
  async function deleteProduct(id) {
    const p = PRODUCTS.find(x => x.id === id);
    if (!confirm(`Delete "${p ? p.name : id}" from the store? This cannot be undone.`)) return;
    try {
      const r = await fetch('/api/products', {
        method: 'POST', headers: authHeaders(),
        body: JSON.stringify({ kind: 'delete', id }),
      });
      const j = await readJson(r);
      if (r.ok) { priceMsg(`Deleted "${p ? p.name : id}". The store updates within about a minute.`); loadPrices(); }
      else if (r.status === 401) loggedOut();
      else priceMsg(j.error || 'Delete failed');
    } catch (e) { priceMsg('Delete failed: ' + e.message); }
  }
  const priceMsgEl = () => $('#price-msg');
  function priceMsg(text) {
    const m = priceMsgEl();
    m.textContent = text;
    m.classList.remove('hidden');
    setTimeout(() => m.classList.add('hidden'), 5000);
  }

  // add-product form
  $('#price-add').addEventListener('click', () => $('#price-add-form').classList.toggle('hidden'));
  $('#np-cancel').addEventListener('click', () => $('#price-add-form').classList.add('hidden'));
  $('#np-create').addEventListener('click', async () => {
    const name = $('#np-name').value.trim();
    const standard = Number($('#np-standard').value);
    if (!name || !Number.isFinite(standard) || standard <= 0) return priceMsg('Name and a standard price are required.');
    const kind = $('#np-kind').value;
    const pricing = { kind, standard };
    if ($('#np-package').value) pricing.packageRate = Number($('#np-package').value);
    if (kind === 'unit') {
      if ($('#np-unit').value.trim()) pricing.unit = $('#np-unit').value.trim();
      pricing.max = Number($('#np-max').value) || 10;
      pricing.defaultQty = 1;
    }
    const body = {
      id: $('#np-id').value.trim() || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''),
      category: $('#np-category').value,
      name,
      tagline: $('#np-tagline').value.trim(),
      pricing,
    };
    try {
      const r = await fetch('/api/products', { method: 'POST', headers: authHeaders(), body: JSON.stringify(body) });
      const j = await readJson(r);
      if (r.ok) {
        priceMsg(`Added "${name}" — it appears in the store within about a minute.`);
        ['np-id', 'np-name', 'np-tagline', 'np-standard', 'np-package', 'np-unit'].forEach(id => $('#' + id).value = '');
        $('#price-add-form').classList.add('hidden');
        loadPrices();
      } else if (r.status === 401) loggedOut();
      else priceMsg(j.error || 'Create failed');
    } catch (e) { priceMsg('Create failed: ' + e.message); }
  });

  // bound once: renderPrices() re-runs after every save
  $$('.pfilter').forEach(b => b.addEventListener('click', () => {
    $$('.pfilter').forEach(x => x.classList.remove('border-peri/40', 'text-white'));
    b.classList.add('border-peri/40', 'text-white');
    renderPrices(b.dataset.cat);
  }));

  function collectEdits() {
    return $$('[data-pid]').map(el => {
      const p = PRODUCTS.find(x => x.id === el.dataset.pid);
      if (!p) return null;
      const pricing = JSON.parse(JSON.stringify(p.pricing || {}));
      let touched = false;
      $$('input[data-key]', el).forEach(inp => {
        if (inp.value === '') return;
        const v = Number(inp.value);
        const [a, b, key] = inp.dataset.key.split('-');
        if (key) { // tier-N-key
          const t = pricing.tiers && pricing.tiers[Number(b)];
          if (t && t[key] != null && v !== t[key]) { t[key] = v; touched = true; }
        } else if (pricing[inp.dataset.key] != null && v !== pricing[inp.dataset.key]) {
          pricing[inp.dataset.key] = v; touched = true;
        }
      });
      const active = $('.p-active', el).checked;
      const activeChanged = active !== p.active;
      if (touched || activeChanged) return { id: p.id, pricing, active };
      return null;
    }).filter(Boolean);
  }

  $('#price-save').addEventListener('click', async () => {
    const edits = collectEdits();
    const msg = $('#price-msg');
    if (!edits.length) { msg.textContent = 'No changes to save.'; msg.classList.remove('hidden'); return; }
    try {
      const r = await fetch('/api/products', {
        method: 'PUT', headers: authHeaders(),
        body: JSON.stringify({ products: edits }),
      });
      const j = await readJson(r);
      if (r.ok) { msg.textContent = `Saved ${j.updated} product(s). The store page shows the new prices within about a minute.`; loadPrices(); }
      else if (r.status === 401) loggedOut();
      else msg.textContent = j.error || 'Save failed';
    } catch (e) { msg.textContent = 'Save failed: ' + e.message; }
    msg.classList.remove('hidden');
  });

  $('#price-reload').addEventListener('click', () => loadPrices());

  // ---------- site config ----------
  let CURRENT_CFG = {};
  async function loadConfig() {
    try {
      const r = await fetch('/api/config');
      const c = await r.json();
      CURRENT_CFG = c;
      $('#cfg-email').value = c.contactEmail || '';
      $('#cfg-phone').value = c.contactPhone || '';
      $('#cfg-wa').value = c.whatsapp || '';
      $('#cfg-minqty').value = c.packageMinQty || 2;
      $('#cfg-symbol').value = c.currencySymbol || 'Rs.';
      $('#cfg-usd').value = c.usdRate || 305;
      $('#cfg-open').checked = c.storeOpen !== false;
      renderPages(c);
    } catch (e) {}
  }

  $('#cfg-save').addEventListener('click', async () => {
    const value = {
      ...CURRENT_CFG,
      contactEmail: $('#cfg-email').value.trim(),
      contactPhone: $('#cfg-phone').value.trim(),
      whatsapp: $('#cfg-wa').value.trim(),
      packageMinQty: Math.max(2, Number($('#cfg-minqty').value) || 2),
      currencySymbol: $('#cfg-symbol').value.trim() || 'Rs.',
      currency: 'LKR',
      usdRate: Math.max(1, Number($('#cfg-usd').value) || 305),
      storeOpen: $('#cfg-open').checked,
    };
    const msg = $('#cfg-msg');
    try {
      const r = await fetch('/api/config', {
        method: 'PUT', headers: authHeaders(),
        body: JSON.stringify({ value }),
      });
      const j = await r.json();
      if (r.ok) { msg.textContent = 'Config saved — the live site picks it up within about a minute.'; CURRENT_CFG = value; }
      else if (r.status === 401) { loggedOut(); return; }
      else msg.textContent = j.error || 'Save failed';
    } catch (e) { msg.textContent = 'Save failed: ' + e.message; }
    msg.classList.remove('hidden');
  });

  // ---------- portfolio ----------
  let PORTFOLIO = { projects: [], logos: [], testimonials: [] };

  async function loadPortfolio() {
    try {
      // with the admin token the API also returns unlisted items
      const r = await fetch('/api/portfolio', { headers: authHeaders() });
      if (r.status === 401) return loggedOut();
      if (!r.ok) throw new Error('bad status');
      PORTFOLIO = await r.json();
      renderPortfolio();
    } catch (e) {
      $('#pf-projects').textContent = 'Could not load portfolio: ' + e.message;
    }
  }

  function renderPortfolio() {
    // ----- projects (with expandable editor incl. description + tags) -----
    $('#pf-projects').innerHTML = PORTFOLIO.projects.map(p => `
      <div class="glass rounded-2xl p-5" data-pid="${esc(p.id)}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${esc(p.client || '')} · ${esc(p.category)}</p>
            <p class="font-display text-base font-semibold text-white sm:text-lg">${esc(p.title)}</p>
            <p class="mt-1 text-xs text-white/45">${esc(p.summary)}</p>
            ${p.description ? `<p class="mt-1 max-w-2xl text-xs text-white/35">${esc(p.description.slice(0, 140))}${p.description.length > 140 ? '…' : ''}</p>` : ''}
          </div>
          <div class="flex items-center gap-3">
            <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" class="pf-p-active h-4 w-4 accent-[#70a0e3]" ${p.active !== false ? 'checked' : ''}> Listed</label>
            <button data-edit="project:${esc(p.id)}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-white/70 hover:border-peri/40 hover:text-white">Edit</button>
            <button data-del="project:${esc(p.id)}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-red-300/80 hover:border-red-400/40 hover:text-red-300">Delete</button>
          </div>
        </div>
        <div class="pf-edit hidden mt-4 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4 sm:grid-cols-2">
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Title</label><input class="pe-title h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(p.title)}"></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Client</label><input class="pe-client h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(p.client || '')}"></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Category</label><select class="pe-category h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none">${['graphic', 'logo', 'web', 'social', 'content', 'branding', 'video', 'marketing', 'other'].map(c => `<option value="${c}" ${c === p.category ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Summary</label><input class="pe-summary h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(p.summary || '')}"></div>
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Description (case study)</label><textarea rows="3" class="pe-description w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-peri/50 focus:outline-none">${esc(p.description || '')}</textarea></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Tags (comma-separated)</label><input class="pe-tags h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc((p.tags || []).join(', '))}"></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Image URL</label><input class="pe-image h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(p.image_url || '')}"></div>
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">External link</label><input class="pe-link h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(p.link || '')}"></div>
          <div class="sm:col-span-2"><button data-save="project:${esc(p.id)}" class="rounded-full bg-gradient-to-r from-royal to-twilight px-5 py-2 text-xs font-semibold text-white">Save changes</button></div>
        </div>
      </div>`).join('') || '<p class="text-sm text-white/45">No projects yet — add the first one.</p>';
    // ----- logos (inline editable: name, image URL, link) -----
    $('#pf-logos').innerHTML = PORTFOLIO.logos.map(l => `
      <div class="glass rounded-2xl p-4" data-lid="${l.id}">
        <div class="flex items-center justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            ${l.image_url ? `<img src="${esc(l.image_url)}" alt="${esc(l.name)}" class="h-9 w-auto max-w-[90px] object-contain opacity-70">` : `<span class="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.05] font-display text-xs font-bold text-white/70">${esc((l.name || '?').slice(0, 1))}</span>`}
            <div class="min-w-0">
              <p class="font-display text-sm font-semibold text-white">${esc(l.name)}</p>
              ${l.link ? `<a href="${esc(l.link)}" target="_blank" rel="noopener" class="block truncate text-[10px] text-white/35 hover:text-white/60">${esc(l.link)}</a>` : ''}
            </div>
          </div>
          <div class="flex shrink-0 items-center gap-3">
            <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" class="pf-l-active h-4 w-4 accent-[#70a0e3]" ${l.active !== false ? 'checked' : ''}> Listed</label>
            <button data-edit="logo:${l.id}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-white/70 hover:border-peri/40 hover:text-white">Edit</button>
            <button data-del="logo:${l.id}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-red-300/80 hover:border-red-400/40 hover:text-red-300">Delete</button>
          </div>
        </div>
        <div class="pf-edit hidden mt-3 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4">
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Client name</label><input class="le-name h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(l.name)}"></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Logo image URL</label><input class="le-image h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" placeholder="https://… or /images/logo.webp" value="${esc(l.image_url || '')}"></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Client website link</label><input class="le-link h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" placeholder="https://client-site.com" value="${esc(l.link || '')}"></div>
          <button data-save="logo:${l.id}" class="justify-self-start rounded-full bg-gradient-to-r from-royal to-twilight px-5 py-2 text-xs font-semibold text-white">Save changes</button>
        </div>
      </div>`).join('') || '<p class="text-sm text-white/45">No logos yet.</p>';
    // ----- testimonials (inline editable) -----
    $('#pf-testimonials').innerHTML = PORTFOLIO.testimonials.map(t => `
      <div class="glass rounded-2xl p-5" data-tid="${t.id}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-sm text-mist/85">“${esc(t.quote)}”</p>
            <p class="mt-2 text-xs text-white/45">${esc(t.author)} · ${esc(t.role)} · ${'★'.repeat(Math.max(1, Math.min(5, t.rating || 5)))}</p>
          </div>
          <div class="flex items-center gap-3">
            <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" class="pf-t-active h-4 w-4 accent-[#70a0e3]" ${t.active !== false ? 'checked' : ''}> Listed</label>
            <button data-edit="testimonial:${t.id}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-white/70 hover:border-peri/40 hover:text-white">Edit</button>
            <button data-del="testimonial:${t.id}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-red-300/80 hover:border-red-400/40 hover:text-red-300">Delete</button>
          </div>
        </div>
        <div class="pf-edit hidden mt-4 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4">
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Quote</label><textarea rows="3" class="te-quote w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-peri/50 focus:outline-none">${esc(t.quote)}</textarea></div>
          <div class="grid gap-3 sm:grid-cols-3">
            <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Author</label><input class="te-author h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(t.author)}"></div>
            <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Role</label><input class="te-role h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(t.role || '')}"></div>
            <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Rating</label><select class="te-rating h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none">${[5, 4, 3, 2, 1].map(r => `<option value="${r}" ${r === (t.rating || 5) ? 'selected' : ''}>${r} ★</option>`).join('')}</select></div>
          </div>
          <button data-save="testimonial:${t.id}" class="justify-self-start rounded-full bg-gradient-to-r from-royal to-twilight px-5 py-2 text-xs font-semibold text-white">Save changes</button>
        </div>
      </div>`).join('') || '<p class="text-sm text-white/45">No testimonials yet.</p>';
    bindPortfolioEvents();
  }

  function pfMsg(text) {
    const m = $('#pf-msg');
    m.textContent = text;
    m.classList.remove('hidden');
    setTimeout(() => m.classList.add('hidden'), 4000);
  }

  async function pfCall(body, method = 'POST') {
    const r = await fetch('/api/portfolio', { method, headers: authHeaders(), body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { loggedOut(); return null; }
    if (!r.ok) { pfMsg(j.error || 'Request failed'); return null; }
    return j;
  }

  function bindPortfolioEvents() {
    $$('[data-del]').forEach(btn => btn.addEventListener('click', async () => {
      const [entity, id] = btn.dataset.del.split(':');
      if (!confirm(`Delete this ${entity}?`)) return;
      const ok = await pfCall({ kind: 'delete', entity, id: isNaN(Number(id)) ? id : Number(id) });
      if (ok) { pfMsg('Deleted.'); loadPortfolio(); }
    }));
    // toggle inline editors
    $$('[data-edit]').forEach(btn => btn.addEventListener('click', () => {
      const box = btn.closest('.glass').querySelector('.pf-edit');
      if (box) box.classList.toggle('hidden');
    }));
    // save inline edits (bulk PUT per entity)
    $$('[data-save]').forEach(btn => btn.addEventListener('click', async () => {
      const [entity, id] = btn.dataset.save.split(':');
      const card = btn.closest('.glass');
      if (entity === 'project') {
        const ok = await pfCall({
          updates: {
            projects: [{
              id,
              title: card.querySelector('.pe-title').value.trim(),
              client: card.querySelector('.pe-client').value.trim(),
              category: card.querySelector('.pe-category').value,
              summary: card.querySelector('.pe-summary').value.trim(),
              description: card.querySelector('.pe-description').value.trim(),
              tags: card.querySelector('.pe-tags').value.split(',').map(s => s.trim()).filter(Boolean),
              image_url: card.querySelector('.pe-image').value.trim() || null,
              link: card.querySelector('.pe-link').value.trim() || null,
            }],
          },
        }, 'PUT');
        if (ok) { pfMsg('Project saved.'); loadPortfolio(); }
      } else if (entity === 'logo') {
        const ok = await pfCall({
          updates: {
            logos: [{
              id: Number(id),
              name: card.querySelector('.le-name').value.trim(),
              image_url: card.querySelector('.le-image').value.trim() || null,
              link: card.querySelector('.le-link').value.trim() || null,
            }],
          },
        }, 'PUT');
        if (ok) { pfMsg('Logo saved.'); loadPortfolio(); }
      } else if (entity === 'testimonial') {
        const ok = await pfCall({
          updates: {
            testimonials: [{
              id: Number(id),
              quote: card.querySelector('.te-quote').value.trim(),
              author: card.querySelector('.te-author').value.trim(),
              role: card.querySelector('.te-role').value.trim(),
              rating: Number(card.querySelector('.te-rating').value) || 5,
            }],
          },
        }, 'PUT');
        if (ok) { pfMsg('Testimonial saved.'); loadPortfolio(); }
      }
    }));
    // save listing toggles (bulk PUT)
    $$('.pf-p-active').forEach(ch => ch.addEventListener('change', () => {
      const id = ch.closest('[data-pid]').dataset.pid;
      const p = PORTFOLIO.projects.find(x => x.id === id);
      if (p) pfCall({ updates: { projects: [{ id, active: ch.checked }] } }, 'PUT').then(() => pfMsg('Saved.'));
    }));
    $$('.pf-l-active').forEach(ch => ch.addEventListener('change', () => {
      const id = Number(ch.closest('[data-lid]').dataset.lid);
      pfCall({ updates: { logos: [{ id, active: ch.checked }] } }, 'PUT').then(() => pfMsg('Saved.'));
    }));
    $$('.pf-t-active').forEach(ch => ch.addEventListener('change', () => {
      const id = Number(ch.closest('[data-tid]').dataset.tid);
      pfCall({ updates: { testimonials: [{ id, active: ch.checked }] } }, 'PUT').then(() => pfMsg('Saved.'));
    }));
  }

  // add-project form
  $('#pf-add-project').addEventListener('click', () => $('#pf-project-form').classList.toggle('hidden'));
  $('#pf-p-cancel').addEventListener('click', () => $('#pf-project-form').classList.add('hidden'));
  $('#pf-p-create').addEventListener('click', async () => {
    const slug = ($('#pf-p-id').value || $('#pf-p-title').value).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!slug || !$('#pf-p-title').value.trim()) return pfMsg('ID and title are required.');
    const ok = await pfCall({
      kind: 'project',
      project: {
        id: slug,
        title: $('#pf-p-title').value.trim(),
        client: $('#pf-p-client').value.trim(),
        category: $('#pf-p-category').value,
        summary: $('#pf-p-summary').value.trim(),
        description: $('#pf-p-desc').value.trim(),
        tags: $('#pf-p-tags').value.split(',').map(s => s.trim()).filter(Boolean),
        imageUrl: $('#pf-p-image').value.trim() || null,
        link: $('#pf-p-link').value.trim() || null,
      },
    });
    if (ok) {
      pfMsg(isVisible('portfolio') ? 'Project created — it is live on the portfolio page.' : 'Project created. The portfolio page is currently hidden — turn it on under Pages.');
      $('#pf-project-form').classList.add('hidden');
      ['pf-p-id', 'pf-p-title', 'pf-p-client', 'pf-p-summary', 'pf-p-desc', 'pf-p-tags', 'pf-p-image', 'pf-p-link'].forEach(id => $('#' + id).value = '');
      loadPortfolio();
    }
  });

  // add-logo quick form
  $('#pf-add-logo').addEventListener('click', async () => {
    const name = $('#pf-l-name').value.trim();
    if (!name) return pfMsg('Type a client name first.');
    const ok = await pfCall({
      kind: 'logo',
      logo: {
        name,
        imageUrl: $('#pf-l-image').value.trim() || null,
        link: $('#pf-l-link').value.trim() || null,
      },
    });
    if (ok) { pfMsg(isVisible('portfolio') ? 'Client logo added — it is live on the portfolio page.' : 'Client logo added. The portfolio page is currently hidden — turn it on under Pages.'); ['pf-l-name', 'pf-l-image', 'pf-l-link'].forEach(id => $('#' + id).value = ''); loadPortfolio(); }
  });

  // add-testimonial form
  $('#pf-add-testimonial').addEventListener('click', () => $('#pf-t-form').classList.toggle('hidden'));
  $('#pf-t-cancel').addEventListener('click', () => $('#pf-t-form').classList.add('hidden'));
  $('#pf-t-create').addEventListener('click', async () => {
    if (!$('#pf-t-quote').value.trim() || !$('#pf-t-author').value.trim()) return pfMsg('Quote and author are required.');
    const ok = await pfCall({
      kind: 'testimonial',
      testimonial: {
        quote: $('#pf-t-quote').value.trim(),
        author: $('#pf-t-author').value.trim(),
        role: $('#pf-t-role').value.trim(),
        rating: Number($('#pf-t-rating').value) || 5,
      },
    });
    if (ok) {
      pfMsg('Testimonial created.');
      $('#pf-t-form').classList.add('hidden');
      ['pf-t-quote', 'pf-t-author', 'pf-t-role'].forEach(id => $('#' + id).value = '');
      loadPortfolio();
    }
  });

  // ---------- services ----------
  let SERVICES = [];
  const ICON_NAMES = { compass: 'Compass', clapperboard: 'Clapperboard', film: 'Film', camera: 'Camera', megaphone: 'Megaphone', users: 'Users' };

  async function loadServices() {
    try {
      const r = await fetch('/api/services', { headers: authHeaders() });
      if (r.status === 401) return loggedOut();
      const rows = await r.json();
      if (!Array.isArray(rows)) throw new Error('bad response');
      SERVICES = rows;
      renderServices();
    } catch (e) {
      $('#svc-list').textContent = 'Could not load services: ' + e.message;
    }
  }

  function renderServices() {
    $('#svc-list').innerHTML = SERVICES.map(svc => `
      <div class="glass rounded-2xl p-5" data-sid="${esc(svc.id)}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            <span class="glow-border inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 font-display text-xs font-bold text-white/70">${esc((svc.title || '?').slice(0, 2).toUpperCase())}</span>
            <div class="min-w-0">
              <p class="font-display text-base font-semibold text-white">${esc(svc.title)}</p>
              <p class="mt-0.5 max-w-2xl text-xs text-white/45">${esc(svc.description || '')}</p>
              <p class="mt-1 text-[10px] uppercase tracking-[0.15em] text-white/35">${esc(ICON_NAMES[svc.icon] || svc.icon)} · ${(svc.features || []).map(esc).join(' · ')}</p>
            </div>
          </div>
          <div class="flex items-center gap-3">
            <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" class="s-active h-4 w-4 accent-[#70a0e3]" ${svc.active !== false ? 'checked' : ''}> Listed</label>
            <button data-sdel="${esc(svc.id)}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-red-300/80 hover:border-red-400/40 hover:text-red-300">Delete</button>
          </div>
        </div>
        <div class="svc-edit hidden mt-4 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4 sm:grid-cols-2">
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Title</label><input class="se-title h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(svc.title)}"></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Icon</label><select class="se-icon h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none">${Object.entries(ICON_NAMES).map(([v, l]) => `<option value="${v}" ${v === svc.icon ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Card link</label><input class="se-link h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(svc.link || '')}" placeholder="/contact"></div>
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Description</label><textarea rows="2" class="se-desc w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-peri/50 focus:outline-none">${esc(svc.description || '')}</textarea></div>
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Feature chips (comma-separated)</label><input class="se-features h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc((svc.features || []).join(', '))}"></div>
          <div class="sm:col-span-2"><button data-ssave="${esc(svc.id)}" class="justify-self-start rounded-full bg-gradient-to-r from-royal to-twilight px-5 py-2 text-xs font-semibold text-white">Save changes</button></div>
        </div>
        <button data-sedit class="mt-3 rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-white/70 hover:border-peri/40 hover:text-white">Edit</button>
      </div>`).join('') || '<p class="text-sm text-white/45">No services yet — add the first card.</p>';
    bindServiceEvents();
  }

  function svcMsg(text) {
    const m = $('#svc-msg');
    m.textContent = text;
    m.classList.remove('hidden');
    setTimeout(() => m.classList.add('hidden'), 4000);
  }

  async function svcCall(body, method = 'POST') {
    const r = await fetch('/api/services', { method, headers: authHeaders(), body: JSON.stringify(body) });
    const j = await readJson(r);
    if (r.status === 401) { loggedOut(); return null; }
    if (!r.ok) { svcMsg(j.error || 'Request failed'); return null; }
    return j;
  }

  function bindServiceEvents() {
    $$('[data-sdel]').forEach(btn => btn.addEventListener('click', async () => {
      const svc = SERVICES.find(x => x.id === btn.dataset.sdel);
      if (!confirm(`Delete the "${svc ? svc.title : btn.dataset.sdel}" card from the services page?`)) return;
      const ok = await svcCall({ kind: 'delete', id: btn.dataset.sdel });
      if (ok) { svcMsg('Deleted. The services page updates within about a minute.'); loadServices(); }
    }));
    $$('[data-sedit]').forEach(btn => btn.addEventListener('click', () => {
      const box = btn.closest('[data-sid]').querySelector('.svc-edit');
      if (box) box.classList.toggle('hidden');
    }));
    $$('[data-ssave]').forEach(btn => btn.addEventListener('click', async () => {
      const card = btn.closest('[data-sid]');
      const ok = await svcCall({
        services: [{
          id: btn.dataset.ssave,
          title: card.querySelector('.se-title').value.trim(),
          icon: card.querySelector('.se-icon').value,
          description: card.querySelector('.se-desc').value.trim(),
          features: card.querySelector('.se-features').value.split(',').map(x => x.trim()).filter(Boolean),
          link: card.querySelector('.se-link').value.trim() || undefined,
        }],
      }, 'PUT');
      if (ok) { svcMsg('Service card saved.'); loadServices(); }
    }));
    $$('.s-active').forEach(ch => ch.addEventListener('change', () => {
      const id = ch.closest('[data-sid]').dataset.sid;
      svcCall({ services: [{ id, active: ch.checked }] }, 'PUT').then(() => svcMsg('Saved.'));
    }));
  }

  $('#svc-reload').addEventListener('click', () => loadServices());
  $('#svc-add').addEventListener('click', () => $('#svc-form').classList.toggle('hidden'));
  $('#svc-f-cancel').addEventListener('click', () => $('#svc-form').classList.add('hidden'));
  $('#svc-f-create').addEventListener('click', async () => {
    const title = $('#svc-f-title').value.trim();
    if (!title) return svcMsg('A title is required.');
    const ok = await svcCall({
      service: {
        title,
        icon: $('#svc-f-icon').value,
        description: $('#svc-f-desc').value.trim(),
        features: $('#svc-f-features').value.split(',').map(x => x.trim()).filter(Boolean),
        link: $('#svc-f-link').value.trim() || undefined,
      },
    });
    if (ok) {
      svcMsg('Service card created — it is live on the services page within about a minute.');
      ['svc-f-title', 'svc-f-desc', 'svc-f-features', 'svc-f-link'].forEach(id => $('#' + id).value = '');
      $('#svc-form').classList.add('hidden');
      loadServices();
    }
  });

  // ---------- pages visibility ----------
  const PAGES = [
    ['index', 'Home'], ['agency', 'Agency'], ['services', 'Services'],
    ['store', 'Store'], ['portfolio', 'Portfolio'], ['process', 'Process'], ['contact', 'Contact'],
  ];

  const isVisible = key => key === 'index' || !CURRENT_CFG.pagesVisible || CURRENT_CFG.pagesVisible[key] !== false;

  function renderPages(cfg) {
    const vis = cfg.pagesVisible || {};
    $('#pages-list').innerHTML = PAGES.map(([key, label]) => `
      <label class="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.03] px-5 py-4 ${key === 'index' ? 'opacity-60' : ''}">
        <span class="text-sm font-medium text-white/85">${label}${key === 'portfolio' ? '<span class="mt-0.5 block text-xs font-normal text-white/45">Hidden until you switch it on</span>' : ''}</span>
        <input type="checkbox" data-page="${key}" class="pg-vis h-5 w-5 accent-[#70a0e3]" ${vis[key] !== false ? 'checked' : ''} ${key === 'index' ? 'disabled title="The home page cannot be hidden"' : ''}>
      </label>`).join('');
  }

  $('#pages-save').addEventListener('click', async () => {
    const pagesVisible = {};
    $$('.pg-vis').forEach(ch => pagesVisible[ch.dataset.page] = ch.checked);
    const value = { ...CURRENT_CFG, pagesVisible };
    const msg = $('#pages-msg');
    try {
      const r = await fetch('/api/config', { method: 'PUT', headers: authHeaders(), body: JSON.stringify({ value }) });
      const j = await r.json();
      if (r.ok) {
        msg.textContent = 'Saved — hidden pages redirect visitors to the home page and leave the navigation. Visitors see the change within about a minute.';
        CURRENT_CFG = value;
      } else if (r.status === 401) { loggedOut(); return; }
      else msg.textContent = j.error || 'Save failed';
    } catch (e) { msg.textContent = 'Save failed: ' + e.message; }
    msg.classList.remove('hidden');
  });

  // ---------- orders ----------
  async function loadOrders() {
    const el = $('#order-list');
    el.textContent = 'Loading…';
    try {
      const r = await fetch('/api/orders?limit=100', { headers: authHeaders() });
      if (r.status === 401) return loggedOut();
      const orders = await r.json();
      if (!Array.isArray(orders) || !orders.length) { el.textContent = 'No orders yet.'; return; }
      el.innerHTML = orders.map(o => `
      <div class="glass rounded-2xl p-5" data-oid="${esc(o.id)}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="font-display text-base font-semibold text-white">${esc(o.customer_name)}</p>
            <p class="text-xs text-white/45">${esc(o.email)}${o.phone ? ' · ' + esc(o.phone) : ''} · ${new Date(o.created_at).toLocaleString()}</p>
          </div>
          <div class="flex items-center gap-2">
            <span class="rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">${o.kind}</span>
            <span class="font-display text-lg font-bold text-bio-bright tabular-nums">${fmt(o.total)}</span>
            <select class="o-status rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white/70 focus:outline-none">
              ${['new', 'contacted', 'won', 'archived'].map(s => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </div>
        </div>
        ${(o.items && o.items.length) ? `<ul class="mt-3 space-y-1 text-xs text-mist/70">${o.items.map(i => `<li>• ${esc(i.name)} — ${i.qty} × ${fmt(i.unitPrice)} = ${fmt(i.total)}</li>`).join('')}</ul>` : ''}
        ${o.message ? `<p class="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3 text-xs leading-relaxed text-mist/80">${esc(o.message)}</p>` : ''}
      </div>`).join('');
      $$('.o-status').forEach(sel => sel.addEventListener('change', async e => {
        const id = e.target.closest('[data-oid]').dataset.oid;
        await fetch('/api/orders', {
          method: 'PATCH', headers: authHeaders(),
          body: JSON.stringify({ id, status: e.target.value }),
        });
      }));
    } catch (e) { el.textContent = 'Could not load orders: ' + e.message; }
  }
})();
