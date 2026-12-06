// Build: turns the page templates, the seed data and the browser scripts into
// what the deploy needs.
//
//   server/layouts.generated.js  — each templates/*.html compiled once into
//                                  literal text + dynamic tokens, so rendering
//                                  a page is a string join with no regex work
//   server/seed-data.generated.js — the seed catalogue, served when the
//                                  database is unreachable
//   dist/                       — static files Vercel serves: admin.html,
//                                  css, fonts, images and content-hashed
//                                  browser bundles (immutable, cache forever)
//
// Run:  npm run build      (runs automatically on every Vercel deploy)
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGE_KEYS, PAGES, PRODUCT_CATEGORIES, SITE } from '../shared/catalog.js';
import { bundle } from './bundle.mjs';
import { readSeed } from './seed-parse.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOMAIN = SITE.domain;
const BASE_MARK = '__GC_BASE__';
const HEAD = '<!--GC:H-->';   // the head slot: compiled to token 'H'
const SCRIPT_TAG = '<script src="js/site.js" defer>';

function fail(msg) {
  console.error('build: ' + msg);
  process.exit(1);
}

const hash = text => createHash('sha1').update(text).digest('hex').slice(0, 10);

// Replace the inner HTML of the element with the given id. The pages are
// minified one-liners with nested divs, so find the matching closing tag by
// walking the tags and keeping a depth counter.
function replaceInner(html, id, replacement) {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) fail(`element #${id} not found`);
  const open = html.lastIndexOf('<', at);
  const tag = html.slice(open + 1).match(/^[a-z0-9]+/i);
  if (!tag) fail(`could not read tag for #${id}`);
  const openEnd = html.indexOf('>', at) + 1;
  const re = /<!--[\s\S]*?-->|<\/?([a-z0-9]+)\b[^>]*?>/gi;
  re.lastIndex = openEnd;
  const VOID = ['img', 'input', 'br', 'hr', 'meta', 'link', 'source', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon'];
  const stack = [tag[0].toLowerCase()];
  let m, closeAt = -1;
  while ((m = re.exec(html))) {
    if (m[1] === undefined) continue; // comment
    const t = m[1].toLowerCase();
    if (m[0].startsWith('</')) {
      const i = stack.lastIndexOf(t);
      if (i < 0) continue; // stray closer of a void element
      stack.length = i;
      if (!stack.length) { closeAt = m.index; break; }
    } else if (!m[0].endsWith('/>') && !VOID.includes(t)) stack.push(t);
  }
  if (closeAt < 0) fail(`closing tag for #${id} not found`);
  return html.slice(0, openEnd) + replacement + html.slice(closeAt);
}

// lucide icons used on the store cards, taken from the original static shelf
function extractIcons(shelfHtml) {
  const icons = {};
  const re = /<svg\b[^>]*class="[^"]*lucide-([a-z0-9-]+)[^"]*"[^>]*>[\s\S]*?<\/svg>/g;
  let m;
  while ((m = re.exec(shelfHtml))) if (!icons[m[1]]) icons[m[1]] = m[0];
  return icons;
}

// ---- step 1: browser bundles (content-hashed file names) ----
// core.js runs on every page; the store bundle adds the cart and the
// checkout; admin.js only inside the admin panel.
const DIST = join(ROOT, 'dist');
rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'js'), { recursive: true });
mkdirSync(join(DIST, 'css'), { recursive: true });

const JS_ENTRIES = [['js/core.js', 'core'], ['js/store-entry.js', 'store'], ['js/admin.js', 'admin']];
const jsFiles = {};
for (const [entry, name] of JS_ENTRIES) {
  if (!existsSync(join(ROOT, entry))) fail(`browser script missing: ${entry}`);
  const code = bundle(join(ROOT, entry)).replace(/\n{3,}/g, '\n\n').trim() + '\n';
  jsFiles[name] = `js/${name}.${hash(code)}.js`;
  writeFileSync(join(DIST, jsFiles[name]), code);
}
const cssSource = readFileSync(join(ROOT, 'css', 'gc-overrides.css'), 'utf8');
const cssFile = `css/gc-overrides.${hash(cssSource)}.css`;
writeFileSync(join(DIST, cssFile), cssSource);
const moduleTag = file => `<script type="module" src="${file}"></script>`;

// ---- step 2: template -> slot-filled HTML ----
// one letter per slot — the letter is the token the renderer switches on
const SLOT = { filters: '<!--GC:F-->', shelf: '<!--GC:S-->', services: '<!--GC:V-->', projects: '<!--GC:P-->', logos: '<!--GC:G-->', testimonials: '<!--GC:T-->' };
const countMark = cat => `<!--GC:N:${cat}-->`;

