// Environment access in one place. Values are read when they are used, not
// when the module loads, so the local dev server can set them at start-up.

const get = name => (process.env[name] || '').trim();

// which required variables are present — reported to the admin panel as
// booleans only; the values themselves never leave the server
export function envStatus() {
  return {
    supabaseUrl: Boolean(get('SUPABASE_URL')),
    anonKey: Boolean(get('SUPABASE_ANON_KEY')),
    serviceRoleKey: Boolean(get('SUPABASE_SERVICE_ROLE_KEY')),
    adminPassword: Boolean(get('ADMIN_PASSWORD')),
  };
}

export const missingEnv = () => Object.entries(envStatus()).filter(([, ok]) => !ok).map(([k]) => k);

// Canonical origin for absolute URLs (sitemap, structured data), most
// specific source first.
export function siteBase(req) {
  const env = get('SITE_URL') || get('VERCEL_PROJECT_PRODUCTION_URL');
  if (env) return /^https?:\/\//i.test(env) ? env.replace(/\/+$/, '') : `https://${env}`;
  const host = req && req.headers && req.headers.host;
  if (host) return `https://${host}`;
  return 'https://godzillacinegraph.vercel.app';
}
