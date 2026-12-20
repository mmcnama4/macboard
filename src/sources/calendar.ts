import ICAL from 'ical.js';
import type { CalEvent, CalendarConfig, PersonRule, Settings } from '../types';
import { addDays, localDate } from '../util';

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
  const root = new ICAL.Component(ICAL.parse(ics));
  for (const vtz of root.getAllSubcomponents('vtimezone')) {
    try { ICAL.TimezoneService.register(vtz); } catch { /* ignore bad zone */ }
  }

  const vevents = root.getAllSubcomponents('vevent');
  const masters = new Map<string, ICAL.Event>();
  const exceptions: ICAL.Event[] = [];
  for (const ve of vevents) {
    const ev = new ICAL.Event(ve);
    if (ve.hasProperty('recurrence-id')) exceptions.push(ev);
    else masters.set(ev.uid, ev);
  }
  for (const ex of exceptions) {
    const master = masters.get(ex.uid);
    if (master) master.relateException(ex);
    else masters.set(ex.uid + '#' + ex.recurrenceId?.toString(), ex);
  }

  const out: CalEvent[] = [];
  const tz = settings.timezone;
  const windowStart = Date.parse(addDays(fromDate, -1) + 'T00:00:00Z');
  const windowEnd = Date.parse(addDays(toDate, 2) + 'T00:00:00Z');

  const push = (start: ICAL.Time, end: ICAL.Time, title: string, uid: string) => {
    let date: string, endDate: string, startIso: string | undefined, endIso: string | undefined;
    if (start.isDate) {
      date = isoDate(start);
      endDate = end && end.compare(start) > 0 ? addDays(isoDate(end), -1) : date;
    } else {
      const s = start.toJSDate(), e = end ? end.toJSDate() : s;
      date = localDate(s, tz);
      // An event ending exactly at midnight belongs to the day before.
      endDate = localDate(new Date(Math.max(s.getTime(), e.getTime() - 1)), tz);
      startIso = s.toISOString();
      endIso = e.toISOString();
    }
    if (endDate < fromDate || date > toDate) return;
    const { people, cleanTitle } = assignPeople(title, cal, settings.personRules);
    out.push({
      id: `${cal.id}:${uid}:${date}:${startIso || ''}`,
      title: cleanTitle,
      date, endDate,
      allDay: start.isDate,
      start: startIso, end: endIso,
      calendar: cal.id,
      people,
      icon: cal.icon
    });
  };

  for (const ev of masters.values()) {
    if ((ev.component.getFirstPropertyValue('status') as string | null)?.toUpperCase() === 'CANCELLED') continue;
    if (ev.isRecurring()) {
      const it = ev.iterator();
      let next: ICAL.Time | null;
      let guard = 0;
      while ((next = it.next()) && guard++ < 2000) {
        const t = next.toJSDate().getTime();
        if (t > windowEnd) break;
        const d = ev.getOccurrenceDetails(next);
        if (d.endDate.toJSDate().getTime() < windowStart) continue;
        const item = d.item;
        if ((item.component.getFirstPropertyValue('status') as string | null)?.toUpperCase() === 'CANCELLED') continue;
        push(d.startDate, d.endDate, item.summary || '(No title)', ev.uid);
      }
    } else if (ev.startDate) {
      push(ev.startDate, ev.endDate, ev.summary || '(No title)', ev.uid);
    }
  }
  return out.sort(compareEvents);
}

function isoDate(t: ICAL.Time): string {
  return `${t.year}-${String(t.month).padStart(2, '0')}-${String(t.day).padStart(2, '0')}`;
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
export async function fetchCalendars(
  settings: Settings,
  urls: Record<string, string>,
  fromDate: string,
  toDate: string
): Promise<{ events: CalEvent[]; errors: string[] }> {
  const errors: string[] = [];
  const results = await Promise.all(settings.calendars.map(async (cal) => {
    const url = cal.url || urls[cal.id];
    if (!url) return [];
    try {
      const res = await fetch(url, { cf: { cacheTtl: 300, cacheEverything: true } } as RequestInit);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseIcs(await res.text(), cal, fromDate, toDate, settings);
    } catch (e) {
      errors.push(`calendar ${cal.id}: ${(e as Error).message}`);
      return [];
    }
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
