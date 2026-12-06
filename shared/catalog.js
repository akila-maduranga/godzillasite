/* The single source of truth for the site's fixed vocabulary.
   Everything that must agree — the API validators, the server renderer, the
   admin panel's dropdowns and the public pages' filters — imports from this
   file, so a category can no longer exist in one place and be missing in
   another. Plain data and pure functions only: this module runs in the
   browser as well as in the serverless functions. */

export const SITE = {
  name: 'Godzilla Cinegraph',
  domain: 'https://godzillacinegraph.vercel.app',
  contactEmail: 'godzillagraphic7323@gmail.com',
  contactPhone: '+94 77 423 2772',
  whatsapp: 'https://wa.link/4urkaw',
};

// key -> [path, menu label]. `hiddenByDefault` pages stay off until the
// admin switches them on; the home page can never be hidden.
export const PAGES = [
  { key: 'index', path: '/', label: 'Home', hiddenByDefault: false, locked: true },
  { key: 'agency', path: '/agency', label: 'Agency' },
  { key: 'services', path: '/services', label: 'Services' },
  { key: 'store', path: '/store', label: 'Store' },
  { key: 'portfolio', path: '/portfolio', label: 'Portfolio', hiddenByDefault: true },
  { key: 'process', path: '/process', label: 'Process' },
  { key: 'contact', path: '/contact', label: 'Contact' },
];

export const PAGE_KEYS = PAGES.map(p => p.key);
export const isPage = key => PAGE_KEYS.includes(key);
// 'index' | '/' | '' | 'Store.HTML' -> page key, or null for anything else
export function pageKey(raw) {
  let s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\.html$/, '').replace(/^\/+|\/+\/$/, '');
  s = s.replace(/^\/+|\/+$/g, '');
  if (s === '' || s === 'index') s = 'index';
  return isPage(s) ? s : null;
}

// Store tabs. The products table enforces the same list (schema.sql).
export const PRODUCT_CATEGORIES = { graphic: 'Graphic Design', logo: 'Logo Design', web: 'Web Management' };

// Portfolio categories. `label` is printed on a project card, `short` on
// the filter pill above the grid.
export const PROJECT_CATEGORIES = {
  graphic: { label: 'Graphic Design', short: 'Graphic Design' },
  logo: { label: 'Logo Design', short: 'Logos & Identity' },
  web: { label: 'Web Management', short: 'Web' },
  social: { label: 'Social Media Management', short: 'Social Media' },
  content: { label: 'Content Creation', short: 'Content Creation' },
  branding: { label: 'Branding & Identity', short: 'Branding' },
  video: { label: 'Video & Motion', short: 'Video & Motion' },
  marketing: { label: 'Ads & Marketing', short: 'Ads & Marketing' },
  other: { label: 'Other', short: 'Other' },
};

export const ORDER_STATUSES = ['new', 'contacted', 'won', 'archived'];

export const PRICING_KINDS = ['flat', 'unit', 'tiered'];

// Pricing kind for bundles & offers. A bundle is a fixed set of products sold
// together at one price; its `pricing` is { kind: 'bundle', standard, items }.
export const BUNDLE_KIND = 'bundle';

// The lucide icons an admin can pick for a service card.
export const SERVICE_ICONS = {
  compass: 'Compass (strategy)',
  clapperboard: 'Clapperboard (content)',
  film: 'Film (video)',
  camera: 'Camera (videography)',
  megaphone: 'Megaphone (marketing)',
  users: 'Users (community)',
};

// Site configuration defaults, used whenever the database has no value.
export const DEFAULT_CONFIG = {
  currency: 'LKR',
  currencySymbol: 'Rs.',
  packageMinQty: 2,
  contactEmail: SITE.contactEmail,
  contactPhone: SITE.contactPhone,
  whatsapp: SITE.whatsapp,
  storeOpen: true,
  usdRate: 305,
  pagesVisible: Object.fromEntries(PAGES.map(p => [p.key, !p.hiddenByDefault])),
};
