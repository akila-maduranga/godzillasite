// Site configuration: defaults, the whitelist for admin updates and page visibility.
import { DEFAULT_CONFIG, PAGES, PAGE_KEYS, SITE } from '../shared/catalog.js';
import { clean, intIn, safeUrl } from './inputs.js';

export { PAGES, PAGE_KEYS };

// whitelist + coerce a config object from any (untrusted) input
export function sanitizeConfig(v) {
  v = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const out = {};
  if (v.contactEmail !== undefined) out.contactEmail = clean(v.contactEmail, 120).trim();
  if (v.contactPhone !== undefined) out.contactPhone = clean(v.contactPhone, 40).trim();
  if (v.whatsapp !== undefined) out.whatsapp = safeUrl(v.whatsapp) || DEFAULT_CONFIG.whatsapp;
  if (v.currencySymbol !== undefined) out.currencySymbol = clean(v.currencySymbol, 8) || DEFAULT_CONFIG.currencySymbol;
  if (v.currency !== undefined) out.currency = clean(v.currency, 8) || DEFAULT_CONFIG.currency;
  if (v.packageMinQty !== undefined) out.packageMinQty = intIn(v.packageMinQty, 2, 50, DEFAULT_CONFIG.packageMinQty);
  if (v.usdRate !== undefined) out.usdRate = intIn(v.usdRate, 1, 100000, DEFAULT_CONFIG.usdRate);
  if (v.storeOpen !== undefined) out.storeOpen = v.storeOpen !== false;
  if (v.pagesVisible && typeof v.pagesVisible === 'object' && !Array.isArray(v.pagesVisible)) {
    const pages = {};
    // the home page can never be hidden (it is the destination of the redirects)
    for (const k of PAGE_KEYS) if (v.pagesVisible[k] !== undefined) pages[k] = k === 'index' ? true : v.pagesVisible[k] !== false;
    out.pagesVisible = pages;
  }
  return out;
}

// full config with defaults filled in
export function withDefaults(value) {
  const merged = { ...DEFAULT_CONFIG, ...sanitizeConfig(value) };
  merged.pagesVisible = { ...DEFAULT_CONFIG.pagesVisible, ...(merged.pagesVisible || {}), index: true };
  for (const k of PAGE_KEYS) if (typeof merged.pagesVisible[k] !== 'boolean') merged.pagesVisible[k] = !PAGES.find(p => p.key === k).hiddenByDefault;
  merged.contactEmail ||= SITE.contactEmail;
  merged.contactPhone ||= SITE.contactPhone;
  merged.whatsapp ||= SITE.whatsapp;
  return merged;
}

export const hiddenPages = cfg => PAGE_KEYS.filter(k => !cfg.pagesVisible || cfg.pagesVisible[k] === false);
