// Input hygiene. PostgREST filters are URL query parameters, so an
// un-encoded value could smuggle extra operators (&or=, commas…). Build
// filter paths with eqNum()/eqStr() only — never interpolate raw user input.

// plain text fields: coerce, strip control characters, clamp length
export function clean(s, max = 500) {
  return String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, max);
}

// bounded integer
export function intIn(v, min, max, dflt = 0) {
  const n = Number(v);
  if (v == null || v === '' || !Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}

// safe value for href/src fields (blocks javascript:, vbscript:, data: …)
export function safeUrl(u) {
  const s = String(u == null ? '' : u).trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s.slice(0, 500);
  if (/^\/(?!\/)/.test(s)) return s.slice(0, 500); // site-relative
  return null;
}

// numeric id (identity tables) — must be a positive integer
export function eqNum(id, field = 'id') {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return null;
  return `${field}=eq.${n}`;
}

// string id (slug tables) — restricted charset AND percent-encoded
export function eqStr(id, field = 'id') {
  const s = String(id);
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(s)) return null;
  return `${field}=eq.${encodeURIComponent(s)}`;
}

// "artwork" | "Some New Service" | "Harbor Café" -> a slug for a text primary key.
// Accented letters lose their marks first (é -> e) instead of being dropped.
export const slugify = s => String(s || '').toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
