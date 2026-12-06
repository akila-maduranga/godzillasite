// Text hygiene shared by the server renderer and the browser runtime.
export const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

// only absolute http(s) URLs or site-relative paths may reach href/src
export function safeUrl(u) {
  const s = String(u == null ? '' : u).trim();
  if (/^https?:\/\//i.test(s)) return s.slice(0, 500);
  if (/^\/(?!\/)/.test(s)) return s.slice(0, 500);
  return null;
}
