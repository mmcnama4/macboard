import type { CalEvent, CalendarConfig, PersonRule, Settings } from '../types';
import { localDate } from '../util';
import { readIcs } from './ics';
import { hash } from '../config';

/**
 * Parse one iCal feed and return the events that touch [fromDate, toDate] (YYYY-MM-DD, inclusive),
 * with recurring events expanded and moved edits applied.
 */
export function parseIcs(
  ics: string,
  cal: CalendarConfig,
  fromDate: string,
  toDate: string,
  settings: Pick<Settings, 'timezone' | 'personRules'>
): CalEvent[] {
  const tz = settings.timezone;
  const out: CalEvent[] = [];
  for (const o of readIcs(ics, fromDate, toDate, tz)) {
    let date: string, endDate: string, startIso: string | undefined, endIso: string | undefined;
    if (o.allDay) {
      date = o.startDate!; endDate = o.endDate!;
    } else {
      date = localDate(new Date(o.start!), tz);
      // An event ending exactly at midnight belongs to the day before.
      endDate = localDate(new Date(Math.max(o.start!, o.end! - 1)), tz);
      startIso = new Date(o.start!).toISOString();
      endIso = new Date(o.end!).toISOString();
    }
    if (endDate < fromDate || date > toDate) continue;
    const { people, cleanTitle } = assignPeople(o.title, cal, settings.personRules);
    out.push({
      id: `${cal.id}:${o.uid}:${date}:${startIso || ''}`,
      title: cleanTitle, date, endDate, allDay: o.allDay,
      start: startIso, end: endIso, calendar: cal.id, people, icon: cal.icon
    });
  }
  return out.sort(compareEvents);
}

export function assignPeople(title: string, cal: CalendarConfig, rules: PersonRule[]) {
  let cleanTitle = title.trim();
  for (const r of rules) {
    const re = new RegExp(r.pattern, 'i');
    if (re.test(cleanTitle)) {
      if (r.strip) cleanTitle = cleanTitle.replace(re, '').trim();
      return { people: r.people, cleanTitle };
    }
  }
  return { people: cal.person ? [cal.person] : [], cleanTitle };
}

export function compareEvents(a: CalEvent, b: CalEvent): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return (a.start || '').localeCompare(b.start || '');
}

/** Fetch every configured calendar (urls from settings or the CALENDAR_URLS secret). */
export type ParseOne = (cal: CalendarConfig & { url: string }) => Promise<CalEvent[]>;

/** Fetch and parse one feed. */
export async function loadCalendar(cal: CalendarConfig & { url: string }, fromDate: string, toDate: string,
  settings: Pick<Settings, 'timezone' | 'personRules'>): Promise<CalEvent[]> {
  const res = await fetch(cal.url, { cf: { cacheTtl: 300, cacheEverything: true } } as RequestInit);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseIcs(await res.text(), cal, fromDate, toDate, settings);
}

const FRESH = 15 * 60 * 1000;

/**
 * All calendars for the window. Each feed's parsed events are cached for 15 minutes (and kept
 * as a fallback for a day), and parsing runs through parseOne, which the Worker points at a
 * separate invocation so one huge feed can't use up the screen request's CPU time.
 */
export async function fetchCalendars(
  settings: Settings,
  urls: Record<string, string>,
  fromDate: string,
  toDate: string,
  parseOne: ParseOne,
  background: (p: Promise<unknown>) => void = () => {}
): Promise<{ events: CalEvent[]; errors: string[] }> {
  const errors: string[] = [];
  const cache = typeof caches !== 'undefined' ? (caches as unknown as { default: Cache }).default : null;
  const results = await Promise.all(settings.calendars.map(async (c) => {
    const url = c.url || urls[c.id];
    if (!url) return [];
    const cal = { ...c, url };
    const key = new Request('https://macboard-cache.internal/cal/' + hash(JSON.stringify([cal, fromDate, toDate, settings.timezone, settings.personRules])));
    const hit = cache ? await cache.match(key).then((r) => r?.json() as Promise<{ at: number; events: CalEvent[] }> | undefined).catch(() => undefined) : undefined;
    const refresh = async () => {
      const events = await parseOne(cal);
      if (cache) await cache.put(key, new Response(JSON.stringify({ at: Date.now(), events }), { headers: { 'cache-control': 'max-age=86400', 'content-type': 'application/json' } }));
      return events;
    };
    if (hit && Date.now() - hit.at < FRESH) return hit.events;
    if (hit) { background(refresh().catch(() => {})); return hit.events; } // show the last copy, update behind the scenes
    try { return await refresh(); }
    catch (e) { errors.push(`calendar ${c.id}: ${(e as Error).message}`); return []; }
  }));
  // The same event often sits on two calendars (an invite plus the family copy): show it once.
  const seen = new Set<string>();
  const events = results.flat().sort(compareEvents).filter((e) => {
    const k = `${e.title.trim().toLowerCase()}|${e.start || e.date}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { events, errors };
}
