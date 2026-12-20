import baseSettings from '../config/settings.json';
import schoolData from '../data/school-nb27.json';
import type { Dashboard, Env, Settings } from './types';
import { addDays, json, localDate } from './util';
import { fetchCalendars } from './sources/calendar';
import { fetchAlerts, fetchWeather } from './sources/weather';
import { fetchMarkets } from './sources/markets';
import { fetchTrips } from './sources/traffic';
import { listPhotos, servePhoto } from './sources/photos';
import { buildAnnouncements, upcomingBirthdays, type SchoolDay } from './announce';
import { demoDashboard } from './demo';

type EnvWithVersion = Env & { CF_VERSION?: { id: string } };
const COOKIE = 'macboard';

export default {
  async fetch(req: Request, env: EnvWithVersion): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/health') return new Response('ok');

    // Access: open https://dash.mcnamaras.net/?k=<DASH_TOKEN> once; a year-long cookie does the rest.
    if (env.DASH_TOKEN) {
      const k = url.searchParams.get('k') || req.headers.get('x-dash-key');
      if (k === env.DASH_TOKEN && url.searchParams.has('k')) {
        url.searchParams.delete('k');
        return new Response(null, {
          status: 302,
          headers: {
            location: url.pathname + (url.search || ''),
            'set-cookie': `${COOKIE}=${env.DASH_TOKEN}; Max-Age=31536000; Path=/; HttpOnly; Secure; SameSite=Lax`
          }
        });
      }
      const cookie = (req.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
      const ok = k === env.DASH_TOKEN || cookie?.slice(COOKIE.length + 1) === env.DASH_TOKEN;
      if (!ok) return new Response('This dashboard is private.', { status: 401, headers: { 'content-type': 'text/plain' } });
    }

    const settings = await loadSettings(env);
    const version = env.CF_VERSION?.id || 'dev';

    if (url.pathname === '/api/dashboard') {
      const dash = env.DEMO === '1' ? demoDashboard(settings, version) : await buildDashboard(env, settings, version);
      dash.mapsKey = env.GOOGLE_MAPS_BROWSER_KEY || undefined;
      return json(dash);
    }

    // The Pi asks this every few minutes to decide whether the screen should be on.
    if (url.pathname === '/api/screen') {
      const forced = env.DASH_KV ? await env.DASH_KV.get('screen:force') : null; // "on" | "off" | null
      const { on, now } = screenScheduledOn(settings);
      return json({ on: forced ? forced === 'on' : on, sleep: settings.schedule.sleep, wake: settings.schedule.wake, version, now });
    }

    if (url.pathname.startsWith('/photo/')) {
      return servePhoto(env.PHOTOS, decodeURIComponent(url.pathname.slice('/photo/'.length)));
    }

    return env.ASSETS.fetch(req);
  }
};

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
    screenScheduledOn(settings).on ? settle('traffic', fetchTrips(settings.places, env.HOME_ADDRESS, env.GOOGLE_MAPS_KEY), []) : Promise.resolve([]),
    settle('photos', listPhotos(env.PHOTOS), []),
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
