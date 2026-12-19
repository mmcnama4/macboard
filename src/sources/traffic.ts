import type { Place, Trip } from '../types';
import { cached } from '../util';

/**
 * Drive times from home with live traffic, via Google's Routes API (needs GOOGLE_MAPS_KEY).
 * ratio = time with traffic / time without, used to color each trip and the map lines.
 */
export async function fetchTrips(places: Place[], home: string | undefined, key: string | undefined): Promise<Trip[]> {
  if (!home || !key) return [];
  return Promise.all(places.map((p) => cached(`trip:${p.destination}`, 600, async () => {
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': key,
        'x-goog-fieldmask': 'routes.duration,routes.staticDuration'
      },
      body: JSON.stringify({
        origin: { address: home },
        destination: { address: p.destination },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_AWARE'
      })
    });
    if (!res.ok) throw new Error(`traffic ${p.label} HTTP ${res.status}`);
    const j = await res.json() as any;
    const r = j.routes?.[0];
    const secs = parseInt(r?.duration || '0', 10);
    const base = parseInt(r?.staticDuration || r?.duration || '1', 10);
    return { label: p.label, minutes: Math.round(secs / 60), ratio: base ? secs / base : 1 };
  })));
}
