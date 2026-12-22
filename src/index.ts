import schoolData from '../data/school-nb27.json';
import type { Dashboard, Env, Settings } from './types';
import { addDays, json, localDate } from './util';
import { fetchCalendars, loadCalendar } from './sources/calendar';
import { fetchAlerts, fetchWeather } from './sources/weather';
import { fetchMarkets } from './sources/markets';
import { fetchTrips, placePoints } from './sources/traffic';
import { listPhotos, servePhoto, listAlbumPhotos } from './sources/photos';
import { buildAnnouncements, upcomingBirthdays, type SchoolDay } from './announce';
import { demoDashboard } from './demo';
import { accessEmail } from './access';
import { findBoard, listBoards, newBoardId, saveBoards, touchSeen } from './boards';
import { applyChanges, COLORS, forScreen, geocode, getOverride, Invalid, loadSettings, merge } from './config';

type EnvWithVersion = Env & { CF_VERSION?: { id: string } };

const ASSET_RE = /^(app\.js|styles\.css|setup\.sh|splash\/(boot-(0|90|180|270)|wallpaper-(portrait|landscape))\.png)$/;
const DEMO_ID = 'demo00000000000000000000';

export default {
  async fetch(req: Request, env: EnvWithVersion, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === '/health') return new Response('ok');

    // One calendar feed, parsed in its own invocation (called by this Worker through SELF).
    if (path === '/__calendar' && req.method === 'POST' && env.INTERNAL_KEY && req.headers.get('x-internal') === env.INTERNAL_KEY) {
      const b = await req.json() as { cal: any; from: string; to: string; timezone: string; personRules: any[] };
      try { return json(await loadCalendar(b.cal, b.from, b.to, { timezone: b.timezone, personRules: b.personRules })); }
      catch (e) { return json({ error: (e as Error).message }, { status: 502 }); }
    }
    const version = env.CF_VERSION?.id || 'dev';

    // ---------- Screens: /b/<id>/... (open; the long random id is the key) ----------
    const m = path.match(/^\/b\/([A-Za-z0-9]+)(\/.*)?$/);
    if (m) {
      const [, id, rest = ''] = m;
      const board = env.DEMO === '1' && id === DEMO_ID ? { id, name: 'Demo', createdAt: '' } : await findBoard(env.DASH_KV, id);
      if (!board) return new Response('Screen not found.', { status: 404, headers: { 'content-type': 'text/plain' } });
      if (rest === '') return Response.redirect(`${url.origin}/b/${id}/`, 302);
      if (rest === '/') return env.ASSETS.fetch(new Request(new URL('/', url), req));
      const asset = rest.slice(1);
      if (ASSET_RE.test(asset)) return env.ASSETS.fetch(new Request(new URL('/' + asset, url), req));
      const settings = await loadSettings(env, id);
      if (rest === '/api/dashboard') {
        const dash = env.DEMO === '1' && id === DEMO_ID ? demoDashboard(settings, version) : await buildDashboard(env, settings, version, id, ctx);
        dash.settings = forScreen(dash.settings);
        dash.mapsKey = env.GOOGLE_MAPS_BROWSER_KEY || undefined;
        return json(dash);
      }
      if (rest === '/api/ping' || rest === '/api/screen') {
        const kv = env.DASH_KV;
        const [force, refresh] = kv ? await Promise.all([kv.get(`force:${id}`), kv.get(`refresh:${id}`)]) : [null, null];
        if (kv) await touchSeen(kv, id).catch(() => {});
        const sched = screenScheduledOn(settings);
        const on = force === 'on' ? true : force === 'off' ? false : sched.on;
        return json({ on, version, refresh: refresh || '', sleep: settings.schedule.sleep, wake: settings.schedule.wake, now: sched.now });
      }
      if (rest.startsWith('/photo/')) return servePhoto(env.PHOTOS, decodeURIComponent(rest.slice('/photo/'.length)));
      return new Response('Not found', { status: 404 });
    }

    // ---------- Admin: everything else, behind Cloudflare Access ----------
    let email: string | null = 'local-dev';
    if (env.ACCESS_AUD && env.ACCESS_TEAM_DOMAIN) {
      email = await accessEmail(req, env.ACCESS_TEAM_DOMAIN, env.ACCESS_AUD);
      if (!email) return new Response('Sign in required.', { status: 401, headers: { 'content-type': 'text/plain' } });
    } else if (env.DEMO !== '1') {
      return new Response('Admin sign-in is not configured.', { status: 503, headers: { 'content-type': 'text/plain' } });
    }

    if (path === '/' || path === '/admin') return env.ASSETS.fetch(new Request(new URL('/admin', url), req));
    if (path.startsWith('/api/admin/')) {
      try { return await admin(req, env, email, path.slice('/api/admin/'.length), url); }
      catch (e) { if (e instanceof Invalid) return json({ error: e.message }, { status: 400 }); throw e; }
    }
    return env.ASSETS.fetch(req);
  }
};

