// Site configuration: defaults, whitelist for admin updates and page visibility.
import { supa } from './db.js';
import { clean, safeUrl, intIn } from './inputs.js';

export const PAGE_KEYS = ['index', 'agency', 'services', 'store', 'portfolio', 'process', 'contact'];

// key -> [path, menu label]
export const PAGES = [
  ['index', '/', 'Home'],
  ['agency', '/agency', 'Agency'],
  ['services', '/services', 'Services'],
  ['store', '/store', 'Store'],
  ['portfolio', '/portfolio', 'Portfolio'],
  ['process', '/process', 'Process'],
  ['contact', '/contact', 'Contact'],
];

// Safe defaults used whenever the database has no answer. The portfolio is
// OFF here on purpose: it stays hidden until the admin turns it on in
// admin.html → Pages. Every other page is visible.
export const DEFAULTS = {
  currency: 'LKR',
  currencySymbol: 'Rs.',
  packageMinQty: 2,
  contactEmail: 'godzillagraphic7323@gmail.com',
  contactPhone: '+94 77 423 2772',
  whatsapp: 'https://wa.link/4urkaw',
  storeOpen: true,
  usdRate: 305,
  pagesVisible: {
    index: true, agency: true, services: true, store: true,
    portfolio: false, process: true, contact: true,
  },
};

// whitelist + coerce a config object from any (untrusted) input
export function sanitizeConfig(v) {
  v = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const out = {};
  if (v.contactEmail !== undefined) out.contactEmail = clean(v.contactEmail, 120);
  if (v.contactPhone !== undefined) out.contactPhone = clean(v.contactPhone, 40);
  if (v.whatsapp !== undefined) out.whatsapp = safeUrl(v.whatsapp) || DEFAULTS.whatsapp;
  if (v.currencySymbol !== undefined) out.currencySymbol = clean(v.currencySymbol, 8) || 'Rs.';
  if (v.currency !== undefined) out.currency = clean(v.currency, 8) || 'LKR';
  if (v.packageMinQty !== undefined) out.packageMinQty = intIn(v.packageMinQty, 2, 50, 2);
  if (v.usdRate !== undefined) out.usdRate = intIn(v.usdRate, 1, 100000, 305);
  if (v.storeOpen !== undefined) out.storeOpen = v.storeOpen !== false;
  if (v.pagesVisible && typeof v.pagesVisible === 'object' && !Array.isArray(v.pagesVisible)) {
    const pv = {};
    // the home page can never be hidden (it is the destination of the redirects)
    for (const k of PAGE_KEYS) if (v.pagesVisible[k] !== undefined) pv[k] = k === 'index' ? true : v.pagesVisible[k] !== false;
    out.pagesVisible = pv;
  }
  return out;
}

// full config with defaults filled in
export function withDefaults(value) {
  const merged = { ...DEFAULTS, ...sanitizeConfig(value) };
  merged.pagesVisible = { ...DEFAULTS.pagesVisible, ...(merged.pagesVisible || {}), index: true };
  return merged;
}

export function hiddenPages(cfg) {
  return PAGE_KEYS.filter(k => !cfg.pagesVisible || cfg.pagesVisible[k] === false);
}

// read the stored config; resolves to DEFAULTS when the database is unreachable
export async function loadConfig() {
  try {
    const rows = await supa('site_config?key=eq.site');
    return withDefaults(rows && rows[0] && rows[0].value);
  } catch {
    return withDefaults(null);
  }
}
