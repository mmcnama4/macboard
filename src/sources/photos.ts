import { hash } from '../config';
/** Photo keys in the dash-photos R2 bucket (jpg, png, webp, avif). */
export async function listPhotos(bucket: R2Bucket | undefined): Promise<string[]> {
  if (!bucket) return [];
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    for (const o of page.objects) if (/\.(jpe?g|png|webp|avif)$/i.test(o.key)) keys.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && keys.length < 5000);
  return keys;
}

export async function servePhoto(bucket: R2Bucket | undefined, key: string): Promise<Response> {
  if (!bucket) return new Response('No photo bucket', { status: 404 });
  const obj = await bucket.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('cache-control', 'private, max-age=86400');
  return new Response(obj.body, { headers });
}

// ---------- Google Photos shared albums (free) ----------
// A shared album's public page lists its photos as lh3.googleusercontent.com/pw/... addresses.
// We read that page every few hours and hand the screen sized image links; no Google API or
// account access is involved, and anyone with the album link could see the same photos.

export function isAlbumUrl(u: string): boolean {
  return /^https:\/\/(photos\.app\.goo\.gl\/[A-Za-z0-9]+|photos\.google\.com\/share\/[A-Za-z0-9_-]+(\?key=[A-Za-z0-9_-]+)?)\/?$/.test(u);
}

export function extractAlbumPhotos(html: string): string[] {
  const seen = new Set<string>();
  // Entries look like ["https://lh3.googleusercontent.com/pw/AP1Gcz...",4032,3024,...]
  const re = /\["(https:\/\/lh3\.googleusercontent\.com\/pw\/[A-Za-z0-9_-]+)",(\d+),(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (parseInt(m[2], 10) < 300 || parseInt(m[3], 10) < 300) continue; // skip icons and avatars
    seen.add(m[1]);
  }
  return [...seen];
}

const ALBUM_TTL = 6 * 3600_000;

export async function listAlbumPhotos(albums: string[], kv: KVNamespace | undefined): Promise<string[]> {
  if (!albums.length) return [];
  const sig = albums.join('|');
  type Stored = { at: number; sig: string; urls: string[] };
  const stored = kv ? await kv.get<Stored>('album:' + hash(sig), 'json').catch(() => null) : null;
  if (stored && stored.sig === sig && Date.now() - stored.at < ALBUM_TTL) return stored.urls;
  try {
    const lists = await Promise.all(albums.map(async (a) => {
      const res = await fetch(a, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (macboard)', 'accept-language': 'en-US' } });
      if (!res.ok) throw new Error(`album HTTP ${res.status}`);
      const photos = extractAlbumPhotos(await res.text());
      if (!photos.length) throw new Error('album has no photos, or is no longer shared');
      return photos;
    }));
    const urls = [...new Set(lists.flat())].map((u) => u + '=w1600-h1600');
    if (kv) await kv.put('album:' + hash(sig), JSON.stringify({ at: Date.now(), sig, urls } satisfies Stored));
    return urls;
  } catch (e) {
    if (stored && stored.sig === sig) return stored.urls;
    throw e;
  }
}
