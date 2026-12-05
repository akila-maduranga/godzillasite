// Bundles templates/*.html into lib/ssr/templates.js for the SSR function,
// and assembles dist/ — the directory Vercel serves as static files.
//
// The HTML pages are NOT deployed as static files: every public page is
// rendered by /api/ssr, which reads the strings generated here and injects
// the store, the portfolio, the site config and page visibility. dist/ only
// carries the assets those pages need (admin.html, css, js, fonts, images…).
//
// Run:  npm run build      (also runs automatically on every Vercel deploy)
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index', 'agency', 'services', 'store', 'portfolio', 'process', 'contact'];
const SLUGS = PAGES.filter(p => p !== 'index');
const DOMAIN = 'https://godzillacinegraph.vercel.app';

export const BASE_MARK = '__GC_BASE__';
export const MARK = {
  head: '<!--GC:HEAD-->',
  shelf: '<!--GC:SHELF-->',
  services: '<!--GC:SERVICES-->',
  projects: '<!--GC:PROJECTS-->',
  logos: '<!--GC:LOGOS-->',
  testimonials: '<!--GC:TESTIMONIALS-->',
  count: cat => `<!--GC:COUNT:${cat}-->`,
};

function fail(msg) {
  console.error('build-templates: ' + msg);
  process.exit(1);
}

// Replace the inner HTML of the element with the given id. The pages are
// minified one-liners with nested divs, so find the matching closing tag by
// walking the tags and keeping a depth counter.
function replaceInner(html, id, replacement) {
  const at = html.indexOf(`id="${id}"`);
  if (at < 0) fail(`element #${id} not found`);
  const open = html.lastIndexOf('<', at);
  const tag = html.slice(open + 1).match(/^[a-z0-9]+/i);
  if (!tag) fail(`could not read tag for #${id}`);
  const name = tag[0].toLowerCase();
  const openEnd = html.indexOf('>', at) + 1;
  const re = /<!--[\s\S]*?-->|<\/?([a-z0-9]+)\b[^>]*?>/gi;
  re.lastIndex = openEnd;
  const VOID = ['img', 'input', 'br', 'hr', 'meta', 'link', 'source', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon'];
  const stack = [name]; // open elements, outermost first
  let m, closeAt = -1;
  while ((m = re.exec(html))) {
    if (m[1] === undefined) continue; // comment
    const t = m[1].toLowerCase();
    if (m[0].startsWith('</')) {
      const i = stack.lastIndexOf(t);
      if (i < 0) continue; // stray closer for a void element (</path>) — ignore
      stack.length = i;
      if (stack.length === 0) { closeAt = m.index; break; }
    } else if (!m[0].endsWith('/>') && !VOID.includes(t)) {
      stack.push(t);
    }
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

function transform(page, original) {
  let html = original;

  // 1. clean URLs: /agency.html -> /agency (old .html links redirect permanently)
  const slugAlt = SLUGS.join('|');
  html = html.replace(new RegExp('href="/(' + slugAlt + ')\\.html"', 'g'), 'href="/$1"');
  html = html.split(DOMAIN).join(BASE_MARK);
  html = html.replace(new RegExp(BASE_MARK + '/(' + slugAlt + ')\\.html', 'g'), (_, slug) => `${BASE_MARK}/${slug}`);
  if (/\.html"/.test(html.replace(/<!--[\s\S]*?-->/g, ''))) fail(`${page}: a .html link is still present`);

  // 2. the browser runtime is an ES module (shares js/gc-markup.js with the server)
  const scriptTag = '<script src="js/site.js" defer>';
  if (!html.includes(scriptTag)) fail(`${page}: site.js script tag not found`);
  html = html.replace(scriptTag, '<script type="module" src="js/site.js">');

  // 3. data-driven regions
  let icons = {};
  if (page === 'store') {
    const at = html.indexOf('id="store-shelf"');
    const openEnd = html.indexOf('>', at) + 1;
    const sample = html.slice(openEnd); // whole shelf — the 16th card sits past 60k
    icons = extractIcons(sample);
    html = replaceInner(html, 'store-shelf', MARK.shelf);
    for (const cat of ['graphic', 'logo', 'web']) {
      const re = new RegExp(`(id="store-tab-${cat}"[^>]*>[\\s\\S]*?<span class="ml-1\\.5 tabular-nums text-white/30">)\\d+(</span>)`);
      if (!re.test(html)) fail(`store: count badge for "${cat}" not found`);
      html = html.replace(re, `$1${MARK.count(cat)}$2`);
    }
  }
  if (page === 'services') {
    // the whole card grid is data-driven; keep the container, replace the children
    const at = html.indexOf('id="services-grid"');
    const openEnd = html.indexOf('>', at) + 1;
    const closeAt = html.indexOf('</div>', openEnd);
    html = html.slice(0, openEnd) + MARK.services + html.slice(closeAt);
  }
  if (page === 'portfolio') {
    html = replaceInner(html, 'project-grid', MARK.projects);
    html = replaceInner(html, 'logo-wall', MARK.logos);
    html = replaceInner(html, 'testimonial-grid', MARK.testimonials);
  }

  // 4. state + extra structured data are injected before </head>
  if (!html.includes('</head>')) fail(`${page}: </head> not found`);
  html = html.replace('</head>', `${MARK.head}</head>`);
  return { html, icons };
}

const TEMPLATES = {};
let ICONS = {};
for (const page of PAGES) {
  const original = readFileSync(join(ROOT, 'templates', `${page}.html`), 'utf8');
  const out = transform(page, original);
  TEMPLATES[page] = out.html;
  ICONS = { ...ICONS, ...out.icons };
}

const target = join(ROOT, 'lib', 'ssr', 'templates.js');
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, [
  '// GENERATED FILE — do not edit. Source: templates/*.html → scripts/build-templates.mjs',
  `export const BASE_MARK = ${JSON.stringify(BASE_MARK)};`,
  `export const MARK = ${JSON.stringify(MARK)};`,
  `export const MARK_COUNT = ${JSON.stringify(Object.fromEntries(['graphic', 'logo', 'web'].map(c => [c, MARK.count(c)])))};`,
  `export const ICONS = ${JSON.stringify(ICONS)};`,
  `export const TEMPLATES = ${JSON.stringify(TEMPLATES)};`,
  '',
].join('\n'));
console.log(`build-templates: ${PAGES.length} pages, ${Object.keys(ICONS).length} icons → lib/ssr/templates.js`);

// ---- dist/: the static output Vercel serves (vercel.json#outputDirectory) ----
// When a project has a build command, Vercel deploys only the output directory
// (plus the api/ functions), so every public asset must be copied into it.
const DIST = join(ROOT, 'dist');
rmSync(DIST, { recursive: true, force: true });
mkdirSync(DIST, { recursive: true });
const STATIC = ['admin.html', 'css', 'fonts', 'humans.txt', 'images', 'js', 'robots.txt'];
for (const item of STATIC) {
  const from = join(ROOT, item);
  if (!existsSync(from)) fail(`static asset missing: ${item}`);
  cpSync(from, join(DIST, item), { recursive: true });
}
const distFiles = (() => {
  let n = 0;
  const walk = d => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(join(d, e.name)); else n++; } };
  walk(DIST);
  return n;
})();
console.log(`build-templates: ${STATIC.length} assets, ${distFiles} files → dist/`);
