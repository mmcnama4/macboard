import { describe, expect, it } from 'vitest';
import settingsJson from '../config/settings.json';
import type { CalEvent, Settings } from '../src/types';
import { parseIcs } from '../src/sources/calendar';
import { birthdayName, buildAnnouncements } from '../src/announce';

const settings = settingsJson as unknown as Settings;

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Google Inc//Google Calendar 70.9054//EN
BEGIN:VTIMEZONE
TZID:America/Chicago
BEGIN:DAYLIGHT
TZOFFSETFROM:-0600
TZOFFSETTO:-0500
TZNAME:CDT
DTSTART:19700308T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0500
TZOFFSETTO:-0600
TZNAME:CST
DTSTART:19701101T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:bus@x
DTSTART;TZID=America/Chicago:20261201T152000
DTEND;TZID=America/Chicago:20261201T153000
RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR
EXDATE;TZID=America/Chicago:20261216T152000
SUMMARY:Kids off bus
END:VEVENT
BEGIN:VEVENT
UID:bus@x
RECURRENCE-ID;TZID=America/Chicago:20261217T152000
DTSTART;TZID=America/Chicago:20261217T141000
DTEND;TZID=America/Chicago:20261217T142000
SUMMARY:Kids off bus (early)
END:VEVENT
BEGIN:VEVENT
UID:dance@x
DTSTART;TZID=America/Chicago:20261215T160000
DTEND;TZID=America/Chicago:20261215T170000
SUMMARY:Emma - Dance
END:VEVENT
BEGIN:VEVENT
UID:break@x
DTSTART;VALUE=DATE:20261219
DTEND;VALUE=DATE:20270104
SUMMARY:Winter break
END:VEVENT
BEGIN:VEVENT
UID:late@x
DTSTART;TZID=America/Chicago:20261218T230000
DTEND;TZID=America/Chicago:20261219T000000
SUMMARY:Late show
END:VEVENT
END:VCALENDAR`;

describe('parseIcs', () => {
  const family = settings.calendars.find((c) => c.id === 'family')!;
  const events = parseIcs(ICS, family, '2026-12-13', '2026-12-19', settings);
  const on = (d: string) => events.filter((e) => e.date <= d && e.endDate >= d).map((e) => e.title);

  it('expands weekly recurrences in the window and honors EXDATE', () => {
    const bus = events.filter((e) => e.title.startsWith('Kids off bus'));
    expect(bus.map((e) => e.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-17', '2026-12-18']);
  });

  it('applies moved single occurrences', () => {
    const thu = events.find((e) => e.date === '2026-12-17' && e.title.startsWith('Kids'))!;
    expect(thu.title).toBe('Kids off bus (early)');
    expect(thu.start).toBe('2026-12-17T20:10:00.000Z');
  });

  it('assigns people from title rules and strips the prefix', () => {
    const dance = events.find((e) => e.title === 'Dance')!;
    expect(dance.people).toEqual(['emma']);
    expect(events.find((e) => e.title.startsWith('Kids'))!.people).toEqual(['jake', 'emma']);
  });

  it('handles multi-day all-day events and midnight endings', () => {
    const br = events.find((e) => e.title === 'Winter break')!;
    expect(br).toMatchObject({ allDay: true, date: '2026-12-19', endDate: '2027-01-03' });
    expect(on('2026-12-18')).toContain('Late show');
    expect(on('2026-12-19')).not.toContain('Late show');
  });
});

describe('announcements', () => {
  const ev = (date: string, title: string, calendar: string, endDate = date): CalEvent =>
    ({ id: title, title, date, endDate, allDay: true, calendar, people: [] });

  it('builds friendly messages from existing calendars', () => {
    const list = buildAnnouncements({
      today: '2026-12-17',
      settings,
      events: [ev('2026-12-19', 'Winter break', 'family', '2027-01-03'), ev('2026-12-18', 'Chris Krajewski Bday', 'birthdays'),
        ev('2026-12-17', 'Mari’s Birthday', 'birthdays'), ev('2026-12-30', 'Far away', 'family')],
      school: [{ start: '2026-12-19', end: '2027-01-01', title: 'Winter break' }, { start: '2026-12-18', end: '2026-12-18', title: 'No school (Teachers\' Institute)' }],
      alerts: [{ event: 'Winter Storm Warning', headline: '', severity: 'Severe' }],
      message: null
    }).map((a) => a.text);
    expect(list[0]).toBe('Winter Storm Warning');
    expect(list).toContain('Happy birthday, Mari!');
    expect(list).toContain('Chris Krajewski’s birthday is tomorrow');
    expect(list).toContain('Winter break starts Saturday');
    expect(list.join('|')).not.toContain('Far away');
    expect(list.filter((t) => t.startsWith('Winter break')).length).toBe(1);
    expect(list).toContain('No school tomorrow');
  });

  it('extracts birthday names', () => {
    expect(birthdayName('Chris Krajewski Bday')).toBe('Chris Krajewski');
    expect(birthdayName("Mari's Birthday")).toBe('Mari');
    expect(birthdayName('Jahna’s Birthday')).toBe('Jahna');
  });
});

import { tripMaxAgeMinutes } from '../src/sources/traffic';
describe('traffic refresh', () => {
  it('refreshes faster at weekday rush hour', () => {
    expect(tripMaxAgeMinutes(new Date('2026-12-21T13:30:00Z'), 'America/Chicago')).toBe(20); // Mon 7:30
    expect(tripMaxAgeMinutes(new Date('2026-12-21T18:00:00Z'), 'America/Chicago')).toBe(60); // Mon noon
    expect(tripMaxAgeMinutes(new Date('2026-12-19T13:30:00Z'), 'America/Chicago')).toBe(60); // Sat 7:30
  });
});

import { extractAlbumPhotos, isAlbumUrl } from '../src/sources/photos';
describe('google photos albums', () => {
  it('pulls photo links from a shared album page', () => {
    const html = 'x["https://lh3.googleusercontent.com/pw/AAA_1",4032,3024,null]y["https://lh3.googleusercontent.com/pw/AAA_1",4032,3024]["https://lh3.googleusercontent.com/pw/BBB-2",1080,1920]["https://lh3.googleusercontent.com/pw/ICON",64,64]';
    expect(extractAlbumPhotos(html)).toEqual(['https://lh3.googleusercontent.com/pw/AAA_1', 'https://lh3.googleusercontent.com/pw/BBB-2']);
  });
  it('accepts only shared album links', () => {
    expect(isAlbumUrl('https://photos.app.goo.gl/AbC123')).toBe(true);
    expect(isAlbumUrl('https://photos.google.com/share/AF1Qip?key=xyz')).toBe(true);
    expect(isAlbumUrl('https://evil.example.com/x')).toBe(false);
  });
});

import { applyChanges, forScreen, merge } from '../src/config';
describe('admin config', () => {
  const eff = merge({});
  it('adds a person with a calendar and makes ids and initials', () => {
    const next = applyChanges({}, {
      people: [...eff.people, { id: '', name: 'Grandma', color: 'purple' }],
      calendars: [{ person: 'grandma', label: 'Home', url: 'webcal://example.com/g.ics' }]
    }, eff);
    expect(next.people!.at(-1)).toMatchObject({ id: 'grandma', initials: 'G', color: 'purple' });
    expect(next.calendars![0]).toMatchObject({ id: 'home', person: 'grandma', url: 'https://example.com/g.ics' });
    expect(merge(next).personRules[0].pattern).toContain('Matt');
  });
  it('rejects a calendar without a person or a bad link', () => {
    expect(() => applyChanges({}, { calendars: [{ person: 'nobody', url: 'https://x/y.ics' }] }, eff)).toThrow(/needs a person/);
    expect(() => applyChanges({}, { calendars: [{ person: 'matt', url: 'ftp://x' }] }, eff)).toThrow(/https/);
  });
  it('validates places, zoom and time zones', () => {
    const next = applyChanges({}, { traffic: { homeAddress: '1 Main St', places: [{ label: 'Gym', destination: '2 Elm St' }], zoom: 99 } }, eff);
    expect(next.trafficMap).toEqual({ zoom: 10, lines: 'thin', fit: true });
    expect(() => applyChanges({}, { worldClock: [{ city: 'X', tz: 'Mars/Base' }] }, eff)).toThrow(/time zone/);
  });
  it('never sends calendar links, home address or albums to a screen', () => {
    const s = merge(applyChanges({}, { calendars: [{ person: 'matt', url: 'https://secret/ics' }], traffic: { homeAddress: '1 Main', places: [], zoom: 10 }, photos: { albums: ['https://photos.app.goo.gl/abc'], intervalMinutes: 5 } }, eff));
    const out = JSON.stringify(forScreen(s));
    expect(out).not.toContain('secret'); expect(out).not.toContain('1 Main'); expect(out).not.toContain('goo.gl');
  });
});
