/**
 * A small, fast iCal reader for calendar feeds (Google, iCloud, Outlook).
 *
 * Built because a full parser (ical.js) needs far more CPU than a Worker request gets when a
 * personal calendar holds years of history. This one skims each event with plain string search
 * and only fully reads events that can touch the requested window. It supports what calendar
 * apps actually send: all-day, UTC and time-zone (TZID) times, RRULE (DAILY, WEEKLY, MONTHLY,
 * YEARLY with INTERVAL, COUNT, UNTIL, BYDAY incl. 1SA/-1FR, BYMONTHDAY, BYMONTH, BYSETPOS, WKST),
 * EXDATE, moved or cancelled single occurrences (RECURRENCE-ID) and DURATION.
 */

export type Occurrence = {
  uid: string;
  title: string;
  allDay: boolean;
  /** All-day: YYYY-MM-DD dates. Timed: UTC instants (ms). */
  startDate?: string; endDate?: string; // endDate is inclusive for all-day
  start?: number; end?: number;
};

const DAY = 86400000;
const WD = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// ---------- time zones ----------
const fmts = new Map<string, Intl.DateTimeFormat>();
function tzFormat(tz: string) {
  let f = fmts.get(tz);
  if (!f) fmts.set(tz, f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  return f;
}
const validTz = new Map<string, boolean>();
function isTz(tz: string) {
  let ok = validTz.get(tz);
  if (ok === undefined) { try { tzFormat(tz); ok = true; } catch { ok = false; } validTz.set(tz, ok); }
  return ok;
}
/** Offset of a zone from UTC at a UTC instant, in ms. */
const offsets = new Map<string, number>();
function offset(tz: string, utc: number): number {
  if (tz === 'UTC') return 0;
  // Zone offsets only change on the hour (or half hour), so cache per zone per half hour.
  const key = tz + (Math.floor(utc / 1800000));
  const hit = offsets.get(key);
  if (hit !== undefined) return hit;
  const v = rawOffset(tz, utc);
  offsets.set(key, v);
  return v;
}
function rawOffset(tz: string, utc: number): number {
  const p: Record<string, number> = {};
  for (const x of tzFormat(tz).formatToParts(new Date(utc))) if (x.type !== 'literal') p[x.type] = +x.value;
  return Date.UTC(p.year, p.month - 1, p.day, p.hour === 24 ? 0 : p.hour, p.minute, p.second) - Math.floor(utc / 1000) * 1000;
}
/** Wall-clock time in a zone (as if it were UTC) to the real UTC instant. */
function wallToUtc(wall: number, tz: string): number {
  if (tz === 'UTC') return wall;
  const guess = wall - offset(tz, wall);
  return wall - offset(tz, guess);
}

// ---------- values ----------
type Val = { wall: number; allDay: boolean; tz: string }; // tz 'UTC' for Z times

function parseVal(params: string, v: string, defTz: string): Val | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(v.trim());
  if (!m) return null;
  const allDay = !m[4];
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  let tz = defTz;
  if (m[7]) tz = 'UTC';
  else {
    const t = /TZID=("?)([^";:]+)\1/.exec(params)?.[2];
    if (t && isTz(t)) tz = t;
  }
  return { wall, allDay, tz };
}
const instant = (v: Val) => (v.allDay ? v.wall : wallToUtc(v.wall, v.tz));
const ymd = (wall: number) => new Date(wall).toISOString().slice(0, 10);

