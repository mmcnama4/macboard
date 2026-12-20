import baseSettings from '../config/settings.json';
import schoolData from '../data/school-nb27.json';
import type { Dashboard, Env, Settings } from './types';
import { addDays, json, localDate } from './util';
import { fetchCalendars } from './sources/calendar';
import { fetchAlerts, fetchWeather } from './sources/weather';
import { fetchMarkets } from './sources/markets';
import { fetchTrips } from './sources/traffic';
import { listPhotos, servePhoto, listAlbumPhotos, isAlbumUrl } from './sources/photos';
import { buildAnnouncements, upcomingBirthdays, type SchoolDay } from './announce';
import { demoDashboard } from './demo';
import { accessEmail } from './access';
import { findBoard, listBoards, newBoardId, saveBoards, touchSeen } from './boards';

type EnvWithVersion = Env & { CF_VERSION?: { id: string } };

const ASSET_RE = /^(app\.js|styles\.css)$/;

export default {
  async fetch(req: Request, env: EnvWithVersion): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === '/health') return new Response('ok');

    const settings = await loadSettings(env);
    const version = env.CF_VERSION?.id || 'dev';

    // ---------- Screens: /b/<id>/... (open; the long random id is the key) ----------
    const m = path.match(/^\/b\/([A-Za-z0-9]+)(\/.*)?$/);
    if (m) {
      const [, id, rest = ''] = m;
      const board = env.DEMO === '1' && id === 'demo00000000000000000000'
        ? { id, name: 'Demo', createdAt: '' }
        : await findBoard(env.DASH_KV, id);
      if (!board) return new Response('Screen not found.', { status: 404, headers: { 'content-type': 'text/plain' } });
      if (rest === '') return Response.redirect(`${url.origin}/b/${id}/`, 302);
      if (rest === '/') return env.ASSETS.fetch(new Request(new URL('/', url), req));
      const asset = rest.slice(1);
      if (ASSET_RE.test(asset)) return env.ASSETS.fetch(new Request(new URL('/' + asset, url), req));
      if (rest === '/api/dashboard') {
        const dash = env.DEMO === '1' ? demoDashboard(settings, version) : await buildDashboard(env, settings, version);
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
    if (path.startsWith('/api/admin/')) return admin(req, env, settings, email, path.slice('/api/admin/'.length));
    return env.ASSETS.fetch(req);
  }
};

async function admin(req: Request, env: Env, settings: Settings, email: string, route: string): Promise<Response> {
  const kv = env.DASH_KV;
  if (!kv) return json({ error: 'KV not bound' }, { status: 500 });
  const body = req.method === 'GET' ? null : await req.json().catch(() => ({})) as Record<string, unknown>;
  const boards = await listBoards(kv);

  if (route === 'state' && req.method === 'GET') {
    const extra = await Promise.all(boards.map(async (b) => ({
      ...b,
      force: (await kv.get(`force:${b.id}`)) || 'auto',
      lastSeen: Number(await kv.get(`seen:${b.id}`)) || null
    })));
    return json({ email, boards: extra, settings, message: await kv.get('message', 'json'), screen: screenScheduledOn(settings) });
  }

  if (route === 'boards' && req.method === 'POST') {
    const name = String(body?.name || 'Screen').slice(0, 60);
    const board = { id: newBoardId(), name, createdAt: new Date().toISOString() };
    await saveBoards(kv, [...boards, board]);
    return json(board);
  }

  const bm = route.match(/^boards\/([A-Za-z0-9]+)(?:\/(refresh|power))?$/);
  if (bm) {
    const [, id, action] = bm;
    const board = boards.find((b) => b.id === id);
    if (!board) return json({ error: 'not found' }, { status: 404 });
    if (!action && req.method === 'PATCH') {
      board.name = String(body?.name || board.name).slice(0, 60);
      await saveBoards(kv, boards);
      return json(board);
    }
    if (!action && req.method === 'DELETE') {
      await saveBoards(kv, boards.filter((b) => b.id !== id));
      await Promise.all([`force:${id}`, `refresh:${id}`, `seen:${id}`].map((k) => kv.delete(k)));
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
  }

  if (route === 'message' && req.method === 'PUT') {
    const text = String(body?.text || '').trim().slice(0, 80);
    if (!text) { await kv.delete('message'); return json({ ok: true, cleared: true }); }
    const until = typeof body?.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.until) ? body.until : undefined;
    await kv.put('message', JSON.stringify({ text, until, by: email }));
    return json({ ok: true });
  }

  if (route === 'settings' && req.method === 'PUT') {
    // Only the parts the admin page edits; everything else stays in config/settings.json.
    const current = ((await kv.get('settings', 'json')) || {}) as Partial<Settings>;
    const next: Partial<Settings> = { ...current };
    if (body?.schedule) {
      const s = body.schedule as Settings['schedule'];
      const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
      if (!hm.test(s.sleep) || !hm.test(s.wake) || !['sunset', '8pm'].includes(s.nightStart)) return json({ error: 'bad schedule' }, { status: 400 });
      next.schedule = { nightStart: s.nightStart, sleep: s.sleep, wake: s.wake };
    }
    if (body?.announcements) {
      const a = body.announcements as Record<string, unknown>;
      const keys = ['family', 'birthdays', 'school', 'holidays', 'weatherAlerts'] as const;
      next.announcements = { ...settings.announcements };
      for (const k of keys) if (typeof a[k] === 'boolean') next.announcements[k] = a[k] as boolean;
    }
    if (body?.photos) {
      const ph = body.photos as { albums?: unknown; intervalMinutes?: unknown };
      const albums = (Array.isArray(ph.albums) ? ph.albums : [])
        .map((u: unknown) => String(u).trim()).filter(Boolean);
      if (albums.length > 5 || albums.some((u: string) => !isAlbumUrl(u))) return json({ error: 'Use a Google Photos shared album link (photos.app.goo.gl/... or photos.google.com/share/...)' }, { status: 400 });
      const mins = Number(ph.intervalMinutes) || settings.photos.intervalMinutes;
      next.photos = { intervalMinutes: Math.min(120, Math.max(1, Math.round(mins))), albums };
      await kv.delete('albumcache');
    }
    await kv.put('settings', JSON.stringify(next));
    return json({ ok: true });
  }

  return json({ error: 'not found' }, { status: 404 });
}

