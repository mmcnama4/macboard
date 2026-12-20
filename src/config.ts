import baseSettings from '../config/settings.json';
import type { CalendarConfig, Env, Person, PersonRule, Settings } from './types';

/**
 * Each screen has its own settings: config/settings.json is the starting point, and whatever the
 * admin page saves for that screen is stored in KV as `config:<screen id>` (whole sections).
 */
export const COLORS = ['blue', 'pink', 'green', 'orange', 'teal', 'purple'] as const;
const base = baseSettings as unknown as Settings;

export type Override = Partial<Settings>;

export async function getOverride(kv: KVNamespace | undefined, boardId: string | undefined): Promise<Override> {
  if (!kv) return {};
  if (boardId) {
    const own = await kv.get<Override>(`config:${boardId}`, 'json').catch(() => null);
    if (own) return own;
  }
  // Settings saved before screens had their own (first admin version).
  return (await kv.get<Override>('settings', 'json').catch(() => null)) || {};
}

export function merge(override: Override): Settings {
  const s = { ...base, ...override } as Settings;
  return { ...s, personRules: [...autoRules(s.people), ...(s.personRules || [])] };
}

export async function loadSettings(env: Env, boardId?: string): Promise<Settings> {
  return merge(await getOverride(env.DASH_KV, boardId));
}

/** "Jake - Soccer" or "Jake: Soccer" goes on Jake's color, with the name removed. */
function autoRules(people: Person[]): PersonRule[] {
  return people.filter((p) => p.id !== 'family').map((p) => ({
    pattern: `^${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[-:]\\s*`, people: [p.id], strip: true
  }));
}

/** What a screen is sent: no calendar links, home address or album links. */
export function forScreen(s: Settings): Settings {
  return {
    ...s,
    homeAddress: undefined,
    calendars: s.calendars.map(({ url: _url, ...c }) => c),
    photos: { intervalMinutes: s.photos.intervalMinutes }
  };
}

export class Invalid extends Error {}
const fail = (msg: string): never => { throw new Invalid(msg); };
const str = (v: unknown, max: number, what: string): string => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (!t) fail(`${what} is empty`);
  if (t.length > max) fail(`${what} is too long`);
  return t;
};
const validTz = (tz: unknown): string => {
  try { new Intl.DateTimeFormat('en-US', { timeZone: String(tz) }); return String(tz); } catch { return fail(`Unknown time zone ${tz}`); }
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'x';
const uniqueId = (want: string, taken: Set<string>) => {
  let id = want, n = 2;
  while (taken.has(id)) id = `${want}-${n++}`;
  taken.add(id);
  return id;
};

function initials(people: { id: string; name: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  const firsts = people.map((p) => p.name[0]?.toUpperCase() || '?');
  people.forEach((p, i) => {
    const clash = firsts.filter((f) => f === firsts[i]).length > 1;
    out.set(p.id, clash ? p.name.slice(0, 2).toUpperCase() : firsts[i]);
  });
  return out;
}

export function calendarUrl(v: unknown): string {
  let u = typeof v === 'string' ? v.trim() : '';
  if (u.startsWith('webcal://')) u = 'https://' + u.slice(9);
  if (!/^https:\/\/\S+$/.test(u) || u.length > 600) fail('Calendar links start with https:// (Google: Settings, the calendar, "Secret address in iCal format")');
  return u;
}

/** Apply one admin save (any subset of sections) on top of a screen's override. */
export function applyChanges(current: Override, body: Record<string, any>, effective: Settings): Override {
  const next: Override = { ...current };

  if (body.home) {
    const h = body.home;
    const lat = Number(h.lat), lon = Number(h.lon);
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) fail('Pick a city from the list');
    next.location = { name: str(h.name, 60, 'City'), lat, lon };
    next.timezone = validTz(h.timezone);
  }

  if (body.worldClock) {
    if (!Array.isArray(body.worldClock) || body.worldClock.length > 5) fail('Up to 5 world clocks fit on the screen');
    next.worldClock = body.worldClock.map((z: any) => ({ city: str(z.city, 40, 'City'), tz: validTz(z.tz) }));
  }

  if (body.people || body.calendars) {
    const peopleIn: any[] = body.people ?? effective.people;
    if (!Array.isArray(peopleIn) || peopleIn.length > 10) fail('Up to 10 people');
    const taken = new Set<string>();
    const named = peopleIn.map((p) => {
      const name = str(p.name, 30, 'Name');
      const id = uniqueId(typeof p.id === 'string' && p.id ? slug(p.id) : slug(name), taken);
      const color = COLORS.includes(p.color) ? p.color : COLORS[taken.size % COLORS.length];
      return { id, name, color, oldId: p.id };
    });
    const ini = initials(named);
    next.people = named.map(({ id, name, color }) => ({ id, name, color, initials: ini.get(id)! }));
    const ids = new Set(next.people.map((p) => p.id));

    const calsIn: any[] = body.calendars ?? effective.calendars;
    if (!Array.isArray(calsIn) || calsIn.length > 30) fail('Up to 30 calendars');
    const calTaken = new Set<string>();
    next.calendars = calsIn.map((c): CalendarConfig => {
      const role = c.role === 'birthdays' || c.role === 'holidays' ? c.role : undefined;
      const person = role ? undefined : String(c.person || '');
      if (!role && !ids.has(person!)) fail(`Calendar "${c.label || c.id}" needs a person`);
      const label = typeof c.label === 'string' && c.label.trim() ? c.label.trim().slice(0, 40) : undefined;
      const id = uniqueId(typeof c.id === 'string' && c.id ? slug(c.id) : slug(label || person || role || 'cal'), calTaken);
      const out: CalendarConfig = { id, url: calendarUrl(c.url) };
      if (role) out.role = role; else out.person = person;
      if (label) out.label = label;
      if (c.icon === 'drop' || c.icon === 'sock') out.icon = c.icon;
      if (c.announce === true) out.announce = true;
      return out;
    });
  }

  if (body.weekView !== undefined) {
    if (!['week', 'weekdays', 'next5'].includes(body.weekView)) fail('Unknown week view');
    next.weekView = body.weekView;
  }

  if (body.weekStyle !== undefined) {
    if (!['list', 'timeline'].includes(body.weekStyle)) fail('Unknown week style');
    next.weekStyle = body.weekStyle;
  }

  if (body.photos) {
    const ph = body.photos;
    const albums = (Array.isArray(ph.albums) ? ph.albums : []).map((u: unknown) => String(u).trim()).filter(Boolean);
    if (albums.length > 5) fail('Up to 5 albums');
    for (const a of albums) if (!/^https:\/\/(photos\.app\.goo\.gl\/[A-Za-z0-9]+|photos\.google\.com\/share\/[A-Za-z0-9_-]+(\?key=[A-Za-z0-9_-]+)?)\/?$/.test(a)) fail('Use a Google Photos shared album link (photos.app.goo.gl/...)');
    const mins = Math.round(Number(ph.intervalMinutes) || effective.photos.intervalMinutes);
    next.photos = { intervalMinutes: Math.min(120, Math.max(1, mins)), albums };
  }

  if (body.traffic) {
    const t = body.traffic;
    next.homeAddress = t.homeAddress ? str(t.homeAddress, 200, 'Starting address') : undefined;
    if (!Array.isArray(t.places) || t.places.length > 6) fail('Up to 6 places');
    next.places = t.places.map((p: any) => ({ label: str(p.label, 20, 'Place name'), destination: str(p.destination, 200, 'Address') }));
    const zoom = Math.round(Number(t.zoom));
    next.trafficMap = { zoom: zoom >= 8 && zoom <= 13 ? zoom : 10, lines: t.lines === 'regular' ? 'regular' : 'thin', fit: t.fit !== false };
  }

  if (body.markets) {
    if (!Array.isArray(body.markets) || body.markets.length < 1 || body.markets.length > 2) fail('One or two markets');
    next.markets = body.markets.map((m: any) => {
      const symbol = str(m.symbol, 20, 'Symbol').toUpperCase();
      if (!/^[\^A-Z0-9.=-]+$/.test(symbol)) fail(`Symbol ${symbol} looks wrong`);
      return { label: str(m.label, 12, 'Label'), symbol, prefix: m.prefix === '$' ? '$' : '' };
    });
  }

  if (body.schedule) {
    const s = body.schedule;
    const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!hm.test(s.sleep) || !hm.test(s.wake) || !['sunset', '8pm'].includes(s.nightStart)) fail('Check the schedule times');
    next.schedule = { nightStart: s.nightStart, sleep: s.sleep, wake: s.wake };
  }

  if (body.announcements) {
    const a = body.announcements;
    const ann = { ...effective.announcements };
    for (const k of ['family', 'birthdays', 'school', 'holidays', 'weatherAlerts'] as const) if (typeof a[k] === 'boolean') ann[k] = a[k];
    next.announcements = ann;
  }

  return next;
}