function parseDuration(s: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s.trim());
  if (!m) return 0;
  const ms = ((+(m[2] || 0) * 7 + +(m[3] || 0)) * 24 * 3600 + +(m[4] || 0) * 3600 + +(m[5] || 0) * 60 + +(m[6] || 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

// ---------- reading events ----------
type Ev = {
  uid: string; summary: string; status: string;
  start: Val; end?: Val; duration?: number;
  rrule?: Record<string, string>; exdates: Set<number>;
  recurrenceId?: Val;
};

function unfold(block: string): string[] {
  return block.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
}
function unescape(s: string) {
  return s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}

function readEvent(block: string, defTz: string): Ev | null {
  const ev: Partial<Ev> & { exdates: Set<number> } = { exdates: new Set(), summary: '', status: '', uid: '' };
  for (const line of unfold(block)) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const semi = head.indexOf(';');
    const name = (semi < 0 ? head : head.slice(0, semi)).toUpperCase();
    const params = semi < 0 ? '' : head.slice(semi);
    switch (name) {
      case 'UID': ev.uid = value.trim(); break;
      case 'SUMMARY': ev.summary = unescape(value); break;
      case 'STATUS': ev.status = value.trim().toUpperCase(); break;
      case 'DTSTART': ev.start = parseVal(params, value, defTz) || undefined; break;
      case 'DTEND': ev.end = parseVal(params, value, defTz) || undefined; break;
      case 'DURATION': ev.duration = parseDuration(value); break;
      case 'RECURRENCE-ID': ev.recurrenceId = parseVal(params, value, defTz) || undefined; break;
      case 'RRULE': {
        const r: Record<string, string> = {};
        for (const kv of value.split(';')) { const [k, v] = kv.split('='); if (k && v) r[k.toUpperCase()] = v.toUpperCase(); }
        ev.rrule = r; break;
      }
      case 'EXDATE':
        for (const v of value.split(',')) { const x = parseVal(params, v, defTz); if (x) ev.exdates.add(instant(x)); }
        break;
    }
  }
  return ev.start ? ev as Ev : null;
}

// ---------- recurrence ----------
function monthDays(y: number, m0: number) { return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate(); }

/** Dates (wall ms at midnight) in one month matching BYDAY / BYMONTHDAY rules. */
function daysInMonth(y: number, m0: number, r: Record<string, string>, defaultDay: number): number[] {
  const n = monthDays(y, m0);
  let out: number[] = [];
  if (r.BYMONTHDAY) {
    for (const s of r.BYMONTHDAY.split(',')) {
      let d = parseInt(s, 10);
      if (d < 0) d = n + 1 + d;
      if (d >= 1 && d <= n) out.push(d);
    }
  } else if (r.BYDAY) {
    for (const s of r.BYDAY.split(',')) {
      const m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(s);
      if (!m) continue;
      const wd = WD.indexOf(m[2]);
      const first = (wd - new Date(Date.UTC(y, m0, 1)).getUTCDay() + 7) % 7 + 1;
      const all: number[] = [];
      for (let d = first; d <= n; d += 7) all.push(d);
      if (m[1]) { const k = parseInt(m[1], 10); const d = k > 0 ? all[k - 1] : all[all.length + k]; if (d) out.push(d); }
      else out.push(...all);
    }
  } else if (defaultDay <= n) out.push(defaultDay);
  out = [...new Set(out)].sort((a, b) => a - b);
  if (r.BYSETPOS) {
    const pos = r.BYSETPOS.split(',').map((x) => parseInt(x, 10));
    out = pos.map((p) => (p > 0 ? out[p - 1] : out[out.length + p])).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
  }
  return out.map((d) => Date.UTC(y, m0, d));
}

/**
 * Start times (wall ms) of a recurring event that may fall in [lo, hi] (wall ms), honoring
 * COUNT/UNTIL. Skips ahead whole periods when there's no COUNT.
 */
function expand(ev: Ev, lo: number, hi: number): number[] {
  const r = ev.rrule!;
  const freq = r.FREQ;
  const interval = Math.max(1, parseInt(r.INTERVAL || '1', 10));
  const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity;
  const startWall = ev.start.wall;
  const tod = ((startWall % DAY) + DAY) % DAY;
  const startDay = startWall - tod;
  const sd = new Date(startDay);
  let untilWall = Infinity;
  if (r.UNTIL) {
    const u = parseVal('', r.UNTIL, 'UTC');
    if (u) untilWall = u.allDay ? u.wall + DAY - 1 : (ev.start.tz === 'UTC' ? u.wall : u.wall + offset(ev.start.tz, u.wall));
  }
  const byMonth = r.BYMONTH ? new Set(r.BYMONTH.split(',').map(Number)) : null;
  const byDayPlain = r.BYDAY ? r.BYDAY.split(',').map((s) => WD.indexOf(s.replace(/^[+-]?\d+/, ''))).filter((x) => x >= 0) : null;

  const out: number[] = [];
  let n = 0;
  const emit = (dayWall: number): boolean => { // false = stop
    const t = dayWall + tod;
    if (t < startWall) return true;
    if (t > untilWall || n >= count || t > hi) return false;
    n++;
    if (t >= lo) out.push(t);
    return true;
  };
  const skipFrom = Number.isFinite(count) ? -Infinity : lo - 400 * DAY; // generous margin for long events

  if (freq === 'DAILY' || freq === 'WEEKLY') {
    const weekly = freq === 'WEEKLY';
    const wkst = WD.indexOf(r.WKST || 'MO');
    const base = weekly ? startDay - ((sd.getUTCDay() - wkst + 7) % 7) * DAY : startDay;
    const period = (weekly ? 7 : 1) * interval * DAY;
    let k = skipFrom > base ? Math.floor((skipFrom - base) / period) : 0;
    const days = weekly ? (byDayPlain?.length ? byDayPlain : [sd.getUTCDay()]) : null;
    for (let guard = 0; guard < 5000; guard++, k++) {
      const p = base + k * period;
      if (p + tod > hi + 7 * DAY) break;
      const cands = weekly
        ? days!.map((wd) => p + ((wd - wkst + 7) % 7) * DAY).sort((a, b) => a - b)
        : [p];
      let stop = false;
      for (const c of cands) {
        const dt = new Date(c);
        if (byMonth && !byMonth.has(dt.getUTCMonth() + 1)) continue;
        if (!weekly && byDayPlain?.length && !byDayPlain.includes(dt.getUTCDay())) continue;
        if (!emit(c)) { stop = true; break; }
      }
      if (stop) break;
    }
  } else if (freq === 'MONTHLY' || freq === 'YEARLY') {
    const step = freq === 'MONTHLY' ? interval : 12 * interval;
    const y0 = sd.getUTCFullYear(), m0 = sd.getUTCMonth();
    let k = 0;
    if (skipFrom > startDay) {
      const s = new Date(skipFrom);
      k = Math.max(0, Math.floor(((s.getUTCFullYear() - y0) * 12 + s.getUTCMonth() - m0) / step) - 1);
    }
    for (let guard = 0; guard < 2000; guard++, k++) {
      const months = freq === 'MONTHLY' ? [m0 + k * step] : (byMonth ? [...byMonth].sort((a, b) => a - b).map((bm) => (y0 + k * interval - y0) * 12 + bm - 1) : [m0 + k * step]);
      let stop = false, past = false;
      for (const mm of months) {
        const y = y0 + Math.floor(mm / 12), mo = ((mm % 12) + 12) % 12;
        if (Date.UTC(y, mo, 1) > hi + DAY) { past = true; break; }
        if (freq === 'MONTHLY' && byMonth && !byMonth.has(mo + 1)) continue;
        for (const d of daysInMonth(y, mo, r, sd.getUTCDate())) if (!emit(d)) { stop = true; break; }
        if (stop) break;
      }
      if (stop || past) break;
    }
  }
  return out;
}

// ---------- main ----------
/**
 * Occurrences touching [fromDate, toDate] (YYYY-MM-DD) from an iCal feed.
 * defTz is used for floating times and unknown TZIDs.
 */
export function readIcs(ics: string, fromDate: string, toDate: string, defTz: string): Occurrence[] {
  const lo = Date.parse(fromDate + 'T00:00:00Z') - 2 * DAY; // wall-time window with slack for zones
  const hi = Date.parse(toDate + 'T00:00:00Z') + 3 * DAY;
  const loKey = new Date(lo - 45 * DAY).toISOString().slice(0, 10).replace(/-/g, '');
  const hiKey = new Date(hi).toISOString().slice(0, 10).replace(/-/g, '');

  const masters = new Map<string, Ev>();
  const singles: Ev[] = [];
  const exceptions: Ev[] = [];
  // Where recurring rules and moved occurrences are, found in one pass each, so old one-off
  // events can be skipped without copying them out of the feed.
  const marks = (needle: string) => { const at: number[] = []; for (let p = ics.indexOf(needle); p >= 0; p = ics.indexOf(needle, p + 1)) at.push(p); return at; };
  const special = [...marks('\nRRULE'), ...marks('\nRECURRENCE-ID')].sort((a, b) => a - b);
  let sp = 0;
  let i = 0;
  for (;;) {
    const s = ics.indexOf('BEGIN:VEVENT', i);
    if (s < 0) break;
    const e = ics.indexOf('END:VEVENT', s);
    if (e < 0) break;
    i = e + 10;
    while (sp < special.length && special[sp] < s) sp++;
    const isSpecial = sp < special.length && special[sp] < e;
    if (!isSpecial) {
      const d = ics.indexOf('\nDTSTART', s);
      if (d > 0 && d < e) {
        const c = ics.indexOf(':', d);
        const k = ics.slice(c + 1, c + 9);
        if (k < loKey || k > hiKey) continue; // far outside the window: don't read it
      }
    }
    const block = ics.slice(s + 12, e);
    const ev = readEvent(block, defTz);
    if (!ev) continue;
    if (ev.recurrenceId) exceptions.push(ev);
    else if (ev.rrule) masters.set(ev.uid, ev);
    else singles.push(ev);
  }

  const out: Occurrence[] = [];
  const add = (ev: Ev, startWall: number) => {
    if (ev.status === 'CANCELLED') return;
    const title = ev.summary || '(No title)';
    if (ev.start.allDay) {
      let days = 1;
      if (ev.end) days = Math.max(1, Math.round((ev.end.wall - ev.start.wall) / DAY));
      else if (ev.duration) days = Math.max(1, Math.round(ev.duration / DAY));
      out.push({ uid: ev.uid, title, allDay: true, startDate: ymd(startWall), endDate: ymd(startWall + (days - 1) * DAY) });
    } else {
      const startUtc = wallToUtc(startWall, ev.start.tz);
      const len = ev.end ? instant(ev.end) - instant(ev.start) : (ev.duration || 0);
      out.push({ uid: ev.uid, title, allDay: false, start: startUtc, end: startUtc + Math.max(0, len) });
    }
  };
  const inWindow = (startWall: number, ev: Ev) => {
    const len = ev.start.allDay
      ? (ev.end ? ev.end.wall - ev.start.wall : ev.duration || DAY)
      : (ev.end ? instant(ev.end) - instant(ev.start) : ev.duration || 0);
    return startWall + Math.max(len, 0) >= lo && startWall <= hi;
  };

  for (const ev of singles) if (inWindow(ev.start.wall, ev)) add(ev, ev.start.wall);

  // Moved/cancelled occurrences, by master and original start instant.
  const moved = new Map<string, Map<number, Ev>>();
  for (const ex of exceptions) {
    const master = masters.get(ex.uid);
    if (!master) { if (inWindow(ex.start.wall, ex)) add(ex, ex.start.wall); continue; }
    if (!moved.has(ex.uid)) moved.set(ex.uid, new Map());
    moved.get(ex.uid)!.set(instant(ex.recurrenceId!), ex);
    // A moved occurrence can land in the window from outside it.
    if (inWindow(ex.start.wall, ex)) add(ex, ex.start.wall);
  }

  for (const ev of masters.values()) {
    if (ev.status === 'CANCELLED') continue;
    const changes = moved.get(ev.uid);
    for (const w of expand(ev, lo - 40 * DAY, hi)) {
      const key = ev.start.allDay ? w : wallToUtc(w, ev.start.tz);
      if (ev.exdates.has(key) || changes?.has(key)) continue;
      if (inWindow(w, ev)) add(ev, w);
    }
  }
  return out;
}