export function screenScheduledOn(settings: Settings, at = new Date()) {
  const now = new Intl.DateTimeFormat('en-GB', { timeZone: settings.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  const { sleep, wake } = settings.schedule;
  const on = sleep > wake ? (now >= wake && now < sleep) : (now >= wake || now < sleep);
  return { on, now };
}

async function loadSettings(env: Env): Promise<Settings> {
  const base = baseSettings as unknown as Settings;
  if (!env.DASH_KV) return base;
  // Admin page (v2) saves overrides here; anything not overridden comes from config/settings.json.
  const override = await env.DASH_KV.get('settings', 'json').catch(() => null) as Partial<Settings> | null;
  return override ? { ...base, ...override } : base;
}

async function buildDashboard(env: Env, settings: Settings, version: string): Promise<Dashboard> {
  const errors: string[] = [];
  const tz = settings.timezone;
  const today = localDate(new Date(), tz);
  const dow = new Date(today + 'T00:00:00Z').getUTCDay();
  const sunday = addDays(today, -dow);

  let urls: Record<string, string> = {};
  try { urls = env.CALENDAR_URLS ? JSON.parse(env.CALENDAR_URLS) : {}; } catch { errors.push('CALENDAR_URLS is not valid JSON'); }

  const settle = async <T>(name: string, p: Promise<T>, fallback: T): Promise<T> => {
    try { return await p; } catch (e) { errors.push(`${name}: ${(e as Error).message}`); return fallback; }
  };

  const [cal, weather, alerts, markets, trips, photos, message] = await Promise.all([
    settle('calendar', fetchCalendars(settings, urls, sunday, addDays(today, 35)), { events: [], errors: [] }),
    settle('weather', fetchWeather(settings), null),
    settle('alerts', fetchAlerts(settings), []),
    settle('markets', fetchMarkets(settings.markets), []),
    // Skip paid traffic lookups while the screen is asleep.
    screenScheduledOn(settings).on ? settle('traffic', fetchTrips(settings.places, env.HOME_ADDRESS, env.GOOGLE_MAPS_KEY, env.DASH_KV, settings.timezone), []) : Promise.resolve([]),
    settle('photos', Promise.all([listPhotos(env.PHOTOS), listAlbumPhotos(settings.photos.albums || [], env.DASH_KV)]).then(([a, b]) => [...a, ...b]), []),
    env.DASH_KV ? env.DASH_KV.get('message', 'json').catch(() => null) as Promise<{ text: string; until?: string } | null> : Promise.resolve(null)
  ]);
  errors.push(...cal.errors);

  return {
    version,
    generatedAt: new Date().toISOString(),
    settings,
    weather,
    alerts,
    events: cal.events.filter((e) => e.date <= addDays(sunday, 7)),
    birthdays: upcomingBirthdays(cal.events, settings, today),
    markets,
    trips,
    photos,
    announcements: buildAnnouncements({ today, settings, events: cal.events, school: (schoolData as { days: SchoolDay[] }).days, alerts, message }),
    errors
  };
}
