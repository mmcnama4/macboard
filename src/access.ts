/**
 * Verifies the Cloudflare Access token on admin requests.
 * Access sits in front of dash.mcnamaras.net and signs every request it lets through;
 * checking the signature here means the admin API is safe even if Access were misconfigured.
 */
interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }

let certCache: { at: number; keys: Jwk[] } | null = null;

async function certs(teamDomain: string): Promise<Jwk[]> {
  if (certCache && Date.now() - certCache.at < 3600_000) return certCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs HTTP ${res.status}`);
  const j = await res.json() as { keys: Jwk[] };
  certCache = { at: Date.now(), keys: j.keys };
  return j.keys;
}

function b64urlToBytes(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** Returns the signed-in email, or null if the request isn't a valid Access request. */
export async function accessEmail(req: Request, teamDomain: string, aud: string): Promise<string | null> {
  const token = req.headers.get('cf-access-jwt-assertion')
    || (req.headers.get('cookie') || '').match(/(?:^|;\s*)CF_Authorization=([^;]+)/)?.[1];
  if (!token) return null;
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) return null;
  try {
    const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
    const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
    const jwk = (await certs(teamDomain)).find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', { ...jwk, alg: 'RS256', ext: true } as JsonWebKey,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(sig), new TextEncoder().encode(`${h}.${p}`));
    if (!ok) return null;
    const auds: string[] = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!auds.includes(aud)) return null;
    if (payload.exp && payload.exp * 1000 < Date.now()) return null;
    if (payload.iss && payload.iss !== `https://${teamDomain}`) return null;
    return payload.email || payload.common_name || 'service';
  } catch {
    return null;
  }
}
