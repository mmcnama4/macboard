import type { Alert, Announcement, CalEvent, Settings } from './types';
import { dayDiff, weekday } from './util';

export interface SchoolDay { start: string; end: string; title: string }

/** "Mari's Birthday" or "Chris Krajewski Bday" -> "Mari" / "Chris Krajewski". */
export function birthdayName(title: string): string {
  return title
    .replace(/\b(happy\s+)?(birthday|bday|b-day)\b/gi, '')
    .replace(/['’]s\s*$/i, '')
    .replace(/['’]s\b/i, '')
    .replace(/[!.:\-–]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function when(today: string, date: string): string {
  const d = dayDiff(today, date);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  return weekday(date);
}

/**
 * Build the heads-up messages from data that already exists:
 * family all-day events, birthdays, school days off, holidays and NWS alerts.
 * Lower priority number shows first.
 */
export function buildAnnouncements(opts: {
  today: string;
  settings: Settings;
  events: CalEvent[];
  school: SchoolDay[];
  alerts: Alert[];
  message?: { text: string; until?: string } | null;
}): Announcement[] {
  const { today, settings, events, school, alerts, message } = opts;
  const cfg = settings.announcements;
  const lead = cfg.leadDays;
  const out: Announcement[] = [];
  const seen = new Set<string>();
  const add = (text: string, kind: string, priority: number, key = text) => {
    const k = key.toLowerCase().trim();
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ text, kind, priority });
  };

  if (message?.text && (!message.until || message.until >= today)) add(message.text, 'message', 0);

  if (cfg.weatherAlerts) for (const a of alerts) add(a.event, 'weather', 0);

  const calRole = new Map(settings.calendars.map((c) => [c.id, c]));
  const upcoming = (date: string) => { const d = dayDiff(today, date); return d >= 0 && d <= lead; };

  for (const e of events) {
    if (!e.allDay || !upcoming(e.date)) continue;
    const cal = calRole.get(e.calendar);
    const d = dayDiff(today, e.date);
    if (cal?.role === 'birthdays') {
      if (!cfg.birthdays) continue;
      const name = birthdayName(e.title);
      add(d === 0 ? `Happy birthday, ${name}!` : `${name}’s birthday is ${when(today, e.date)}`, 'birthday', d === 0 ? 1 : 2 + d);
    } else if (cal?.role === 'holidays') {
      if (cfg.holidays) add(`${e.title} is ${when(today, e.date)}`, 'holiday', 2 + d + 0.5, e.title);
    } else if (cal?.announce && cfg.family) {
      const multi = e.endDate > e.date;
      add(multi ? `${e.title} starts ${when(today, e.date)}` : `${e.title} is ${when(today, e.date)}`, 'family', d === 0 ? 1 : 2 + d, e.title);
    }
  }

  if (cfg.school) {
    for (const s of school) {
      if (!upcoming(s.start)) continue;
      const d = dayDiff(today, s.start);
      const multi = s.end > s.start;
      const text = multi ? `${s.title} starts ${when(today, s.start)}`
        : /no school/i.test(s.title) ? `No school ${when(today, s.start)}` : `${s.title} is ${when(today, s.start)}`;
      add(text, 'school', d === 0 ? 1 : 2 + d + 0.2, s.title);
    }
  }

  return out.sort((a, b) => a.priority - b.priority);
}

/** Next few birthdays from the birthdays calendar, soonest first. */
export function upcomingBirthdays(events: CalEvent[], settings: Settings, today: string, count = 3) {
  const ids = new Set(settings.calendars.filter((c) => c.role === 'birthdays').map((c) => c.id));
  return events
    .filter((e) => ids.has(e.calendar) && e.date >= today)
    .slice(0, count)
    .map((e) => ({ name: birthdayName(e.title), date: e.date }));
}
