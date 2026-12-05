// Input hygiene. PostgREST filters are URL query params, so an un-encoded
// value could smuggle extra operators (&or=, commas…). Build filter paths with
// eqNum()/eqStr() only — never interpolate raw user input.

class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; this.expose = true; }
}

// numeric id (autoincrement tables) — must be a positive integer
export function eqNum(id, field = 'id') {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new InputError('invalid id');
  return `${field}=eq.${n}`;
}

// string id (slug tables) — restricted charset AND percent-encoded
export function eqStr(id, field = 'id') {
  const s = String(id);
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(s)) throw new InputError('invalid id');
  return `${field}=eq.${encodeURIComponent(s)}`;
}

// limit for query strings — clamp to a sane positive integer
export function qLimit(raw, max = 200, dflt = 100) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return dflt;
  return Math.min(max, n);
}

// safe URL for href/src fields (blocks javascript:, vbscript:, data: …)
export function safeUrl(u) {
  const s = String(u == null ? '' : u).trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s.slice(0, 500);
  if (/^\/(?!\/)/.test(s)) return s.slice(0, 500); // site-relative
  return null;
}

// plain text fields: coerce, strip control chars, clamp length
export function clean(s, max = 500) {
  return String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, max);
}

// bounded integer
export function intIn(v, min, max, dflt = 0) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export { InputError };
