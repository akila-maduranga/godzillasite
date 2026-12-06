// Small in-memory caches for the serverless functions. A function instance
// handles many requests between cold starts, so data that every visitor
// needs (the public catalogue) is fetched from the database at most once per
// TTL instead of once per request.
//
//   createSnapshot()  — TTL cache with stale-while-revalidate and a
//                       last-good value that survives database outages
//   createLRU()       — bounded key/value cache for rendered pages

export function createSnapshot({ load, fallback, ttlMs = 30_000, now = Date.now }) {
  let current = null;      // last value handed out
  let freshUntil = 0;      // it is considered fresh until this time
  let inflight = null;     // a refresh that is running in the background
  let mustReload = false;  // invalidated: the next read waits for the database
  let rev = 0;             // bumped whenever `current` changes

  async function refresh() {
    try {
      const value = await load();
      current = { ...value, source: 'db', degraded: false, at: now() };
      freshUntil = now() + ttlMs;
      mustReload = false;
    } catch (e) {
      if (current) {
        // keep serving what we last read from the database
        current = { ...current, degraded: true };
        freshUntil = now() + Math.min(ttlMs, 5_000); // retry soon, but do not hammer a dead database
      } else {
        current = { ...fallback(), source: 'seed', degraded: true, at: now() };
        freshUntil = now() + 5_000;
      }
      mustReload = false;
    }
    rev += 1;
    return current;
  }

  return {
    // Resolves with the snapshot. Waits for the database only when there is
    // nothing to serve yet or after invalidate(); otherwise a stale value is
    // returned at once and refreshed in the background.
    async get() {
      const wait = !current || mustReload;
      if (!wait && now() < freshUntil) return current;
      if (!inflight) inflight = refresh().finally(() => { inflight = null; });
      if (wait) await inflight;
      return current;
    },
    // current value without touching the database (null before the first get)
    peek() { return current; },
    // called after an admin write: the next read must see the new data
    invalidate() { mustReload = true; freshUntil = 0; },
    get revision() { return rev; },
  };
}

// Classic LRU: get() moves the entry to the front, set() evicts from the back.
export function createLRU(limit = 64) {
  const map = new Map();
  return {
    get(key) {
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return value;
    },
    set(key, value) {
      map.delete(key);
      map.set(key, value);
      while (map.size > limit) map.delete(map.keys().next().value);
    },
    clear() { map.clear(); },
    get size() { return map.size; },
  };
}