async function admin(req: Request, env: Env, email: string, route: string, url: URL): Promise<Response> {
  const kv = env.DASH_KV;
  if (!kv) return json({ error: 'KV not bound' }, { status: 500 });
  const body = req.method === 'GET' ? null : await req.json().catch(() => ({})) as Record<string, any>;
  const boards = await listBoards(kv);

  if (route === 'state' && req.method === 'GET') {
    const list = await Promise.all(boards.map(async (b) => ({
      ...b,
      force: (await kv.get(`force:${b.id}`)) || 'auto',
      lastSeen: Number(await kv.get(`seen:${b.id}`)) || null
    })));
    const id = url.searchParams.get('board') || boards[0]?.id;
    const board = boards.find((b) => b.id === id);
    if (!board) return json({ email, boards: list, colors: COLORS });
    const settings = await loadSettings(env, board.id);
    // Links saved as secrets before calendars were editable here.
    let secretUrls: Record<string, string> = {};
    try { secretUrls = env.CALENDAR_URLS ? JSON.parse(env.CALENDAR_URLS) : {}; } catch { /* ignore */ }
    const config = {
      ...settings,
      personRules: undefined,
      homeAddress: settings.homeAddress || env.HOME_ADDRESS || '',
      calendars: settings.calendars.map((c) => ({ ...c, url: c.url || secretUrls[c.id] || '' }))
    };
    return json({
      email, boards: list, board: board.id, colors: COLORS, config,
      message: await kv.get(`message:${board.id}`, 'json'), screen: screenScheduledOn(settings)
    });
  }

  if (route === 'geocode' && req.method === 'GET') return json(await geocode(url.searchParams.get('q') || ''));

  if (route === 'boards' && req.method === 'POST') {
    const name = String(body?.name || 'Screen').trim().slice(0, 60) || 'Screen';
    const board = { id: newBoardId(), name, createdAt: new Date().toISOString() };
    const from = boards.find((b) => b.id === body?.copyFrom);
    if (from) await kv.put(`config:${board.id}`, JSON.stringify(await getOverride(kv, from.id)));
    await saveBoards(kv, [...boards, board]);
    return json(board);
  }

  const bm = route.match(/^boards\/([A-Za-z0-9]+)(?:\/(refresh|power|config|message))?$/);
  if (bm) {
    const [, id, action] = bm;
    const board = boards.find((b) => b.id === id);
    if (!board) return json({ error: 'Screen not found' }, { status: 404 });
    if (!action && req.method === 'PATCH') {
      board.name = String(body?.name || board.name).trim().slice(0, 60) || board.name;
      await saveBoards(kv, boards);
      return json(board);
    }
    if (!action && req.method === 'DELETE') {
      await saveBoards(kv, boards.filter((b) => b.id !== id));
      await Promise.all([`force:${id}`, `refresh:${id}`, `seen:${id}`, `config:${id}`, `message:${id}`].map((k) => kv.delete(k)));
      return json({ ok: true });
    }
    if (action === 'refresh' && req.method === 'POST') {
      await kv.put(`refresh:${id}`, String(Date.now()), { expirationTtl: 86400 });
      return json({ ok: true });
    }
    if (action === 'power' && req.method === 'POST') {
      const mode = String(body?.mode);
      if (mode === 'auto') await kv.delete(`force:${id}`);
      else if (mode === 'on' || mode === 'off') await kv.put(`force:${id}`, mode);
      else return json({ error: 'mode must be auto, on or off' }, { status: 400 });
      return json({ ok: true, mode });
    }
    if (action === 'message' && req.method === 'PUT') {
      const text = String(body?.text || '').trim().slice(0, 80);
      if (!text) { await kv.delete(`message:${id}`); return json({ ok: true, cleared: true }); }
      const until = typeof body?.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.until) ? body.until : undefined;
      await kv.put(`message:${id}`, JSON.stringify({ text, until, by: email }));
      return json({ ok: true });
    }
    if (action === 'config' && req.method === 'PUT') {
      const current = await getOverride(kv, id);
      const next = applyChanges(current, body || {}, merge(current));
      await kv.put(`config:${id}`, JSON.stringify(next));
      return json({ ok: true });
    }
  }

  return json({ error: 'not found' }, { status: 404 });
}

