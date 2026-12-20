import type { CalEvent, Dashboard, Settings } from './types';
import { addDays, localDate } from './util';
import { buildAnnouncements } from './announce';

/** Convert a local wall-clock time in tz to an ISO instant. */
function zonedIso(date: string, hhmm: string, tz: string): string {
  const guess = new Date(`${date}T${hhmm}:00Z`);
  const shown = new Date(guess.toLocaleString('en-US', { timeZone: tz }));
  const utc = new Date(guess.toLocaleString('en-US', { timeZone: 'UTC' }));
  return new Date(guess.getTime() + (utc.getTime() - shown.getTime())).toISOString();
}

/** Sample data shaped like the real thing, anchored to the current week. */
export function demoDashboard(settings: Settings, version: string): Dashboard {
  const tz = settings.timezone;
  const today = localDate(new Date(), tz);
  const dow = new Date(today + 'T00:00:00Z').getUTCDay();
  const sunday = addDays(today, -dow);
  const ev = (day: number, time: string | null, title: string, calendar: string, people: string[], icon?: string, days = 1): CalEvent => {
    const date = addDays(sunday, day);
    return {
      id: `${calendar}:${title}:${date}`, title, date, endDate: addDays(date, days - 1), allDay: !time,
      start: time ? zonedIso(date, time, tz) : undefined,
      end: time ? new Date(Date.parse(zonedIso(date, time, tz)) + (DEMO_MINUTES[title] ?? 60) * 60000).toISOString() : undefined,
      calendar, people, icon
    };
  };
  const DEMO_MINUTES: Record<string, number> = { 'Kids off bus': 15, 'School pickup': 30, 'Review Judith’s email': 30, 'Haircut': 45, 'Harlow’s 6th birthday party': 120, 'Sunday school': 90, 'Ice skating': 90, 'Besties dinner': 150, 'Doomsday': 150, 'Lego club': 50 };
  const events: CalEvent[] = [
    ev(0, '09:00', 'Sunday school', 'family', ['emma']),
    ev(0, '13:00', 'Harlow’s 6th birthday party', 'family', ['emma']),
    ev(0, '14:45', 'Haircut', 'family', ['jake']),
    ev(1, '07:55', 'Lego club', 'family', ['jake']),
    ev(1, '14:30', 'School pickup', 'family', ['family']),
    ev(2, '15:20', 'Kids off bus', 'family', ['jake', 'emma']),
    ev(2, '16:00', 'Dance', 'family', ['emma']),
    ev(2, '16:50', 'Basketball skills', 'family', ['jake']),
    ev(3, '10:30', 'Sarah meeting', 'matt', ['matt']),
    ev(3, '15:20', 'Kids off bus', 'family', ['jake', 'emma']),
    ev(3, '16:00', 'Artsy Twins', 'family', ['emma']),
    ev(4, '09:00', 'Review Judith’s email', 'pc', ['matt'], 'drop'),
    ev(4, '11:00', 'Call with Judith Friske', 'pc', ['matt'], 'drop'),
    ev(4, '13:00', 'No Cold Feet x Pilothouse weekly', 'ncf', ['matt'], 'sock'),
    ev(4, '14:00', 'No Cold Feet PPC', 'ncf', ['matt'], 'sock'),
    ev(4, '15:20', 'Kids off bus', 'family', ['jake', 'emma']),
    ev(4, '19:00', 'Doomsday', 'family', ['family']),
    ev(5, null, 'Chris Krajewski Bday', 'birthdays', []),
    ev(5, '15:20', 'Kids off bus', 'family', ['jake', 'emma']),
    ev(5, '19:15', 'Besties dinner', 'mari', ['mari']),
    ev(6, null, 'Winter break', 'family', ['family'], undefined, 9),
    ev(6, '10:30', 'Ice skating', 'family', ['emma']),
    ev(8, null, 'Mari’s Birthday', 'birthdays', []),
    ev(11, null, 'Jahna’s Birthday', 'birthdays', [])
  ];
  const day = (i: number) => addDays(today, i + 1);
  return {
    version, generatedAt: new Date().toISOString(), settings,
    weather: {
      now: { temp: 34, feels: 27, code: 3, humidity: 71, windMph: 12, windDir: 'NW' },
      today: { hi: 36, lo: 28, pop: 0, uv: 1, sunrise: '07:15', sunset: '16:22' },
      days: [[2, 33, 22, 0], [2, 41, 20, 0], [2, 46, 33, 10], [3, 38, 30, 20], [73, 35, 26, 40], [0, 31, 19, 0], [3, 34, 24, 10]]
        .map(([code, hi, lo, pop], i) => ({ date: day(i), code, hi, lo, pop }))
    },
    alerts: [],
    events: events.filter((e) => e.date <= addDays(sunday, 7)),
    birthdays: events.filter((e) => e.calendar === 'birthdays' && e.date >= today)
      .map((e) => ({ name: e.title.replace(/[’']s Birthday| Bday/, ''), date: e.date })),
    markets: [
      { label: 'BTC', prefix: '$', price: 104820, changePct: 8.4, series: [96,95,97,94,95,98,97,100,98,101,99,103,101,104,104.8] },
      { label: 'S&P 500', prefix: '', price: 6912, changePct: 2.1, series: [67.7,67.8,67.7,67.9,67.8,68.1,68.1,68.3,68.3,68.5,68.5,68.7,68.8,69.0,69.1] }
    ],
    trips: [
      { label: 'The Loop', minutes: 48, ratio: 1.6 },
      { label: 'O’Hare', minutes: 27, ratio: 1.25 },
      { label: 'Office', minutes: 7, ratio: 1.0 },
      { label: 'Parents', minutes: 19, ratio: 1.05 }
    ],
    photos: [],
    announcements: buildAnnouncements({ today, settings, events, school: [], alerts: [], message: null }),
    errors: []
  };
}
