// Shared helpers for functions that build absolute URLs (sitemap, SSR).
import { PAGES } from './config.js';

// Canonical origin, most specific source first.
export function siteBase(req) {
  const env = process.env.SITE_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (env) return /^https?:\/\//i.test(env) ? env.replace(/\/+$/, '') : `https://${env}`;
  const host = req && req.headers && req.headers.host;
  if (host) return `https://${host}`;
  return 'https://godzillacinegraph.vercel.app';
}

export { PAGES };
