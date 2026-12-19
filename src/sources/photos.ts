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