function prepare(page, original) {
  let html = original.replace('css/gc-overrides.css', cssFile);

  // clean URLs: /agency.html -> /agency (old .html links redirect permanently)
  const slugs = PAGE_KEYS.filter(p => p !== 'index').join('|');
  html = html.replace(new RegExp('href="/(' + slugs + ')\\.html"', 'g'), 'href="/$1"');
  html = html.split(DOMAIN).join(BASE_MARK);
  html = html.replace(new RegExp(BASE_MARK + '/(' + slugs + ')\\.html', 'g'), (_, slug) => `${BASE_MARK}/${slug}`);
  if (/\.html"/.test(html.replace(/<!--[\s\S]*?-->/g, ''))) fail(`${page}: a .html link is still present`);
  if (!html.includes(SCRIPT_TAG)) fail(`${page}: site.js script tag not found`);
  html = html.replace(SCRIPT_TAG, moduleTag(page === 'store' ? jsFiles.store : jsFiles.core));

  let icons = {};
  if (page === 'store') {
    const at = html.indexOf('id="store-shelf"');
    icons = extractIcons(html.slice(html.indexOf('>', at) + 1));
    html = replaceInner(html, 'store-shelf', SLOT.shelf);
    for (const cat of Object.keys(PRODUCT_CATEGORIES)) {
      const re = new RegExp(`(id="store-tab-${cat}"[^>]*>[\\s\\S]*?<span class="ml-1\\.5 tabular-nums text-white/30">)\\d+(</span>)`);
      if (!re.test(html)) fail(`store: count badge for "${cat}" not found`);
      html = html.replace(re, `$1${countMark(cat)}$2`);
    }
    // the "All services" badge has its own class (text-white/75); 'all'
    // counts every plain product — bundles sit in their own shelf, not in the tabs
    const allRe = /(id="store-tab-all"[^>]*>[\s\S]*?<span class="ml-1\.5 tabular-nums text-white\/75">)\d+(<\/span>)/;
    if (!allRe.test(html)) fail('store: count badge for "all" not found');
    html = html.replace(allRe, `$1${countMark('all')}$2`);
  }
  if (page === 'services') {
    // the whole card grid is data-driven; keep the container, replace the children
    const at = html.indexOf('id="services-grid"');
    const openEnd = html.indexOf('>', at) + 1;
    html = html.slice(0, openEnd) + SLOT.services + html.slice(html.indexOf('</div>', openEnd));
  }
  if (page === 'portfolio') {
    html = replaceInner(html, 'portfolio-filter', SLOT.filters);
    html = replaceInner(html, 'project-grid', SLOT.projects);
    html = replaceInner(html, 'logo-wall', SLOT.logos);
    html = replaceInner(html, 'testimonial-grid', SLOT.testimonials);
  }
  // the rule that hides links to switched-off pages must apply before any stylesheet loads
  if (!html.includes('</head>')) fail(`${page}: </head> not found`);
  html = html.replace('</head>', `${HEAD}<style>.gc-page-hidden{display:none!important}</style></head>`);
  return { html, icons };
}

// ---- step 3: slot-filled HTML -> literal chunks + tokens ----
// A token is a short string ('B' = site base, 'H' = head slot, 'C:<field>' =
// a contact detail, 'N:<category>' = a tab count) or an object
// { link: [pageKey, tag, tagWithHiddenClass] } for a link to a page the
// admin can switch off.
const PATH_PAGE = new Map(PAGES.map(p => [p.path, p.key]));
const CONTACT_TOKENS = [
  [SITE.contactEmail, 'email'],
  ['+' + SITE.contactPhone.replace(/\D/g, ''), 'tel'],
  [SITE.contactPhone, 'phone'],
  [SITE.whatsapp, 'whatsapp'],
];
const TOKEN_RE = new RegExp([
  BASE_MARK,
  '<!--GC:([A-Z]+)(?::([a-z]+))?-->',
  '<script type="application/ld\\+json">[\\s\\S]*?</script>',
  ...CONTACT_TOKENS.map(([text]) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')),
  '<a\\b[^>]*>',
].join('|'), 'g');

function withClass(tag, cls) {
  const m = tag.match(/\sclass="([^"]*)"/);
  if (!m) return tag.replace(/^<([a-z0-9]+)/i, `<$1 class="${cls}"`);
  if (m[1].split(/\s+/).includes(cls)) return tag;
  return tag.replace(m[0], ` class="${m[1]} ${cls}"`);
}

// Contact details inside a link tag (<a href="mailto:…">, tel:, WhatsApp)
const CONTACT_RE = new RegExp(CONTACT_TOKENS.map(([text]) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|'), 'g');
function splitContacts(tag) {
  const parts = [];
  let last = 0, m;
  CONTACT_RE.lastIndex = 0;
  while ((m = CONTACT_RE.exec(tag))) {
    parts.push(tag.slice(last, m.index), 'C:' + CONTACT_TOKENS.find(([text]) => text === m[0])[1]);
    last = m.index + m[0].length;
  }
  return parts.length ? (parts.push(tag.slice(last)), parts) : null;
}

function compile(html) {
  const s = [], t = [];
  let last = 0, ld = null, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(html))) {
    s.push(html.slice(last, m.index));
    last = m.index + m[0].length;
    const hit = m[0];
    if (hit === BASE_MARK) t.push('B');
    else if (hit.startsWith('<!--GC:')) t.push(m[2] ? `${m[1]}:${m[2]}` : m[1]);
    else if (hit.startsWith('<script')) {
      try { ld = JSON.parse(hit.slice(hit.indexOf('>') + 1, -9)); } catch { ld = null; }
      t.push('J');
    } else if (hit.startsWith('<a')) {
      const key = PATH_PAGE.get((hit.match(/href="([^"]*)"/) || [])[1]);
      // { link: [pageKey, tag, tagWithHiddenClass] } for a link to a page the
      // admin can switch off; { tag: [literal | 'C:<field>'…] } for a link
      // whose address holds a contact detail
      if (key) t.push({ link: [key, hit, withClass(hit, 'gc-page-hidden')] });
      else { const tag = splitContacts(hit); t.push(tag ? { tag } : hit); }
    } else t.push('C:' + CONTACT_TOKENS.find(([text]) => text === hit)[1]);
  }
  s.push(html.slice(last));
  return { s, t, ld };
}

const LAYOUTS = {};
let ICONS = {};
for (const page of PAGE_KEYS) {
  const { html, icons } = prepare(page, readFileSync(join(ROOT, 'templates', `${page}.html`), 'utf8'));
  ICONS = { ...ICONS, ...icons };
  const layout = compile(html);
  // every dynamic region the renderer fills must exist exactly once
  const needed = ['H', ...(page === 'store' ? ['S', 'N:all', 'N:graphic', 'N:logo', 'N:web'] : []), ...(page === 'services' ? ['V'] : []), ...(page === 'portfolio' ? ['F', 'P', 'G', 'T'] : [])];
  for (const slot of needed) {
    if (layout.t.filter(x => x === slot).length !== 1) fail(`${page}: slot ${slot} must appear exactly once`);
  }
  if (!layout.ld) fail(`${page}: structured data block not found or not valid JSON`);
  LAYOUTS[page] = layout;
}

const generated = (name, lines) => writeFileSync(join(ROOT, 'server', name), lines.join('\n') + '\n');
generated('layouts.generated.js', [
  '// GENERATED FILE — do not edit. Source: templates/*.html → scripts/build.mjs',
  `export const ICONS = ${JSON.stringify(ICONS)};`,
  `export const LAYOUTS = ${JSON.stringify(LAYOUTS)};`,
]);

// ---- step 4: the seed catalogue bundled into the deploy ----
const seed = readSeed();
const strip = (rows, keep) => rows.map(r => Object.fromEntries(keep.map(k => [k, r[k]])));
generated('seed-data.generated.js', [
  '// GENERATED FILE — do not edit. Source: supabase/seed.sql → scripts/build.mjs',
  '// Served to visitors whenever the database cannot be reached.',
  'export const SEED_DATA = ' + JSON.stringify({
    products: strip(seed.products, ['id', 'category', 'name', 'tagline', 'note', 'icon', 'pricing', 'active']),
    services: strip(seed.services, ['id', 'icon', 'title', 'description', 'features', 'link', 'active']),
    portfolio_projects: strip(seed.portfolio_projects, ['id', 'title', 'client', 'category', 'summary', 'description', 'image_url', 'link', 'tags', 'active']),
    client_logos: strip(seed.client_logos, ['id', 'name', 'image_url', 'link', 'active']),
    testimonials: strip(seed.testimonials, ['id', 'quote', 'author', 'role', 'rating', 'active']),
  }) + ';',
]);

// ---- step 5: dist/ — the static output Vercel serves ----
// When a project has a build command, Vercel deploys only the output
// directory (plus the api/ functions), so every public asset is copied here.
for (const item of ['fonts', 'images', 'robots.txt', 'humans.txt']) {
  if (!existsSync(join(ROOT, item))) fail(`static asset missing: ${item}`);
  cpSync(join(ROOT, item), join(DIST, item), { recursive: true });
}
for (const name of readdirSync(join(ROOT, 'css'))) if (name !== 'gc-overrides.css') cpSync(join(ROOT, 'css', name), join(DIST, 'css', name));

// the admin panel keeps its own markup; only its asset references are rewritten
const adminSource = readFileSync(join(ROOT, 'admin.html'), 'utf8');
if (!adminSource.includes('css/gc-overrides.css') || !adminSource.includes('src="js/admin.js"')) fail('admin.html: stylesheet or script reference not found');
writeFileSync(join(DIST, 'admin.html'), adminSource
  .replace('css/gc-overrides.css', cssFile)
  .replace(/<script src="js\/admin\.js" defer><\/script>/, moduleTag(jsFiles.admin)));

let fileCount = 0;
(function walk(dir) { for (const e of readdirSync(dir, { withFileTypes: true })) e.isDirectory() ? walk(join(dir, e.name)) : fileCount++; })(DIST);
console.log(`build: ${PAGE_KEYS.length} page layouts compiled, ${Object.keys(ICONS).length} card icons`);
console.log(`build: ${Object.values(jsFiles).join(', ')}, ${cssFile}`);
console.log(`build: ${fileCount} files → dist/`);

