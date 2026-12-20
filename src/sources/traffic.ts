import type { Place, Trip } from '../types';
import { hash } from '../config';

/**
 * Drive times from home with live traffic, via Google's Routes API (needs GOOGLE_MAPS_KEY).
 * ratio = time with traffic / time without, used to color each trip.
 *
 * Every lookup is a billable Routes request, so results are shared by all screens (KV) and
 * refreshed every 20 minutes at weekday rush hours and hourly otherwise. That is about
 * 30 refreshes a day x 4 places, roughly 3,800 requests a month.
 */
export function tripMaxAgeMinutes(now: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(now);
  const hour = parseInt(parts.find((p) => p.type === 'hour')!.value, 10);
  const day = parts.find((p) => p.type === 'weekday')!.value;
  const weekday = !['Sat', 'Sun'].includes(day);
  const rush = (hour >= 6 && hour < 9) || (hour >= 15 && hour < 19);
  return weekday && rush ? 20 : 60;
}

async function lookup(p: Place, home: string, key: string): Promise<Trip> {
  const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': key,
      'x-goog-fieldmask': 'routes.duration,routes.staticDuration,routes.legs.startLocation,routes.legs.endLocation'
    },
    body: JSON.stringify({
      origin: { address: home },
      destination: { address: p.destination },
      travelMode: 'DRIVE',
      routingPreference: 'TRAFFIC_AWARE'
    })
  });
  if (!res.ok) throw new Error(`traffic ${p.label} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json() as any;
  const r = j.routes?.[0];
  const secs = parseInt(r?.duration || '0', 10);
  const base = parseInt(r?.staticDuration || r?.duration || '1', 10);
  const leg = r?.legs?.[0];
  const ll = (x: any) => (x?.latLng ? { lat: x.latLng.latitude, lng: x.latLng.longitude } : undefined);
  return { label: p.label, minutes: Math.round(secs / 60), ratio: base ? secs / base : 1, to: ll(leg?.endLocation), from: ll(leg?.startLocation) };
}

type Stored = { at: number; sig: string; trips: Trip[] };
export type LatLng = { lat: number; lng: number };

const sigOf = (places: Place[], home: string) => home + '|' + places.map((p) => p.label + '=' + p.destination).join('|');

/** Home and place coordinates from the last lookup, kept for the map even overnight. */
export async function placePoints(places: Place[], home: string | undefined, kv: KVNamespace | undefined): Promise<LatLng[] | null> {
  if (!home || !kv || !places.length) return null;
  return kv.get<LatLng[]>('geo:' + hash(sigOf(places, home)), 'json').catch(() => null);
}

export async function fetchTrips(
  places: Place[], home: string | undefined, key: string | undefined,
  kv: KVNamespace | undefined, timezone: string, now = new Date()
): Promise<Trip[]> {
  if (!home || !key || !places.length) return [];
  const sig = sigOf(places, home);
  const maxAge = tripMaxAgeMinutes(now, timezone) * 60_000;
  const stored = kv ? await kv.get<Stored>('trips:' + hash(sig), 'json').catch(() => null) : null;
  if (stored && stored.sig === sig && now.getTime() - stored.at < maxAge) return stored.trips;
  try {
    const trips = await Promise.all(places.map((p) => lookup(p, home, key)));
    if (kv) {
      await kv.put('trips:' + hash(sig), JSON.stringify({ at: now.getTime(), sig, trips } satisfies Stored));
      const pts = [trips.find((t) => t.from)?.from, ...trips.map((t) => t.to)].filter((x): x is LatLng => !!x);
      if (pts.length >= 2) await kv.put('geo:' + hash(sig), JSON.stringify(pts));
    }
    return trips;
  } catch (e) {
    if (stored && stored.sig === sig) return stored.trips; // show the last good times rather than nothing
    throw e;
  }
}