/** City search for the clock and world clock (Open-Meteo, free, no key). */
export async function geocode(q: string) {
  const name = q.split(',')[0].trim();
  if (name.length < 2) return [];
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=8&language=en&format=json`);
  if (!res.ok) return [];
  const j = await res.json() as { results?: any[] };
  const rest = q.split(',').slice(1).join(' ').trim().toLowerCase();
  const list = (j.results || []).map((r) => ({
    name: r.name as string,
    region: [r.admin1, r.country].filter(Boolean).join(', '),
    cc: (r.country_code || '') as string,
    lat: r.latitude as number, lon: r.longitude as number, timezone: r.timezone as string
  })).filter((r) => r.timezone);
  if (!rest) return list;
  const hit = (r: typeof list[number]) => (r.region + ' ' + r.cc).toLowerCase().includes(rest) || stateAbbr(rest, r.region);
  return [...list.filter(hit), ...list.filter((r) => !hit(r))];
}

const STATES: Record<string, string> = { al: 'alabama', ak: 'alaska', az: 'arizona', ar: 'arkansas', ca: 'california', co: 'colorado', ct: 'connecticut', de: 'delaware', fl: 'florida', ga: 'georgia', hi: 'hawaii', id: 'idaho', il: 'illinois', in: 'indiana', ia: 'iowa', ks: 'kansas', ky: 'kentucky', la: 'louisiana', me: 'maine', md: 'maryland', ma: 'massachusetts', mi: 'michigan', mn: 'minnesota', ms: 'mississippi', mo: 'missouri', mt: 'montana', ne: 'nebraska', nv: 'nevada', nh: 'new hampshire', nj: 'new jersey', nm: 'new mexico', ny: 'new york', nc: 'north carolina', nd: 'north dakota', oh: 'ohio', ok: 'oklahoma', or: 'oregon', pa: 'pennsylvania', ri: 'rhode island', sc: 'south carolina', sd: 'south dakota', tn: 'tennessee', tx: 'texas', ut: 'utah', vt: 'vermont', va: 'virginia', wa: 'washington', wv: 'west virginia', wi: 'wisconsin', wy: 'wyoming', dc: 'district of columbia' };
const stateAbbr = (rest: string, region: string) => !!STATES[rest] && region.toLowerCase().includes(STATES[rest]);

/** Short stable hash, for cache keys. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}