export function screenScheduledOn(settings: Settings, at = new Date()) {
  const now = new Intl.DateTimeFormat('en-GB', { timeZone: settings.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  const { sleep, wake } = settings.schedule;
  const on = sleep > wake ? (now >= wake && now < sleep) : (now >= wake || now < sleep);
  return { on, now };
}

async function buildDashboard(env: Env, settings: Settings, version: string, boardId: string, ctx: ExecutionContext): Promise<Dashboard> {
  const errors: string[] = [];
  const tz = settings.timezone;
  const today = localDate(new Date(), tz);
  const dow = new Date(today + 'T00:00:00Z').getUTCDay();
  const sunday = addDays(today, -dow);

  let urls: Record<string, string> = {};
  try { urls = env.CALENDAR_URLS ? JSON.parse(env.CALENDAR_URLS) : {}; } catch { errors.push('CALENDAR_URLS is not valid JSON'); }

  const from = sunday, to = addDays(today, 35);
  const parseOne = async (cal: Settings['calendars'][number] & { url: string }) => {
    if (!env.SELF || !env.INTERNAL_KEY) return loadCalendar(cal, from, to, settings);
    const res = await env.SELF.fetch('https://macboard.internal/__calendar', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-internal': env.INTERNAL_KEY },
      body: JSON.stringify({ cal, from, to, timezone: settings.timezone, personRules: settings.personRules })
    });
    const j = await res.json().catch(() => ({ error: `HTTP ${res.status}` })) as any;
    if (!res.ok || !Array.isArray(j)) throw new Error(j?.error || `HTTP ${res.status}`);
    return j;
  };

  const settle = async <T>(name: string, p: Promise<T>, fallback: T): Promise<T> => {
    try { return await p; } catch (e) { errors.push(`${name}: ${(e as Error).message}`); return fallback; }
  };

  const [cal, weather, alerts, markets, trips, photos, message] = await Promise.all([
    settle('calendar', fetchCalendars(settings, urls, sunday, addDays(today, 35), parseOne, (p) => ctx.waitUntil(p)), { events: [], errors: [] }),
    settle('weather', fetchWeather(settings), null),
    settle('alerts', fetchAlerts(settings), []),
    settle('markets', fetchMarkets(settings.markets), []),
    // Skip paid traffic lookups while the screen is asleep.
    settle('traffic', (async () => {
      const home = settings.homeAddress || env.HOME_ADDRESS;
      // Skip paid lookups while the screen is asleep, except once if the map has no place positions yet.
      if (screenScheduledOn(settings).on || !(await placePoints(settings.places, home, env.DASH_KV))) {
        return fetchTrips(settings.places, home, env.GOOGLE_MAPS_KEY, env.DASH_KV, settings.timezone);
      }
      return [];
    })(), []),
    settle('photos', Promise.all([listPhotos(env.PHOTOS), listAlbumPhotos(settings.photos.albums || [], env.DASH_KV)]).then(([a, b]) => [...a, ...b]), []),
    env.DASH_KV ? env.DASH_KV.get(`message:${boardId}`, 'json').catch(() => null) as Promise<{ text: string; until?: string } | null> : Promise.resolve(null)
  ]);
  errors.push(...cal.errors);

  return {
    version,
    generatedAt: new Date().toISOString(),
    settings,
    weather,
    alerts,
    events: cal.events.filter((e) => e.date <= addDays(sunday, 14)), // up to next week (5-day views on weekends)
    birthdays: upcomingBirthdays(cal.events, settings, today),
    markets,
    trips,
    tripsPaused: !screenScheduledOn(settings).on && !trips.length,
    mapPoints: (await placePoints(settings.places, settings.homeAddress || env.HOME_ADDRESS, env.DASH_KV)) || undefined,
    photos,
    announcements: buildAnnouncements({ today, settings, events: cal.events, school: (schoolData as { days: SchoolDay[] }).days, alerts, message }),
    errors
  };
}
