/** Cache a JSON-able result at the edge for ttlSeconds. */
export async function cached<T>(key: string, ttlSeconds: number, fn: () => Promise<T>): Promise<T> {
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const req = new Request(`https://cache.internal/${encodeURIComponent(key)}`);
  if (cache) {
    const hit = await cache.match(req);
    if (hit) return (await hit.json()) as T;
  }
  const value = await fn();
  if (cache) {
    await cache.put(req, new Response(JSON.stringify(value), {
      headers: { 'content-type': 'application/json', 'cache-control': `max-age=${ttlSeconds}` }
    }));
  }
  return value;
}

/** YYYY-MM-DD for an instant, in a given time zone. */
const dateFormats = new Map<string, Intl.DateTimeFormat>();
export function localDate(d: Date, tz: string): string {
  // Building a formatter is slow; calendars call this thousands of times.
  let f = dateFormats.get(tz);
  if (!f) dateFormats.set(tz, f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }));
  return f.format(d);
}

/** Whole days from date a to date b (both YYYY-MM-DD). */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

export function addDays(date: string, n: number): string {
  const d = new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000);
  return d.toISOString().slice(0, 10);
}

export function weekday(date: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(new Date(date + 'T00:00:00Z'));
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...(init.headers || {}) }
  });
}
