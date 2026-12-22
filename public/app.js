/* macboard client: renders /api/dashboard onto a 1080x1920 stage. No build step. */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let data = null;
  let version = null;
  let bannerIdx = 0;
  let photoOrder = [];
  let photoIdx = 0;

  // ---------- scaling ----------
  function fit() {
    const s = Math.min(window.innerWidth / 1080, window.innerHeight / 1920);
    const stage = $('stage');
    stage.style.transform = `scale(${s})`;
    stage.style.left = `${(window.innerWidth - 1080 * s) / 2}px`;
  }
  window.addEventListener('resize', fit);

  // Reloads for updates or "Refresh now" skip the startup logo, so the board doesn't flash.
  function quietReload() {
    try { sessionStorage.setItem('macboard-quiet', '1'); } catch { /* storage off: logo shows, harmless */ }
    location.reload();
  }
  try {
    if (sessionStorage.getItem('macboard-quiet')) {
      sessionStorage.removeItem('macboard-quiet');
      document.getElementById('boot')?.remove();
    }
  } catch { /* ignore */ }

  // ---------- time helpers ----------
  const tz = () => data?.settings.timezone || 'America/Chicago';
  const fmt = (d, opts, zone = tz()) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...opts }).format(d);
  const localDate = (d, zone = tz()) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  const wall = (d, zone) => new Date(d.toLocaleString('en-US', { timeZone: zone }));
  const minutesOf = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
  const to12 = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

  // ---------- icons ----------
  const SUN = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="var(--sun)" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="var(--sun-fill)"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
  const CLOUD = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="var(--cloud)" stroke="var(--icon)" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 11.1 3.5 3.5 0 0 0 7 18z"/></svg>`;
  const PARTLY = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3" fill="var(--sun-fill)" stroke="var(--sun)"/><path d="M8 2.5v1M2.5 8h1M4.1 4.1l.7.7M11.9 4.1l-.7.7" stroke="var(--sun)"/><path d="M9 20h9a3.5 3.5 0 0 0 .4-6.97A5 5 0 0 0 9 13.6 3.2 3.2 0 0 0 9 20z" fill="var(--cloud)" stroke="var(--icon)"/></svg>`;
  const SNOW = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 8.1 3.5 3.5 0 0 0 7 15z" fill="var(--cloud)" stroke="var(--icon)"/><path d="M8 18.5v.01M12 19.5v.01M16 18.5v.01M10 21.5v.01M14 21.5v.01" stroke="var(--snow)" stroke-width="2.4"/></svg>`;
  const RAIN = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15h10a4 4 0 0 0 .5-7.97A6 6 0 0 0 6.1 8.1 3.5 3.5 0 0 0 7 15z" fill="var(--cloud)" stroke="var(--icon)"/><path d="M9 17.5l-1 3M13 17.5l-1 3M17 17.5l-1 3" stroke="var(--snow)"/></svg>`;
  const MOON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--moon)" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>';
  const SUN_SM = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--sun)" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const CAKE = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--bday-fg)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21h16M5 21v-7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7M5 16c1.5 1 3 1 4.5 0s3-1 4.5 0 3 1 5 0M12 12V8M12 5.5c.8-.8.8-1.7 0-2.5-.8.8-.8 1.7 0 2.5z"/></svg>';
  const CAL_ICONS = {
    drop: (n, label) => `<svg class="ic" width="${n}" height="${n}" viewBox="0 0 24 24" fill="currentColor" role="img" aria-label="${esc(label)}"><path d="M12 2.5s-6.5 7-6.5 11.5a6.5 6.5 0 0 0 13 0C18.5 9.5 12 2.5 12 2.5z"/></svg>`,
    sock: (n, label) => `<svg class="ic" width="${n}" height="${n}" viewBox="0 0 24 24" fill="currentColor" role="img" aria-label="${esc(label)}"><path d="M8 2h7.5v8.6l3.6 3.4a3.7 3.7 0 0 1-5.1 5.4l-5.4-5.1A3.3 3.3 0 0 1 8 11.9V2z"/><rect x="8" y="5.2" width="7.5" height="1.6" fill="var(--p-bg, var(--card))"/></svg>`
  };
  const MOON_BIG = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="var(--sun-fill)" stroke="var(--moon)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>`;
  const PARTLY_NIGHT = (n) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.5 7.5A4 4 0 1 1 6 3a3.2 3.2 0 0 0 5.5 4.5z" fill="var(--sun-fill)" stroke="var(--moon)"/><path d="M9 20h9a3.5 3.5 0 0 0 .4-6.97A5 5 0 0 0 9 13.6 3.2 3.2 0 0 0 9 20z" fill="var(--cloud)" stroke="var(--icon)"/></svg>`;
  function isNightNow() {
    const now = wall(new Date(), tz());
    const mins = now.getHours() * 60 + now.getMinutes();
    return mins >= minutesOf(data?.weather?.today.sunset || '17:00') || mins < minutesOf(data?.weather?.today.sunrise || '07:00');
  }
  function wxIcon(code, n, night = false) {
    if (code === 0 || code === 1) return night ? MOON_BIG(n) : SUN(n);
    if (code === 2) return night ? PARTLY_NIGHT(n) : PARTLY(n);
    if ([71, 73, 75, 77, 85, 86].includes(code)) return SNOW(n);
    if ((code >= 51 && code <= 82) || code >= 95) return RAIN(n);
    return CLOUD(n);
  }
  function wxText(code) {
    if (code === 0) return 'Clear';
    if (code === 1) return 'Mostly clear';
    if (code === 2) return 'Partly cloudy';
    if (code === 3) return 'Cloudy';
    if (code === 45 || code === 48) return 'Fog';
    if (code >= 51 && code <= 57) return 'Drizzle';
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'Rain';
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow';
    if (code >= 95) return 'Storms';
    return '';
  }

  // ---------- people ----------
  function personMap() {
    const m = {};
    for (const p of data.settings.people) m[p.id] = p;
    m.__bday = { id: '__bday', name: 'Birthday', initials: 'B', color: 'bday' };
    m.__holiday = { id: '__holiday', name: 'Holiday', initials: 'H', color: 'gray' };
    return m;
  }
  function calCfg(id) { return data.settings.calendars.find((c) => c.id === id) || {}; }
  function eventPeople(e) {
    const role = calCfg(e.calendar).role;
    if (role === 'birthdays') return ['__bday'];
    if (role === 'holidays') return ['__holiday'];
    return e.people.length ? e.people : ['family'];
  }
  function colorClass(e, P) { const p = P[eventPeople(e)[0]]; return 'c-' + (p ? p.color : 'gray'); }
  function iconHtml(e, n) {
    const c = calCfg(e.calendar);
    return e.icon && CAL_ICONS[e.icon] ? CAL_ICONS[e.icon](n, c.label || e.icon) : '';
  }
  /** "30m", "1h", "1h 30m" for timed events; nothing for all-day or zero-length ones. */
  function durationText(e) {
    if (e.allDay || !e.start || !e.end) return '';
    const m = Math.round((Date.parse(e.end) - Date.parse(e.start)) / 60000);
    if (m <= 0) return '';
    if (m < 60) return m + 'm';
    if (m >= 24 * 60) return Math.round(m / 1440) + 'd';
    return Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  }
  function timeParts(e) {
    if (e.allDay || !e.start) return null;
    const d = new Date(e.start);
    const [t, ap] = fmt(d, { hour: 'numeric', minute: '2-digit', hour12: true }).split(' ');
    return { t, ap };
  }


  // ---------- week as a time grid (like Google Calendar) ----------
  const partsFmt = new Map();
  function localParts(iso) {
    const zone = tz();
    if (!partsFmt.has(zone)) partsFmt.set(zone, new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
    const p = Object.fromEntries(partsFmt.get(zone).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, mins: (+p.hour % 24) * 60 + +p.minute };
  }

  /** Google-style overlap: events that overlap share a group; each gets a column, later ones cascade on top. */
  function layoutDay(items) {
    items.sort((a, b) => a.s - b.s || b.e - a.e);
    const groups = [];
    let cur = null;
    for (const it of items) {
      if (!cur || it.s >= cur.end) { cur = { end: it.e, items: [] }; groups.push(cur); }
      cur.end = Math.max(cur.end, it.e);
      cur.items.push(it);
    }
    for (const g of groups) {
      const colEnds = [];
      for (const it of g.items) {
        let c = colEnds.findIndex((end) => end <= it.s);
        if (c < 0) { c = colEnds.length; colEnds.push(0); }
        colEnds[c] = it.e;
        it.col = c;
      }
      const n = colEnds.length;
      for (const it of g.items) {
        it.left = (it.col / n) * 100;
        it.width = it.col === n - 1 ? 100 - it.left : Math.min(100 - it.left, (1.7 / n) * 100);
      }
    }
    return items;
  }

  function timelineHtml(days, today, P, dayHead) {
    const covers = (e, d) => e.date <= d && e.endDate >= d;
    // Timed pieces per day (events crossing midnight are split).
    const perDay = days.map((d) => data.events.filter((e) => !e.allDay && e.start && covers(e, d)).map((e) => {
      const a = localParts(e.start), b = localParts(e.end || e.start);
      const s = a.date === d ? a.mins : 0;
      let en = b.date === d ? b.mins : 1440;
      if (en <= s) en = Math.min(1440, s + 30);
      return { s, e: en, ev: e };
    }));
    const allDay = days.map((d) => data.events.filter((e) => (e.allDay || !e.start) && covers(e, d)));
    // Hours shown: at least 7 AM to 9 PM, widened to fit the events.
    const all = perDay.flat();
    const lo = Math.min(7 * 60, ...all.map((x) => Math.floor(x.s / 60) * 60));
    const hi = Math.max(21 * 60, ...all.map((x) => Math.ceil(x.e / 60) * 60));
    const span = hi - lo;
    const pct = (m) => ((m - lo) / span) * 100;
    const adRows = Math.min(3, Math.max(0, ...allDay.map((a) => a.length)));
    const adH = adRows ? adRows * 24 + 4 : 0;
    const hours = [];
    for (let m = lo; m <= hi; m += 60) hours.push(m);
    const hourLines = hours.map((m) => `<div class="hl" style="top:${pct(m)}%"></div>`).join('');
    const label = (m) => { const h = (m / 60) % 24; return h === 0 ? '12a' : h < 12 ? h + 'a' : h === 12 ? '12p' : (h - 12) + 'p'; };

    const gutter = `<div class="tcol wcol gutter"><div class="wh"><span>&nbsp;</span><b>&nbsp;</b></div><div class="adrow" style="height:${adH}px"></div>
      <div class="tbody">${hours.slice(0, -1).map((m) => `<div class="hlab" style="top:${pct(m)}%">${label(m)}</div>`).join('')}</div></div>`;

    const nowP = localParts(new Date().toISOString());
    const cols = days.map((d, i) => {
      const ad = allDay[i];
      const adHtml = ad.slice(0, adRows).map((e) => `<div class="ad ${colorClass(e, P)}">${esc(e.title)}</div>`).join('')
        + (ad.length > adRows ? `<div class="admore">+${ad.length - adRows}</div>` : '');
      const blocks = layoutDay(perDay[i]).map((it) => {
        const top = pct(it.s), h = Math.max(pct(it.e) - top, 100 * 20 / span);
        const tp = timeParts(it.ev);
        const short = (it.e - it.s) < 50;
        return `<div class="tb ${colorClass(it.ev, P)} ${short ? 'short' : ''}" style="top:${top}%;height:${h}%;left:${it.left}%;width:${it.width}%;z-index:${2 + it.col}">
          ${short
            ? `<span class="tn">${esc(it.ev.title)}</span><span class="tt">${tp ? tp.t : ''}</span>`
            : `<span class="tt">${tp ? tp.t : ''}${iconHtml(it.ev, 11)}</span><span class="tn">${esc(it.ev.title)}</span>`}</div>`;
      }).join('');
      const nowLine = d === today && nowP.date === d && nowP.mins >= lo && nowP.mins <= hi ? `<div class="now" style="top:${pct(nowP.mins)}%"></div>` : '';
      return `<div class="tcol wcol ${d === today ? 'today' : ''}">${dayHead(d)}<div class="adrow" style="height:${adH}px">${adHtml}</div>
        <div class="tbody">${hourLines}${blocks}${nowLine}</div></div>`;
    }).join('');
    return gutter + cols;
  }

  // ---------- night mode ----------
  function applyTheme() {
    const now = wall(new Date(), tz());
    const mins = now.getHours() * 60 + now.getMinutes();
    const sunrise = minutesOf(data?.weather?.today.sunrise || '07:00');
    const sunset = minutesOf(data?.weather?.today.sunset || '17:00');
    const start = data?.settings.schedule.nightStart === '8pm' ? 20 * 60 : sunset;
    const forced = new URLSearchParams(location.search).get('theme');
    const dark = forced ? forced === 'dark' : (mins >= start || mins < sunrise);
    const theme = dark ? 'dark' : 'light';
    if (!forced) { try { localStorage.setItem('macboard-theme', theme); } catch { /* storage off */ } }
    if (document.documentElement.dataset.theme !== theme) {
      document.documentElement.dataset.theme = theme;
      themeMap();
    }
  }

  // ---------- clock + world ----------
  function renderClock() {
    const now = new Date();
    const [t, ap] = fmt(now, { hour: 'numeric', minute: '2-digit', hour12: true }).split(' ');
    $('weekday').textContent = fmt(now, { weekday: 'long' });
    $('time').textContent = t;
    $('ampm').textContent = ap;
    $('date').textContent = fmt(now, { month: 'long', day: 'numeric', year: 'numeric' });
    if (!data) return;
    const home = wall(now, tz());
    const rows = data.settings.worldClock.map((z) => {
      const [zt, zap] = fmt(now, { hour: 'numeric', minute: '2-digit', hour12: true }, z.tz).split(' ');
      const h = wall(now, z.tz).getHours();
      const off = Math.round((wall(now, z.tz) - home) / 3600000);
      const night = h < 6 || h >= 19;
      return `<div class="zone"><span class="dot" style="background:var(${night ? '--zone-night' : '--zone-day'})">${night ? MOON : SUN_SM}</span>
        <div><div class="city">${esc(z.city)}</div><div class="meta">${fmt(now, { weekday: 'short' }, z.tz)} · ${off >= 0 ? '+' : '-'}${Math.abs(off)}h</div></div>
        <div class="zt">${zt}<small>${zap}</small></div></div>`;
    }).join('');
    $('world').innerHTML = `<div class="label" style="margin-bottom:4px">World clock</div>${rows}`;
  }

  // ---------- banner ----------
  function renderBanner() {
    const pill = $('pill');
    const list = data?.announcements || [];
    if (!list.length) { pill.hidden = true; return; }
    const a = list[bannerIdx % list.length];
    pill.hidden = false;
    pill.textContent = a.text;
    pill.classList.toggle('alert', a.kind === 'weather');
  }

  // ---------- weather ----------
  function renderWeather() {
    const w = data.weather;
    if (!w) { $('weather').innerHTML = '<div class="empty">Weather unavailable</div>'; return; }
    const lo = Math.min(...w.days.map((d) => d.lo)), hi = Math.max(...w.days.map((d) => d.hi)), H = 58;
    const days = w.days.map((d) => {
      const top = Math.round((hi - d.hi) / Math.max(1, hi - lo) * H);
      const bot = Math.round((hi - d.lo) / Math.max(1, hi - lo) * H);
      const name = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(d.date + 'T00:00:00Z'));
      return `<div class="wx-day"><div class="d">${name}</div>${wxIcon(d.code, 32)}<div class="hi">${d.hi}°</div>
        <div class="bar"><i style="top:${top}px;height:${Math.max(8, bot - top)}px"></i></div>
        <div class="lo">${d.lo}°</div><div class="p">${d.pop >= 30 ? d.pop + '%' : ''}</div></div>`;
    }).join('');
    const n = w.now, t = w.today;
    const cell = (k, v) => `<div><div class="k">${k}</div><div class="v">${v}</div></div>`;
    $('weather').innerHTML = `
      <div class="wx-now">
        <div class="wx-top">${wxIcon(n.code, 62, isNightNow())}<span class="wx-temp">${n.temp}°</span>
          <div class="wx-cond"><b>${wxText(n.code)}</b><span>Feels like ${n.feels}°</span><span>H ${t.hi}° · L ${t.lo}°</span></div></div>
        <div class="wx-grid">${cell('Wind', `${n.windDir} ${n.windMph} mph`)}${cell('Humidity', n.humidity + '%')}${cell('Precip', t.pop + '%')}
          ${cell('UV', t.uv)}${cell('Sunrise', to12(t.sunrise))}${cell('Sunset', to12(t.sunset))}</div>
      </div>
      <div class="vr"></div>
      <div class="wx-week"><div class="label">Next 7 days</div><div class="wx-days">${days}</div></div>`;
  }

  // ---------- calendar ----------
  function renderCalendar() {
    const P = personMap();
    const today = localDate(new Date());
    const tomorrow = addDays(today, 1);
    const isBday = (e) => calCfg(e.calendar).role === 'birthdays';
    const covers = (e, d) => e.date <= d && e.endDate >= d;

    // Birthdays strip
    const b = (data.birthdays || []).slice(0, 3).map((x) => {
      const dd = dayDiff(today, x.date);
      const dname = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(x.date + 'T00:00:00Z'));
      const when = dd === 0 ? 'Today!' : dd === 1 ? 'Tomorrow · ' + dname.split(', ')[1] : dname.replace(',', ' ·');
      return `<div class="bday"><b>${esc(x.name)}</b><span>${esc(when)}</span></div>`;
    }).join('');
    $('bdays').innerHTML = `${CAKE}<span class="h">Birthdays</span>${b || '<div class="bday"><span>None in the next few weeks</span></div>'}`;

    // Today agenda
    const todays = data.events.filter((e) => covers(e, today) && !isBday(e));
    const MAX = 7;
    const evHtml = todays.slice(0, MAX).map((e) => {
      const tp = timeParts(e);
      const avs = eventPeople(e).filter((p) => P[p] && !p.startsWith('__')).map((p) =>
        `<span class="av c-${P[p].color}">${esc(P[p].initials)}</span>`).join('');
      return `<div class="ev ${colorClass(e, P)}">
        <div class="tm">${tp ? `<b>${tp.t}</b><span>${tp.ap}</span>` : '<span class="ad">All day</span>'}</div>
        <div class="stripe"></div>
        <div class="ti">${iconHtml(e, 19)}<span>${esc(e.title)}</span></div>
        <div class="avs">${avs}</div></div>`;
    }).join('');
    const tmr = data.events.filter((e) => e.date === tomorrow && !isBday(e)).slice(0, 3).map((e) => {
      const tp = timeParts(e);
      return `<div class="tmr ${colorClass(e, P)}"><span class="d"></span><span class="w">${tp ? tp.t + ' ' + tp.ap : 'All day'}</span><span>${esc(e.title)}</span></div>`;
    }).join('');
    $('agenda').innerHTML = `
      <div class="head"><b>Today</b><span>${todays.length ? todays.length + (todays.length === 1 ? ' event' : ' events') : 'Nothing scheduled'}</span></div>
      ${evHtml}${todays.length > MAX ? `<div class="more">+${todays.length - MAX} more</div>` : ''}
      ${tmr ? `<div class="tmr-h">Tomorrow</div>${tmr}` : ''}`;

    // Week
    // Which days: full week (Sun-Sat), weekdays (Mon-Fri; next week's on weekends), or today + 4.
    const dow = new Date(today + 'T00:00:00Z').getUTCDay();
    const view = data.settings.weekView || 'week';
    const first = view === 'next5' ? today
      : view === 'weekdays' ? addDays(today, dow === 0 ? 1 : dow === 6 ? 2 : 1 - dow)
      : addDays(today, -dow);
    const count = view === 'week' ? 7 : 5;
    const days = Array.from({ length: count }, (_, i) => addDays(first, i));
    const dayHead = (d) => `<div class="wh"><span>${new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'))}</span><b>${Number(d.slice(8))}</b></div>`;
    const weekEl = $('week');
    if (data.settings.weekStyle === 'timeline') {
      weekEl.classList.add('timeline');
      weekEl.style.gridTemplateColumns = `30px repeat(${count}, minmax(0, 1fr))`;
      weekEl.innerHTML = timelineHtml(days, today, P, dayHead);
    } else {
      weekEl.classList.remove('timeline');
      weekEl.style.gridTemplateColumns = `repeat(${count}, minmax(0, 1fr))`;
      weekEl.innerHTML = days.map((d) => {
        const items = data.events.filter((e) => covers(e, d)).map((e) => {
          const tp = timeParts(e);
          const dur = durationText(e);
          return `<div class="wi ${colorClass(e, P)}"><div class="wt">${tp ? tp.t : 'All day'}${dur ? `<span class="wd">${dur}</span>` : ''}${iconHtml(e, 13)}</div><div class="wn">${esc(e.title)}</div></div>`;
        }).join('');
        return `<div class="wcol ${d === today ? 'today' : ''}">${dayHead(d)}${items}</div>`;
      }).join('');
    }

    // Key
    const people = data.settings.people.map((p) => `<span class="c-${p.color}"><i></i>${esc(p.name)}</span>`).join('');
    const icons = data.settings.calendars.filter((c) => c.icon && CAL_ICONS[c.icon])
      .map((c) => `<span style="color:var(--sub)">${CAL_ICONS[c.icon](14, c.label)}${esc(c.label || c.id)}</span>`).join('');
    $('key').innerHTML = `${people}<span class="c-bday"><i></i>Birthday</span>${icons ? '<span class="sep"></span>' + icons : ''}`;
  }

  // ---------- traffic ----------
  const tripColor = (r) => (r < 1.15 ? 'green' : r < 1.4 ? 'amber' : 'red');

  // Custom map styles matched to the dashboard's day and night palettes. Clutter (POIs, transit, local labels) hidden.
  const st = (featureType, elementType, color, extra) => ({ ...(featureType && { featureType }), ...(elementType && { elementType }), stylers: [color ? { color } : extra] });
  const MAP_STYLES = {
    light: [
      st(null, 'geometry', '#eef1f5'), st(null, 'labels.icon', null, { visibility: 'off' }),
      st(null, 'labels.text.fill', '#6b7280'), st(null, 'labels.text.stroke', '#eef1f5'),
      st('administrative.land_parcel', 'labels', null, { visibility: 'off' }),
      st('poi', 'labels', null, { visibility: 'off' }), st('poi', 'geometry', '#e9edf2'),
      st('poi.park', 'geometry', '#e3eae6'),
      st('road', 'geometry', '#ffffff'), st('road.arterial', 'labels.text.fill', '#6b7280'),
      st('road.highway', 'geometry', '#dfe3ea'), st('road.highway', 'labels.text.fill', '#4b5563'),
      st('road.local', 'labels', null, { visibility: 'off' }),
      st('transit', null, null, { visibility: 'off' }),
      st('water', 'geometry', '#d6e4f5'), st('water', 'labels.text.fill', '#3b6ea5')
    ],
    dark: [
      st(null, 'geometry', '#10141c'), st(null, 'labels.icon', null, { visibility: 'off' }),
      st(null, 'labels.text.fill', '#8a92a2'), st(null, 'labels.text.stroke', '#10141c'),
      st('administrative.land_parcel', 'labels', null, { visibility: 'off' }),
      st('poi', 'labels', null, { visibility: 'off' }), st('poi', 'geometry', '#141923'),
      st('poi.park', 'geometry', '#131a1f'),
      st('road', 'geometry', '#1f2532'), st('road.arterial', 'labels.text.fill', '#6b7280'),
      st('road.highway', 'geometry', '#2a3242'), st('road.highway', 'labels.text.fill', '#8a92a2'),
      st('road.local', 'labels', null, { visibility: 'off' }),
      st('transit', null, null, { visibility: 'off' }),
      st('water', 'geometry', '#0e1c30'), st('water', 'labels.text.fill', '#6b8bb5')
    ]
  };
  let gmap = null;
  let mapState = 'none'; // none | loading | ready | failed

  function loadMap() {
    if (mapState !== 'none' || !data?.mapsKey) return;
    mapState = 'loading';
    window.__macboardMap = () => {
      try {
        // Centered on the home city set in the admin page.
        const loc = data.settings.location;
        const thin = (data.settings.trafficMap?.lines || 'thin') === 'thin';
        const c = { lat: loc.lat, lng: loc.lon, zoom: (data.settings.trafficMap?.zoom || 10) + (thin ? 1 : 0) };
        const el = document.createElement('div');
        el.className = thin ? 'gmap thin' : 'gmap';
        $('mapbox').innerHTML = '';
        $('mapbox').appendChild(el);
        gmap = new google.maps.Map(el, {
          center: { lat: c.lat, lng: c.lng }, zoom: c.zoom,
          disableDefaultUI: true, gestureHandling: 'none', keyboardShortcuts: false, clickableIcons: false,
          backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--map-bg').trim(),
          styles: MAP_STYLES[document.documentElement.dataset.theme] || MAP_STYLES.light
        });
        new google.maps.TrafficLayer().setMap(gmap);
        fitMap();
        mapState = 'ready';
        // Refresh the traffic tiles every 5 minutes.
        setInterval(() => { const z = gmap.getZoom(); gmap.setZoom(z + 0.0001); gmap.setZoom(z); }, 5 * 60 * 1000);
      } catch (e) { mapState = 'failed'; console.error('map', e); renderTraffic(); }
    };
    window.gm_authFailure = () => { mapState = 'failed'; gmap = null; renderTraffic(); };
    const sc = document.createElement('script');
    sc.async = true;
    sc.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(data.mapsKey)}&v=weekly&loading=async&callback=__macboardMap`;
    sc.onerror = () => { mapState = 'failed'; renderTraffic(); };
    document.head.appendChild(sc);
  }

  // Show home and every place, as tightly as the box allows (less empty lake).
  function fitMap() {
    const pts = data?.mapPoints || [];
    if (!gmap || data.settings.trafficMap?.fit === false || pts.length < 2) return;
    const b = new google.maps.LatLngBounds();
    pts.forEach((p) => b.extend(p));
    const k = (data.settings.trafficMap?.lines || 'thin') === 'thin' ? 2 : 1;
    // Little padding on the east side: past the easternmost place is usually just lake.
    gmap.fitBounds(b, { top: 18 * k, bottom: 18 * k, left: 18 * k, right: 6 * k });
  }

  function themeMap() {
    if (gmap) gmap.setOptions({ styles: MAP_STYLES[document.documentElement.dataset.theme] || MAP_STYLES.light });
  }

  function fallbackMap(trips) {
    const a = trips[0], b = trips[1];
    const lineA = a ? `var(--line-${tripColor(a.ratio)})` : 'var(--line-green)';
    const lineB = b ? `var(--line-${tripColor(b.ratio)})` : 'var(--line-green)';
    const label = (x, y, t, fill = 'var(--map-label)', size = 9, weight = 400) =>
      `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" font-family="Plus Jakarta Sans, sans-serif">${t}</text>`;
    return `<svg class="map" viewBox="0 0 240 210" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Traffic near home">
      <rect width="240" height="210" fill="var(--map-bg)"/>
      <rect x="200" y="0" width="40" height="210" fill="var(--map-lake)"/>
      <path d="M0 44H200M0 104H200M0 164H200" stroke="var(--map-road)" stroke-width="5"/>
      <path d="M196 0C192 80 190 140 185 210" stroke="var(--map-road)" stroke-width="5" fill="none"/>
      <path d="M78 0C75 70 72 140 66 210" stroke="${lineB}" stroke-width="6" fill="none" stroke-linecap="round"/>
      <path d="M142 0C145 45 148 85 152 118" stroke="var(--line-green)" stroke-width="6" fill="none" stroke-linecap="round"/>
      <path d="M152 118C156 150 160 180 165 210" stroke="${lineA}" stroke-width="6" fill="none" stroke-linecap="round"/>
      <circle cx="18" cy="22" r="6" fill="var(--sub)" stroke="var(--map-bg)" stroke-width="2"/>
      ${label(27, 26, 'Parents', 'var(--map-label)', 10, 700)}
      <circle cx="110" cy="76" r="9" fill="var(--pin)" stroke="var(--map-bg)" stroke-width="3"/>
      ${label(100, 98, 'Home', 'var(--text)', 11, 700)}
      ${label(4, 60, 'Lake Cook')}${label(4, 120, 'Dundee')}${label(4, 180, 'Willow')}
      ${label(84, 202, 'I-294')}${label(168, 150, 'I-94')}${label(204, 80, 'Lake', 'var(--lake-label)')}
    </svg>`;
  }

  function renderTraffic() {
    const trips = data.trips || [];
    const worst = trips.slice().sort((x, y) => y.ratio - x.ratio)[0];
    $('traffic-status').innerHTML = worst && worst.ratio >= 1.4 ? `<b style="color:var(--red)">Heavy toward ${esc(worst.label)}</b>`
      : worst && worst.ratio >= 1.15 ? `<b style="color:var(--amber)">Some delays</b>` : trips.length ? `<b style="color:var(--green)">Roads clear</b>` : '';
    if (data.mapsKey && mapState !== 'failed') { loadMap(); if (mapState === 'ready') fitMap(); }
    else $('mapbox').innerHTML = fallbackMap(trips);
    $('trips').innerHTML = trips.length
      ? trips.slice(0, 4).map((t) => `<div class="trip"><span>${esc(t.label)}</span><b style="color:var(--${tripColor(t.ratio)})">${t.minutes}<small>min</small></b></div>`).join('')
      : `<div class="empty">${data.tripsPaused ? 'Drive times pause overnight' : 'No drive times right now'}</div>`;
  }

  // ---------- markets ----------
  function renderMarkets() {
    const q = data.markets || [];
    if (!q.length) { $('markets').innerHTML = '<div class="empty">Markets unavailable</div>'; return; }
    const money = (m) => m.prefix + m.price.toLocaleString('en-US', { maximumFractionDigits: m.price >= 1000 ? 0 : 2 });
    const pct = (m) => `<em class="${m.changePct >= 0 ? 'up' : 'down'}">${m.changePct >= 0 ? '+' : ''}${m.changePct.toFixed(1)}% · 30d</em>`;
    // Both lines as % change from their first day, on one scale.
    const norm = q.slice(0, 2).map((m) => m.series.map((v) => (v / m.series[0] - 1) * 100));
    const all = norm.flat(); const mn = Math.min(...all, 0), mx = Math.max(...all, 0);
    const pts = (s) => s.map((v, i) => `${(i / Math.max(1, s.length - 1) * 280).toFixed(1)},${(36 - (v - mn) / Math.max(0.01, mx - mn) * 32).toFixed(1)}`).join(' ');
    const colors = ['var(--btc)', 'var(--sp)'];
    const lines = norm.map((s, i) => `<polyline points="${pts(s)}" fill="none" stroke="${colors[i]}" stroke-width="2.5" stroke-linejoin="round"/>`).join('');
    const block = (m, i, right) => `<div class="mq" style="${right ? 'text-align:right' : ''}"><span><span style="color:${colors[i]}">●</span> ${esc(m.label)}</span><b>${money(m)}</b>${pct(m)}</div>`;
    $('markets').innerHTML = `${block(q[0], 0)}<svg viewBox="0 0 280 40" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>${q[1] ? block(q[1], 1, true) : ''}`;
  }

  // ---------- photos ----------
  function nextPhoto() {
    const list = data?.photos || [];
    const el = $('photo');
    if (!list.length) { el.innerHTML = ''; el.textContent = 'Add a Google Photos album in the admin page'; return; }
    if (photoOrder.length !== list.length) {
      photoOrder = list.slice().sort(() => Math.random() - 0.5);
      photoIdx = 0;
    }
    const key = photoOrder[photoIdx++ % photoOrder.length];
    const url = /^https?:/.test(key) ? key : 'photo/' + encodeURIComponent(key);
    const img = new Image();
    img.onload = () => {
      // Photos close to the frame's shape fill it. Others (portrait in a landscape frame, panoramas)
      // are shown whole, over a blurred, zoomed copy of themselves that fills the rest.
      const box = el.getBoundingClientRect();
      const fits = Math.abs(Math.log((img.naturalWidth / img.naturalHeight) / (box.width / box.height))) < Math.log(1.3);
      const slide = document.createElement('div');
      slide.className = 'slide';
      slide.innerHTML = fits ? `<div class="fg" style="background-image:url('${url}');background-size:cover"></div>`
        : `<div class="bg" style="background-image:url('${url}')"></div><div class="fg" style="background-image:url('${url}')"></div>`;
      if (!el.querySelector('.slide')) el.textContent = '';
      el.appendChild(slide);
      requestAnimationFrame(() => requestAnimationFrame(() => slide.classList.add('on')));
      setTimeout(() => { el.querySelectorAll('.slide').forEach((s) => { if (s !== slide) s.remove(); }); }, 1400);
    };
    img.src = url;
  }

  // ---------- data loop ----------
  async function load() {
    try {
      const res = await fetch('api/dashboard', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const next = await res.json();
      if (version && next.version !== version && next.version !== 'dev') { quietReload(); return; }
      version = next.version;
      const first = !data;
      data = next;
      if (data.errors?.length) console.warn('macboard:', data.errors);
      applyTheme(); renderClock(); renderBanner(); renderWeather(); renderCalendar(); renderTraffic(); renderMarkets();
      if (first) { const b = $('boot'); if (b) { b.classList.add('gone'); setTimeout(() => b.remove(), 800); }
        nextPhoto(); setInterval(nextPhoto, (data.settings.photos?.intervalMinutes || 10) * 60 * 1000); }
    } catch (e) {
      console.error('macboard load failed', e);
    }
  }

  // Quick check every 30s: reload on a new deploy or when "Refresh" is pressed in the admin page.
  let refreshMark = null;
  async function ping() {
    try {
      const p = await fetch('api/ping', { cache: 'no-store' }).then((r) => r.json());
      if (refreshMark !== null && p.refresh && p.refresh !== refreshMark) { quietReload(); return; }
      if (version && p.version !== version && p.version !== 'dev') { quietReload(); return; }
      refreshMark = p.refresh || '';
    } catch { /* offline; try again later */ }
  }

  fit();
  renderClock();
  load();
  ping();
  setInterval(ping, 30 * 1000);
  setInterval(load, 5 * 60 * 1000);
  setInterval(() => { renderClock(); if (data) { applyTheme(); } }, 15 * 1000);
  setInterval(() => { bannerIdx++; renderBanner(); }, 8000);
  setInterval(() => { if (data) renderCalendar(); }, 10 * 60 * 1000); // roll "today" over at midnight
})();
