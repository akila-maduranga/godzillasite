/* Godzilla Cinegraph — admin panel logic.
   Password gate -> POST /api/admin-login -> signed token in sessionStorage.
   All admin API calls carry `Authorization: Bearer <token>`.

   The panel starts with a single request (GET /api/admin) that returns every
   editable list, the site config, the dashboard figures and the health of the
   deployment. Every save goes to a plain REST endpoint and is followed by one
   fresh bootstrap, so the panel never keeps a second copy of the data. The
   category and icon dropdowns are rendered from shared/catalog.js — the same
   list the API validates against. */
import { ORDER_STATUSES, PAGES, PRODUCT_CATEGORIES, PROJECT_CATEGORIES, SERVICE_ICONS } from '../shared/catalog.js';
import { esc } from '../shared/text.js';

(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const fmt = n => 'Rs. ' + Number(n || 0).toLocaleString('en-US');
  const TOKEN_KEY = 'gc_admin_token';

  const authHeaders = () => {
    const t = sessionStorage.getItem(TOKEN_KEY);
    return t ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t } : { 'Content-Type': 'application/json' };
  };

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

  const loggedOut = () => {
    sessionStorage.removeItem(TOKEN_KEY);
    $('#gate').classList.remove('hidden');
    $('#gate').style.display = '';
    $('#panel').classList.add('hidden');
  };

  // ---------- data ----------
  // Everything below reads from DATA, which is the last /api/admin response.
  let DATA = { products: [], services: [], projects: [], logos: [], testimonials: [], config: {}, stats: null, orders: [], health: null };
  let priceFilter = 'all';
  const config = () => DATA.config || {};

  // One admin call: throws an Error with a readable message when it fails.
  // An expired token returns to the password gate.
  async function api(path, { method = 'GET', body } = {}) {
    let r;
    try {
      r = await fetch(path, { method, headers: authHeaders(), body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (err) {
      throw new Error(navigator.onLine ? 'Cannot reach the server — try again in a few seconds.' : 'You appear to be offline — check your connection.');
    }
    const j = await readJson(r);
    if (r.status === 401 && sessionStorage.getItem(TOKEN_KEY)) { loggedOut(); throw new Error('Your session has expired — sign in again.'); }
    if (!r.ok) throw new Error(j.error || `Request failed (${r.status}).`);
    return j;
  }

  // Reload every list and repaint all tabs. Inline editors that were open
  // stay open, so saving one card does not close the next one being edited.
  async function refresh() {
    const open = new Set($$('.gc-editor:not(.hidden)').map(el => el.dataset.open));
    let j;
    try {
      j = await api('/api/admin');
    } catch (e) {
      renderHealth({ error: e.message });
      throw e;
    }
    DATA = { ...DATA, ...j };
    renderAll(open);
  }

  // Run a write and repaint afterwards; failures are reported, never thrown.
  async function commit(path, options, after) {
    try {
      await api(path, options);
      if (after) after();
      await refresh();
      return true;
    } catch (e) {
      if (sessionStorage.getItem(TOKEN_KEY)) lastError(e.message);
      return false;
    }
  }

  // ---------- status messages ----------
  const timers = new Map();
  function say(id, text, isError) {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.style.color = isError ? '#fca5a5' : '';
    el.classList.remove('hidden');
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => el.classList.add('hidden'), isError ? 9000 : 5000));
  }
  // a failed write is shown on the tab that is open
  function lastError(message) {
    const tab = $('.tab:not(.hidden)');
    const el = tab && tab.querySelector('[id$="-msg"]');
    if (el) { say(el.id, message, true); return; }
    say('gc-health', message, true);
  }

  // ---------- health banner ----------
  // Makes a misconfiguration visible instead of silent: missing environment
  // variables, an unreachable database, or data being served from the
  // bundled copy because a table is missing.
  function renderHealth(override) {
    const main = $('#panel main');
    if (!main) return;
    let box = document.getElementById('gc-health');
    if (!box) {
      box = document.createElement('div');
      box.id = 'gc-health';
      box.className = 'gc-banner';
      box.setAttribute('role', 'status');
      main.prepend(box);
    }
    const h = (override || DATA.health) || {};
    const problems = [];
    const notes = [];
    if (override && override.error) problems.push(esc(override.error));
    const missing = Object.entries(h.env || {}).filter(([, ok]) => !ok).map(([name]) => name);
    if (missing.length) problems.push(`Not configured on the server: ${missing.map(m => `<code>${esc(m)}</code>`).join(', ')}. Add ${missing.length > 1 ? 'them' : 'it'} in Vercel → Settings → Environment Variables and redeploy. Saving is disabled until then.`);
    if (h.database === 'down') problems.push('The database is unreachable, so changes cannot be saved right now. The public site keeps serving the catalogue bundled with this deployment.');
    if (h.serving === 'seed' && h.database !== 'down') notes.push('The public site is showing the bundled sample catalogue. Run <code>supabase/schema.sql</code> and <code>supabase/seed.sql</code> in the Supabase SQL editor, then reload.');
    box.innerHTML = [...problems, ...notes].join(' ');
    box.classList.toggle('is-warn', problems.length > 0);
    box.hidden = !box.innerHTML;
  }

  const writable = () => {
    const h = DATA.health;
    if (h && h.database === 'down') { lastError('The database is unreachable — nothing was saved. Try again in a few minutes.'); return false; }
    return true;
  };

  // ---------- login ----------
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
        await enter();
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

  // Show the panel and load it. When the bootstrap itself fails the panel is
  // still shown, with the reason in the health banner.
  async function enter() {
    $('#gate').classList.add('hidden');
    $('#panel').classList.remove('hidden');
    try { await refresh(); } catch { renderLists(); }
  }

  // boot: auto-enter if a live token exists
  (async () => {
    if (!sessionStorage.getItem(TOKEN_KEY)) return;
    try {
      const r = await fetch('/api/admin', { headers: authHeaders() });
      if (r.status === 401) return loggedOut();
      await enter();
    } catch { loggedOut(); }
  })();

  // ---------- glassmorphism bars on scroll ----------
  function glassScroll() {
    const apply = el => el.classList.toggle('is-scrolled', window.scrollY > 24);
    $$('header.fixed').forEach(apply);
    $$('[data-glass-scroll]').forEach(apply);
  }
  addEventListener('scroll', () => requestAnimationFrame(glassScroll), { passive: true });

  // ---------- tabs ----------
  $$('.tab-btn').forEach(btn => btn.addEventListener('click', () => {
    $$('.tab-btn').forEach(b => b.classList.remove('bg-white/10', 'text-white'));
    btn.classList.add('bg-white/10', 'text-white');
    $$('.tab').forEach(t => t.classList.add('hidden'));
    $('#tab-' + btn.dataset.tab).classList.remove('hidden');
  }));
  $$('.tab-btn')[0].classList.add('bg-white/10', 'text-white');

  function renderAll(openEditors) {
    renderHealth();
    fillSelects();
    renderDashboard();
    renderPrices();
    renderBundles();
    renderServices();
    renderPortfolio();
    renderPages();
    fillConfig();
    renderOrders();
    for (const el of $$('.gc-editor')) el.classList.toggle('hidden', !openEditors || !openEditors.has(el.dataset.open));
  }
  // the panel is usable but empty when the bootstrap failed
  function renderLists() {
    renderPrices(); renderBundles(); renderServices(); renderPortfolio(); renderOrders();
  }

  // ---------- dropdowns driven by shared/catalog.js ----------
  const options = (pairs, selected, label) => pairs.map(([value, text]) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label ? label(text) : text)}</option>`).join('');
  function fillSelects() {
    $('#np-category').innerHTML = options(Object.entries(PRODUCT_CATEGORIES), 'graphic');
    $('#bdl-f-category').innerHTML = options(Object.entries(PRODUCT_CATEGORIES), 'graphic');
    $('#pf-p-category').innerHTML = options(Object.entries(PROJECT_CATEGORIES).map(([k, v]) => [k, v.label]), 'graphic');
    $('#svc-f-icon').innerHTML = options(Object.entries(SERVICE_ICONS), 'compass');
    // the category filter of the store prices tab
    const bar = $('.pfilter') && $('.pfilter').parentElement;
    if (bar && !bar.dataset.filled) {
      bar.dataset.filled = '1';
      bar.innerHTML = `<button class="pfilter rounded-full border border-white/10 bg-white/[0.03] px-4 py-2 text-xs font-semibold text-white/55 transition-colors duration-300 hover:text-white" data-cat="all">All</button>`
        + Object.entries(PRODUCT_CATEGORIES).map(([key, label]) => `<button class="pfilter rounded-full border border-white/10 bg-white/[0.03] px-4 py-2 text-xs font-semibold text-white/55 transition-colors duration-300 hover:text-white" data-cat="${key}">${esc(label)}</button>`).join('');
      bar.addEventListener('click', e => {
        const b = e.target.closest('.pfilter');
        if (!b) return;
        priceFilter = b.dataset.cat;
        paintFilter();
        renderPrices();
      });
    }
    paintFilter();
  }
  function paintFilter() {
    $$('.pfilter').forEach(b => {
      const on = b.dataset.cat === priceFilter;
      b.classList.toggle('border-peri/40', on);
      b.classList.toggle('text-white', on);
    });
  }

  // ---------- dashboard (detailed statistics) ----------
  const pct = (a, b) => (b > 0 ? Math.round(100 * a / b) + '%' : '–');
  const daysAgo = n => new Date(Date.now() - n * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const dayLabel = d => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const BAR = (day, width, text, gradient) => `
        <div class="flex items-center gap-3">
          <span class="w-24 shrink-0 text-white/45">${dayLabel(day)}</span>
          <span class="h-2 flex-1 overflow-hidden rounded-full bg-white/8">
            <span class="block h-full rounded-full bg-gradient-to-r ${gradient}" style="width:${width}%"></span>
          </span>
          <span class="w-28 text-right tabular-nums text-white/60">${text}</span>
        </div>`;
  const ROW = (left, right) => `
        <div class="flex items-center justify-between gap-3">
          <span class="truncate text-white/80">${left}</span>
          <span class="tabular-nums text-white/45">${right}</span>
        </div>`;

  function renderDashboard() {
    const s = DATA.stats;
    if (!s) { $('#st-views').textContent = 'unavailable'; return; }
    $('#st-views').textContent = s.totalViews.toLocaleString();
    $('#st-views-today').textContent = `${s.viewsToday.toLocaleString()} today`;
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
    $('#st-daily').innerHTML = daily.map(d => BAR(d.day, Math.min(100, Math.round(100 * d.views / maxV)), `${d.views} views · ${d.visitors} visitors`, 'from-royal to-peri')).join('') || 'No traffic yet.';

    // orders per day — counted from the orders list shipped with the stats
    const byDay = new Map();
    for (const o of s.orders || []) {
      const k = new Date(o.created_at).toISOString().slice(0, 10);
      const e = byDay.get(k) || { orders: 0, revenue: 0 };
      if (o.status !== 'archived') { e.orders++; e.revenue += Number(o.total) || 0; }
      byDay.set(k, e);
    }
    const orderRows = [];
    for (let n = 13; n >= 0; n--) {
      const k = daysAgo(n);
      orderRows.push({ day: k, ...(byDay.get(k) || { orders: 0, revenue: 0 }) });
    }
    const maxO = Math.max(1, ...orderRows.map(r => r.orders));
    $('#st-orders-daily').innerHTML = orderRows.map(d => BAR(d.day, Math.min(100, Math.round(100 * d.orders / maxO)), `${d.orders} orders · ${fmt(d.revenue)}`, 'from-bio to-peri')).join('');

    $('#st-pages').innerHTML = (s.topPages || []).slice(0, 8).map(p => ROW(esc(p.page), `${p.views} views · ${p.visitors} visitors`)).join('') || 'No traffic yet.';
    $('#st-top-products').innerHTML = (s.topProducts || []).slice(0, 8).map(t => ROW(esc(t.product), `${t.times_ordered}× · ${fmt(t.revenue)}`)).join('') || 'No orders yet.';
    $('#st-referrers').innerHTML = (s.topReferrers || []).slice(0, 8).map(t => ROW(esc(t.referrer || 'direct'), `${t.visitors} visitors`)).join('') || 'No referrer data yet.';

    $('#st-statuses').innerHTML = ORDER_STATUSES.map(st => `
        <div class="rounded-xl border border-white/10 bg-white/[0.03] p-4">
          <p class="text-[11px] font-semibold uppercase tracking-[0.15em] text-white/45">${st}</p>
          <p class="font-display mt-1 text-xl font-bold text-white tabular-nums">${(s.statusCounts || {})[st] || 0}</p>
        </div>`).join('');
  }

  // ---------- store prices ----------
  function priceRows(p) {
    const pr = p.pricing || {};
    const rows = [{ key: 'standard', label: 'Standard price', value: pr.standard }];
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

  const productCard = p => `<div class="glass rounded-2xl p-5" data-pid="${esc(p.id)}">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${esc(PRODUCT_CATEGORIES[p.category] || p.category)}</p>
          <p class="font-display text-base font-semibold text-white sm:text-lg">${esc(p.name)}</p>
        </div>
        <div class="flex items-center gap-3">
          <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" class="p-active h-4 w-4 accent-[#70a0e3]" ${p.active !== false ? 'checked' : ''}> Listed</label>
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

  function renderPrices() {
    const list = $('#price-list');
    // bundles have their own tab; the prices tab edits plain products
    const pool = priceFilter === 'all' ? plainProducts() : plainProducts().filter(p => p.category === priceFilter);
    list.innerHTML = pool.length ? pool.map(productCard).join('') : '<p class="text-sm text-white/45">No products in this category.</p>';
    // delegated: the list is re-rendered after every save
    if (!list.dataset.bound) {
      list.dataset.bound = '1';
      list.addEventListener('click', e => { const b = e.target.closest('[data-pdel]'); if (b) deleteProduct(b.dataset.pdel); });
      list.addEventListener('change', e => {
        const box = e.target.closest('[data-pid]');
        if (e.target.classList.contains('p-active') && box) {
          commit('/api/products?id=' + encodeURIComponent(box.dataset.pid), { method: 'PUT', body: { active: e.target.checked } }, () => say('price-msg', e.target.checked ? 'Product listed in the store.' : 'Product removed from the store.'));
        }
      });
    }
  }

  async function deleteProduct(id) {
    const p = DATA.products.find(x => x.id === id);
    if (!confirm(`Delete "${p ? p.name : id}" from the store? This cannot be undone.`)) return;
    if (!writable()) return;
    await commit('/api/products?id=' + encodeURIComponent(id), { method: 'DELETE' }, () => say('price-msg', `Deleted "${p ? p.name : id}". The store updates within about a minute.`));
  }

  // add-product form
  $('#price-add').addEventListener('click', () => $('#price-add-form').classList.toggle('hidden'));
  $('#np-cancel').addEventListener('click', () => $('#price-add-form').classList.add('hidden'));
  $('#np-create').addEventListener('click', async () => {
    const name = $('#np-name').value.trim();
    const standard = Number($('#np-standard').value);
    if (!name || !Number.isFinite(standard) || standard <= 0) return say('price-msg', 'Name and a standard price are required.', true);
    if (!writable()) return;
    const kind = $('#np-kind').value;
    const pricing = { kind, standard };
    if ($('#np-package').value) pricing.packageRate = Number($('#np-package').value);
    if (kind === 'unit') {
      if ($('#np-unit').value.trim()) pricing.unit = $('#np-unit').value.trim();
      pricing.max = Number($('#np-max').value) || 10;
      pricing.defaultQty = 1;
    }
    const ok = await commit('/api/products', { method: 'POST', body: {
      id: $('#np-id').value.trim() || undefined,
      category: $('#np-category').value,
      name,
      tagline: $('#np-tagline').value.trim(),
      pricing,
    } }, () => {
      say('price-msg', `Added "${name}" — it appears in the store within about a minute.`);
      for (const id of ['np-id', 'np-name', 'np-tagline', 'np-standard', 'np-package', 'np-unit']) $('#' + id).value = '';
      $('#price-add-form').classList.add('hidden');
    });
    if (!ok) return;
    // a product outside the current filter would be invisible: show it
    priceFilter = 'all';
    paintFilter();
    renderPrices();
  });

  // only changed values are sent, with the stored pricing as the base
  function collectEdits() {
    return $$('[data-pid]').map(el => {
      const p = DATA.products.find(x => x.id === el.dataset.pid);
      if (!p) return null;
      const pricing = JSON.parse(JSON.stringify(p.pricing || {}));
      let touched = false;
      $$('input[data-key]', el).forEach(inp => {
        if (inp.value === '') return;
        const v = Number(inp.value);
        if (!Number.isFinite(v)) return;
        const parts = inp.dataset.key.split('-');
        if (parts.length === 3) { // tier-<n>-<field>
          const t = pricing.tiers && pricing.tiers[Number(parts[1])];
          if (t && t[parts[2]] != null && v !== t[parts[2]]) { t[parts[2]] = v; touched = true; }
        } else if (pricing[inp.dataset.key] != null && v !== pricing[inp.dataset.key]) {
          pricing[inp.dataset.key] = v; touched = true;
        }
      });
      const active = $('.p-active', el).checked;
      const activeChanged = active !== (p.active !== false);
      return touched || activeChanged ? { id: p.id, ...(touched ? { pricing } : {}), ...(activeChanged ? { active } : {}) } : null;
    }).filter(Boolean);
  }

  $('#price-save').addEventListener('click', async () => {
    const edits = collectEdits();
    if (!edits.length) return say('price-msg', 'No changes to save.');
    if (!writable()) return;
    const done = edits.length;
    await commit('/api/products', { method: 'PUT', body: { updates: edits } }, () => say('price-msg', `Saved ${done} product(s). The store page shows the new prices within about a minute.`));
  });

  $('#price-reload').addEventListener('click', () => refresh().catch(() => {}));

  // ---------- bundles & offers ----------
  const BUNDLE_KIND = 'bundle';
  const isBundle = p => p.pricing && p.pricing.kind === BUNDLE_KIND;
  const plainProducts = () => DATA.products.filter(p => !isBundle(p));
  const bundles = () => DATA.products.filter(isBundle);

  // checkbox grid of every listed plain product, for picking bundle contents
  function bundleItemChoices(selectedIds) {
    const selected = new Set(selectedIds || []);
    return plainProducts().map(p => `
      <label class="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-sm text-white/80">
        <input type="checkbox" class="bdl-item h-4 w-4 accent-[#70a0e3]" value="${esc(p.id)}" ${selected.has(p.id) ? 'checked' : ''}>
        <span class="min-w-0 flex-1 truncate">${esc(p.name)}</span>
        <span class="shrink-0 text-xs tabular-nums text-white/45">${fmt(p.pricing && p.pricing.standard)}</span>
      </label>`).join('') || '<p class="text-xs text-white/45">Add plain products first — a bundle needs at least two of them.</p>';
  }

  function renderBundles() {
    const list = $('#bdl-list');
    if (!list) return;
    list.innerHTML = bundles().map(p => {
      const contained = (p.pricing.items || []).map(id => plainProducts().find(x => x.id === id)).filter(Boolean);
      const separate = contained.reduce((s, x) => s + (Number(x.pricing.standard) || 0), 0);
      const price = Number(p.pricing.standard) || 0;
      const save = separate > price ? Math.round((1 - price / separate) * 100) : 0;
      return `
      <div class="glass rounded-2xl p-5" data-bid="${esc(p.id)}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${esc(PRODUCT_CATEGORIES[p.category] || p.category)} · bundle</p>
            <p class="font-display text-base font-semibold text-white sm:text-lg">${esc(p.name)}</p>
            <p class="mt-1 text-xs text-white/45">${esc(p.tagline || '')}</p>
          </div>
          <div class="flex items-center gap-3">
            <span class="font-display text-lg font-bold text-bio-bright tabular-nums">${fmt(price)}</span>
            ${save > 0 ? `<span class="rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">saves ${save}%</span>` : ''}
            <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" class="b-active h-4 w-4 accent-[#70a0e3]" ${p.active !== false ? 'checked' : ''}> Listed</label>
            <button data-bdel="${esc(p.id)}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-red-300/80 hover:border-red-400/40 hover:text-red-300">Delete</button>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap gap-1.5">
          ${contained.map(x => `<span class="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-[11px] font-medium text-white/60">${esc(x.name)} <span class="tabular-nums text-white/35">${fmt(x.pricing.standard)}</span></span>`).join('') || '<span class="text-xs text-white/40">Contains services that are no longer in the catalogue.</span>'}
          ${separate ? `<span class="rounded-full border border-white/8 px-3 py-1 text-[11px] text-white/45">separately ${fmt(separate)}</span>` : ''}
        </div>
        <div class="gc-editor hidden mt-4 grid gap-4 rounded-xl border border-white/8 bg-white/[0.02] p-4 sm:grid-cols-2" data-open="bundle:${esc(p.id)}">
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Name</label><input class="be-name h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(p.name)}"></div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Bundle price (Rs.)</label><input type="number" min="0" class="be-price h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm tabular-nums text-white focus:border-peri/50 focus:outline-none" value="${p.pricing.standard ?? ''}"></div>
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Tagline</label><input class="be-tagline h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(p.tagline || '')}"></div>
          <div class="sm:col-span-2">
            <p class="mb-2 text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Services in this bundle</p>
            <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">${bundleItemChoices(p.pricing.items)}</div>
          </div>
          <div class="sm:col-span-2"><button data-bsave="${esc(p.id)}" class="rounded-full bg-gradient-to-r from-royal to-twilight px-5 py-2 text-xs font-semibold text-white">Save bundle</button></div>
        </div>
        <button data-bedit="${esc(p.id)}" class="mt-3 rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-white/70 hover:border-peri/40 hover:text-white">Edit</button>
      </div>`;
    }).join('') || '<p class="text-sm text-white/45">No bundles yet — create the first offer with “+ Add bundle”.</p>';
  }

  const bdlTab = $('#tab-bundles');
  bdlTab.addEventListener('click', async e => {
    const edit = e.target.closest('[data-bedit]');
    if (edit) { bdlTab.querySelector(`.gc-editor[data-open="bundle:${edit.dataset.bedit}"]`)?.classList.toggle('hidden'); return; }
    const del = e.target.closest('[data-bdel]');
    if (del) {
      const b = bundles().find(x => x.id === del.dataset.bdel);
      if (!confirm(`Delete the "${b ? b.name : del.dataset.bdel}" bundle? This cannot be undone.`) || !writable()) return;
      await commit('/api/products?id=' + encodeURIComponent(del.dataset.bdel), { method: 'DELETE' }, () => say('bdl-msg', 'Bundle deleted.'));
      return;
    }
    const save = e.target.closest('[data-bsave]');
    if (save) {
      const card = save.closest('.glass');
      const items = $$('.bdl-item', card).filter(i => i.checked).map(i => i.value);
      if (items.length < 2) return say('bdl-msg', 'Pick at least two services for the bundle.', true);
      if (!writable()) return;
      const p = bundles().find(x => x.id === save.dataset.bsave);
      const pricing = { kind: BUNDLE_KIND, standard: Number(card.querySelector('.be-price').value) || (p && p.pricing.standard) || 0, items };
      await commit('/api/products?id=' + encodeURIComponent(save.dataset.bsave), { method: 'PUT', body: {
        name: card.querySelector('.be-name').value.trim(), tagline: card.querySelector('.be-tagline').value.trim(), pricing,
      } }, () => say('bdl-msg', 'Bundle saved — the store shows it within about a minute.'));
    }
  });
  bdlTab.addEventListener('change', e => {
    const box = e.target.closest('.b-active');
    if (!box) return;
    const card = e.target.closest('[data-bid]');
    if (!writable()) { box.checked = !box.checked; return; }
    commit('/api/products?id=' + encodeURIComponent(card.dataset.bid), { method: 'PUT', body: { active: box.checked } }, () => say('bdl-msg', box.checked ? 'Bundle listed in the store.' : 'Bundle removed from the store.'));
  });

  $('#bdl-reload').addEventListener('click', () => refresh().catch(() => {}));
  $('#bdl-add').addEventListener('click', () => {
    $('#bdl-f-items').innerHTML = bundleItemChoices();
    $('#bdl-form').classList.toggle('hidden');
  });
  $('#bdl-f-cancel').addEventListener('click', () => $('#bdl-form').classList.add('hidden'));
  $('#bdl-f-create').addEventListener('click', async () => {
    const name = $('#bdl-f-name').value.trim();
    const price = Number($('#bdl-f-price').value);
    const items = $$('#bdl-f-items .bdl-item').filter(i => i.checked).map(i => i.value);
    if (!name || !Number.isFinite(price) || price <= 0) return say('bdl-msg', 'A name and a bundle price are required.', true);
    if (items.length < 2) return say('bdl-msg', 'Pick at least two services for the bundle.', true);
    if (!writable()) return;
    await commit('/api/products', { method: 'POST', body: {
      id: $('#bdl-f-id').value.trim() || undefined,
      category: $('#bdl-f-category').value,
      name,
      tagline: $('#bdl-f-tagline').value.trim(),
      pricing: { kind: BUNDLE_KIND, standard: price, items },
    } }, () => {
      say('bdl-msg', `Added "${name}" — it appears in the store's bundles shelf within about a minute.`);
      for (const id of ['bdl-f-id', 'bdl-f-name', 'bdl-f-tagline', 'bdl-f-price']) $('#' + id).value = '';
      $$('#bdl-f-items .bdl-item').forEach(i => { i.checked = false; });
      $('#bdl-form').classList.add('hidden');
    });
  });

  // ---------- site config ----------
  // do not overwrite the form while the admin is still typing in it
  let configFormDirty = false;
  $('#tab-config').addEventListener('input', () => { configFormDirty = true; });

  function fillConfig() {
    if (configFormDirty) return;
    const c = config();
    $('#cfg-email').value = c.contactEmail || '';
    $('#cfg-phone').value = c.contactPhone || '';
    $('#cfg-wa').value = c.whatsapp || '';
    $('#cfg-minqty').value = c.packageMinQty || 2;
    $('#cfg-symbol').value = c.currencySymbol || 'Rs.';
    $('#cfg-usd').value = c.usdRate || 305;
    $('#cfg-open').checked = c.storeOpen !== false;
  }

  $('#cfg-save').addEventListener('click', async () => {
    if (!writable()) return;
    // only the edited settings are sent; the server keeps the rest
    const value = {
      contactEmail: $('#cfg-email').value.trim(),
      contactPhone: $('#cfg-phone').value.trim(),
      whatsapp: $('#cfg-wa').value.trim(),
      packageMinQty: Math.max(2, Number($('#cfg-minqty').value) || 2),
      currencySymbol: $('#cfg-symbol').value.trim() || 'Rs.',
      usdRate: Math.max(1, Number($('#cfg-usd').value) || 305),
      storeOpen: $('#cfg-open').checked,
    };
    configFormDirty = false;
    await commit('/api/config', { method: 'PUT', body: { value } }, () => say('cfg-msg', 'Config saved — the live site picks it up within about a minute.'));
  });

  // ---------- portfolio ----------
  const field = (cls, label, value, attrs = '') => `
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">${label}</label><input class="${cls} h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none" value="${esc(value || '')}" ${attrs}></div>`;
  const saveButton = kind => `<button data-save="${kind}" class="justify-self-start rounded-full bg-gradient-to-r from-royal to-twilight px-5 py-2 text-xs font-semibold text-white">Save changes</button>`;
  const tools = (kind, id, listed, extra = '') => `
          <div class="flex items-center gap-3">
            <label class="flex cursor-pointer items-center gap-2 text-xs text-white/60"><input type="checkbox" data-toggle="${kind}:${esc(id)}" class="h-4 w-4 accent-[#70a0e3]" ${listed ? 'checked' : ''}> Listed</label>
            ${extra}<button data-edit="${kind}:${esc(id)}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-white/70 hover:border-peri/40 hover:text-white">Edit</button>
            <button data-del="${kind}:${esc(id)}" class="rounded-xl border border-white/10 px-3 py-1.5 text-xs font-semibold text-red-300/80 hover:border-red-400/40 hover:text-red-300">Delete</button>
          </div>`;

  function renderPortfolio() {
    // ----- projects (with expandable editor incl. description + tags) -----
    $('#pf-projects').innerHTML = DATA.projects.map(p => `
      <div class="glass rounded-2xl p-5" data-pid="${esc(p.id)}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/40">${esc(p.client || '')} · ${esc((PROJECT_CATEGORIES[p.category] || {}).label || p.category)}</p>
            <p class="font-display text-base font-semibold text-white sm:text-lg">${esc(p.title)}</p>
            <p class="mt-1 text-xs text-white/45">${esc(p.summary)}</p>
            ${p.description ? `<p class="mt-1 max-w-2xl text-xs text-white/35">${esc(p.description.slice(0, 140))}${p.description.length > 140 ? '…' : ''}</p>` : ''}
          </div>
          ${tools('project', p.id, p.active !== false)}
        </div>
        <div class="gc-editor hidden mt-4 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4 sm:grid-cols-2" data-open="project:${esc(p.id)}">
          <div class="sm:col-span-2">${field('pe-title', 'Title', p.title)}</div>
          ${field('pe-client', 'Client', p.client)}
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Category</label><select class="pe-category h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none">${options(Object.entries(PROJECT_CATEGORIES).map(([k, v]) => [k, v.label]), p.category)}</select></div>
          <div class="sm:col-span-2">${field('pe-summary', 'Summary', p.summary)}</div>
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Description (case study)</label><textarea rows="3" class="pe-description w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-peri/50 focus:outline-none">${esc(p.description || '')}</textarea></div>
          ${field('pe-tags', 'Tags (comma-separated)', (p.tags || []).join(', '))}
          ${field('pe-image', 'Image URL', p.image_url)}
          <div class="sm:col-span-2">${field('pe-link', 'External link', p.link)}</div>
          <div class="sm:col-span-2">${saveButton('project:' + esc(p.id))}</div>
        </div>
      </div>`).join('') || '<p class="text-sm text-white/45">No projects yet — add the first one.</p>';
    // ----- logos (inline editable: name, image URL, link) -----
    $('#pf-logos').innerHTML = DATA.logos.map(l => `
      <div class="glass rounded-2xl p-4" data-lid="${l.id}">
        <div class="flex items-center justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            ${l.image_url ? `<img src="${esc(l.image_url)}" alt="" class="h-9 w-auto max-w-[90px] object-contain opacity-70" loading="lazy">` : `<span class="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-white/[0.05] font-display text-xs font-bold text-white/70">${esc((l.name || '?').slice(0, 1))}</span>`}
            <div class="min-w-0">
              <p class="font-display text-sm font-semibold text-white">${esc(l.name)}</p>
              ${l.link ? `<a href="${esc(l.link)}" target="_blank" rel="noopener" class="block truncate text-[10px] text-white/35 hover:text-white/60">${esc(l.link)}</a>` : ''}
            </div>
          </div>
          ${tools('logo', l.id, l.active !== false)}
        </div>
        <div class="gc-editor hidden mt-3 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4" data-open="logo:${l.id}">
          ${field('le-name', 'Client name', l.name)}
          ${field('le-image', 'Logo image URL', l.image_url, 'placeholder="https://… or /images/logo.webp"')}
          ${field('le-link', 'Client website link', l.link, 'placeholder="https://client-site.com"')}
          ${saveButton('logo:' + l.id)}
        </div>
      </div>`).join('') || '<p class="text-sm text-white/45">No logos yet.</p>';
    // ----- testimonials (inline editable) -----
    $('#pf-testimonials').innerHTML = DATA.testimonials.map(t => `
      <div class="glass rounded-2xl p-5" data-tid="${t.id}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-sm text-mist/85">“${esc(t.quote)}”</p>
            <p class="mt-2 text-xs text-white/45">${esc(t.author)} · ${esc(t.role)} · ${'★'.repeat(Math.max(1, Math.min(5, t.rating || 5)))}</p>
          </div>
          ${tools('testimonial', t.id, t.active !== false)}
        </div>
        <div class="gc-editor hidden mt-4 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4" data-open="testimonial:${t.id}">
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Quote</label><textarea rows="3" class="te-quote w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-peri/50 focus:outline-none">${esc(t.quote)}</textarea></div>
          <div class="grid gap-3 sm:grid-cols-3">
            ${field('te-author', 'Author', t.author)}
            ${field('te-role', 'Role', t.role)}
            <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Rating</label><select class="te-rating h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none">${options([5, 4, 3, 2, 1].map(r => [r, r + ' ★']), t.rating || 5)}</select></div>
          </div>
          ${saveButton('testimonial:' + t.id)}
        </div>
      </div>`).join('') || '<p class="text-sm text-white/45">No testimonials yet.</p>';
  }

  // where each portfolio / service editor saves
  const PATH = { project: '/api/projects', logo: '/api/logos', testimonial: '/api/testimonials', service: '/api/services' };
  const split = value => String(value || '').split(',').map(s => s.trim()).filter(Boolean);
  const val = (card, cls) => card.querySelector('.' + cls).value.trim();

  // Portfolio tab: one delegated listener for the editors, toggles, deletes
  // and saves of projects, logos and testimonials (the lists are re-rendered).
  const pfTab = $('#tab-portfolio');
  pfTab.addEventListener('click', async e => {
    const edit = e.target.closest('[data-edit]');
    if (edit) { pfTab.querySelector(`.gc-editor[data-open="${edit.dataset.edit}"]`)?.classList.toggle('hidden'); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const [kind, id] = del.dataset.del.split(':');
      if (!confirm(`Delete this ${kind}? This cannot be undone.`) || !writable()) return;
      await commit(`${PATH[kind]}?id=${encodeURIComponent(id)}`, { method: 'DELETE' }, () => say('pf-msg', `${kind[0].toUpperCase() + kind.slice(1)} deleted.`));
      return;
    }
    const save = e.target.closest('[data-save]');
    if (!save) return;
    const [kind, id] = save.dataset.save.split(':');
    const card = save.closest('.glass');
    const name = s => card.querySelector('.pe-' + s).value.trim();
    const body = kind === 'project' ? {
      title: name('title'), client: name('client'), category: card.querySelector('.pe-category').value,
      summary: name('summary'), description: name('description'), tags: split(name('tags')),
      image_url: name('image') || null, link: name('link') || null,
    } : kind === 'logo' ? { name: val(card, 'le-name'), image_url: val(card, 'le-image') || null, link: val(card, 'le-link') || null }
      : { quote: val(card, 'te-quote'), author: val(card, 'te-author'), role: val(card, 'te-role'), rating: Number(card.querySelector('.te-rating').value) || 5 };
    if (!writable()) return;
    const label = kind[0].toUpperCase() + kind.slice(1);
    await commit(`${PATH[kind]}?id=${encodeURIComponent(id)}`, { method: 'PUT', body }, () => say('pf-msg', `${label} saved.`));
  });
  pfTab.addEventListener('change', e => {
    const box = e.target.closest('[data-toggle]');
    if (!box) return;
    const [kind, id] = box.dataset.toggle.split(':');
    if (!writable()) { e.target.checked = !e.target.checked; return; }
    commit(`${PATH[kind]}?id=${encodeURIComponent(id)}`, { method: 'PUT', body: { active: e.target.checked } }, () => say('pf-msg', e.target.checked ? 'Listed on the portfolio page.' : 'Removed from the portfolio page.'));
  });

  // add-project form
  $('#pf-add-project').addEventListener('click', () => $('#pf-project-form').classList.toggle('hidden'));
  $('#pf-p-cancel').addEventListener('click', () => $('#pf-project-form').classList.add('hidden'));
  $('#pf-p-create').addEventListener('click', async () => {
    const title = $('#pf-p-title').value.trim();
    if (!title) return say('pf-msg', 'A title is required.', true);
    if (!writable()) return;
    const created = () => {
      say('pf-msg', pageVisible('portfolio') ? 'Project created — it is live on the portfolio page.' : 'Project created. The portfolio page is currently hidden — turn it on under Pages.');
      $('#pf-project-form').classList.add('hidden');
      for (const id of ['pf-p-id', 'pf-p-title', 'pf-p-client', 'pf-p-summary', 'pf-p-desc', 'pf-p-tags', 'pf-p-image', 'pf-p-link']) $('#' + id).value = '';
    };
    await commit('/api/projects', { method: 'POST', body: {
      id: $('#pf-p-id').value.trim() || undefined,
      title,
      client: $('#pf-p-client').value.trim(),
      category: $('#pf-p-category').value,
      summary: $('#pf-p-summary').value.trim(),
      description: $('#pf-p-desc').value.trim(),
      tags: split($('#pf-p-tags').value),
      image_url: $('#pf-p-image').value.trim() || null,
      link: $('#pf-p-link').value.trim() || null,
    } }, created);
  });

  // add-logo quick form
  $('#pf-add-logo').addEventListener('click', async () => {
    const name = $('#pf-l-name').value.trim();
    if (!name) return say('pf-msg', 'Type a client name first.', true);
    if (!writable()) return;
    await commit('/api/logos', { method: 'POST', body: {
      name, image_url: $('#pf-l-image').value.trim() || null, link: $('#pf-l-link').value.trim() || null,
    } }, () => {
      say('pf-msg', pageVisible('portfolio') ? 'Client logo added — it is live on the portfolio page.' : 'Client logo added. The portfolio page is currently hidden — turn it on under Pages.');
      for (const id of ['pf-l-name', 'pf-l-image', 'pf-l-link']) $('#' + id).value = '';
    });
  });

  // add-testimonial form
  $('#pf-add-testimonial').addEventListener('click', () => $('#pf-t-form').classList.toggle('hidden'));
  $('#pf-t-cancel').addEventListener('click', () => $('#pf-t-form').classList.add('hidden'));
  $('#pf-t-create').addEventListener('click', async () => {
    if (!$('#pf-t-quote').value.trim() || !$('#pf-t-author').value.trim()) return say('pf-msg', 'Quote and author are required.', true);
    if (!writable()) return;
    await commit('/api/testimonials', { method: 'POST', body: {
      quote: $('#pf-t-quote').value.trim(),
      author: $('#pf-t-author').value.trim(),
      role: $('#pf-t-role').value.trim(),
      rating: Number($('#pf-t-rating').value) || 5,
    } }, () => {
      say('pf-msg', 'Testimonial created.');
      $('#pf-t-form').classList.add('hidden');
      for (const id of ['pf-t-quote', 'pf-t-author', 'pf-t-role']) $('#' + id).value = '';
    });
  });

  // ---------- services ----------
  function renderServices() {
    $('#svc-list').innerHTML = DATA.services.map(svc => `
      <div class="glass rounded-2xl p-5" data-sid="${esc(svc.id)}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="flex min-w-0 items-center gap-3">
            <span class="glow-border inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-royal/25 to-twilight/25 font-display text-xs font-bold text-white/70">${esc((svc.title || '?').slice(0, 2).toUpperCase())}</span>
            <div class="min-w-0">
              <p class="font-display text-base font-semibold text-white">${esc(svc.title)}</p>
              <p class="mt-0.5 max-w-2xl text-xs text-white/45">${esc(svc.description || '')}</p>
              <p class="mt-1 text-[10px] uppercase tracking-[0.15em] text-white/35">${esc(SERVICE_ICONS[svc.icon] || svc.icon)} · ${(svc.features || []).map(esc).join(' · ')}</p>
            </div>
          </div>
          ${tools('service', svc.id, svc.active !== false)}
        </div>
        <div class="gc-editor hidden mt-4 grid gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4 sm:grid-cols-2" data-open="service:${esc(svc.id)}">
          <div class="sm:col-span-2">${field('se-title', 'Title', svc.title)}</div>
          <div><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Icon</label><select class="se-icon h-10 w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 text-sm text-white focus:border-peri/50 focus:outline-none">${options(Object.entries(SERVICE_ICONS), svc.icon)}</select></div>
          ${field('se-link', 'Card link', svc.link, 'placeholder="/contact"')}
          <div class="sm:col-span-2"><label class="mb-1 block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40">Description</label><textarea rows="2" class="se-desc w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-peri/50 focus:outline-none">${esc(svc.description || '')}</textarea></div>
          <div class="sm:col-span-2">${field('se-features', 'Feature chips (comma-separated)', (svc.features || []).join(', '))}</div>
          <div class="sm:col-span-2">${saveButton('service:' + esc(svc.id))}</div>
        </div>
      </div>`).join('') || '<p class="text-sm text-white/45">No services yet — add the first card.</p>';
  }

  const svcTab = $('#tab-services');
  svcTab.addEventListener('click', async e => {
    const edit = e.target.closest('[data-edit]');
    if (edit) { svcTab.querySelector(`.gc-editor[data-open="${edit.dataset.edit}"]`)?.classList.toggle('hidden'); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const svc = DATA.services.find(x => x.id === del.dataset.del.split(':')[1]);
      if (!confirm(`Delete the "${svc ? svc.title : del.dataset.del}" card from the services page?`) || !writable()) return;
      await commit(`/api/services?id=${encodeURIComponent(del.dataset.del.split(':')[1])}`, { method: 'DELETE' }, () => say('svc-msg', 'Deleted. The services page updates within about a minute.'));
      return;
    }
    const save = e.target.closest('[data-save]');
    if (!save || !writable()) return;
    const id = save.dataset.save.split(':')[1];
    const card = save.closest('.glass');
    await commit(`/api/services?id=${encodeURIComponent(id)}`, { method: 'PUT', body: {
      title: val(card, 'se-title'), icon: card.querySelector('.se-icon').value, description: val(card, 'se-desc'),
      features: split(val(card, 'se-features')), link: val(card, 'se-link') || null,
    } }, () => say('svc-msg', 'Service card saved.'));
  });
  svcTab.addEventListener('change', e => {
    const box = e.target.closest('[data-toggle]');
    if (!box) return;
    if (!writable()) { e.target.checked = !e.target.checked; return; }
    const id = box.dataset.toggle.split(':')[1];
    commit(`/api/services?id=${encodeURIComponent(id)}`, { method: 'PUT', body: { active: e.target.checked } }, () => say('svc-msg', e.target.checked ? 'Card listed on the services page.' : 'Card removed from the services page.'));
  });

  $('#svc-reload').addEventListener('click', () => refresh().catch(() => {}));
  $('#svc-add').addEventListener('click', () => $('#svc-form').classList.toggle('hidden'));
  $('#svc-f-cancel').addEventListener('click', () => $('#svc-form').classList.add('hidden'));
  $('#svc-f-create').addEventListener('click', async () => {
    const title = $('#svc-f-title').value.trim();
    if (!title) return say('svc-msg', 'A title is required.', true);
    if (!writable()) return;
    await commit('/api/services', { method: 'POST', body: {
      title, icon: $('#svc-f-icon').value, description: $('#svc-f-desc').value.trim(),
      features: split($('#svc-f-features').value), link: $('#svc-f-link').value.trim() || null,
    } }, () => {
      say('svc-msg', 'Service card created — it is live on the services page within about a minute.');
      for (const id of ['svc-f-title', 'svc-f-desc', 'svc-f-features', 'svc-f-link']) $('#' + id).value = '';
      $('#svc-form').classList.add('hidden');
    });
  });

  // ---------- pages visibility ----------
  const pageVisible = key => key === 'index' || (config().pagesVisible || {})[key] !== false;

  function renderPages() {
    const vis = config().pagesVisible || {};
    $('#pages-list').innerHTML = PAGES.map(({ key, label, locked }) => `
      <label class="flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/10 bg-white/[0.03] px-5 py-4 ${locked ? 'opacity-60' : ''}">
        <span class="text-sm font-medium text-white/85">${label}${key === 'portfolio' ? '<span class="mt-0.5 block text-xs font-normal text-white/45">Hidden until you switch it on</span>' : ''}</span>
        <input type="checkbox" data-page="${key}" class="pg-vis h-5 w-5 accent-[#70a0e3]" ${vis[key] !== false ? 'checked' : ''} ${locked ? 'disabled title="The home page cannot be hidden"' : ''}>
      </label>`).join('');
  }

  $('#pages-save').addEventListener('click', async () => {
    if (!writable()) return;
    const pagesVisible = {};
    $$('.pg-vis').forEach(ch => { pagesVisible[ch.dataset.page] = ch.checked; });
    await commit('/api/config', { method: 'PUT', body: { value: { pagesVisible } } }, () => say('pages-msg', 'Saved — hidden pages redirect visitors to the home page and leave the navigation. Visitors see the change within about a minute.'));
  });

  // ---------- orders ----------
  // "2 × Rs. 1,800 = Rs. 3,600" for unit lines; a catalog-size package is
  // priced as a whole, so its size is shown instead of a multiplication
  const lineLabel = i => (i.qty > 1 && Number(i.unitPrice) * i.qty !== Number(i.total))
    ? `package of ${i.qty} items = ${fmt(i.total)}`
    : `${i.qty} × ${fmt(i.unitPrice)} = ${fmt(i.total)}`;

  function renderOrders() {
    const el = $('#order-list');
    const orders = DATA.orders;
    if (!orders.length) { el.textContent = 'No orders yet.'; return; }
    el.innerHTML = orders.map(o => {
      const enquiry = o.kind === 'contact';
      return `
      <div class="glass rounded-2xl p-5" data-oid="${esc(o.id)}">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="font-display text-base font-semibold text-white">${esc(o.customer_name)}</p>
            <p class="text-xs text-white/45">${esc(o.email)}${o.phone ? ' · ' + esc(o.phone) : ''} · ${new Date(o.created_at).toLocaleString()}</p>
          </div>
          <div class="flex items-center gap-2">
            <span class="rounded-full border border-peri/25 bg-peri/10 px-2.5 py-1 text-[10px] font-semibold text-peri">${enquiry ? 'enquiry' : 'package'}</span>
            ${enquiry ? '' : `<span class="font-display text-lg font-bold text-bio-bright tabular-nums">${fmt(o.total)}</span>`}
            <select aria-label="Order status" class="o-status rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs text-white/70 focus:outline-none">${options(ORDER_STATUSES.map(s => [s, s[0].toUpperCase() + s.slice(1)]), o.status)}</select>
          </div>
        </div>
        ${(o.items || []).length ? `<ul class="mt-3 space-y-1 text-xs text-mist/70">${o.items.map(i => `<li>• ${esc(i.name)} — ${lineLabel(i)}</li>`).join('')}</ul>` : ''}
        ${o.message ? `<p class="mt-3 rounded-xl border border-white/8 bg-white/[0.03] p-3 text-xs leading-relaxed text-mist/80">${esc(o.message)}</p>` : ''}
        ${!enquiry && o.display_currency === 'USD' ? '<p class="mt-2 text-[10px] text-white/35">Prices were shown to this customer in US dollars; the total above is in rupees.</p>' : ''}
      </div>`;
    }).join('');
  }

  $('#tab-orders').addEventListener('change', async e => {
    const sel = e.target.closest('.o-status');
    if (!sel) return;
    const id = sel.closest('[data-oid]').dataset.oid;
    const status = sel.value;
    try {
      await api(`/api/orders?id=${encodeURIComponent(id)}&status=${status}`, { method: 'PUT' });
      const order = DATA.orders.find(o => o.id === id);
      if (order) order.status = status;
      sel.classList.add('gc-saved');
      setTimeout(() => sel.classList.remove('gc-saved'), 900);
    } catch (err) {
      lastError(err.message);
      renderOrders();
    }
  });
})();
