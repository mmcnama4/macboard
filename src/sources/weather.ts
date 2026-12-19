import type { Alert, Settings, Weather } from '../types';
import { cached } from '../util';

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

/** Open-Meteo: free, no key. Includes sunrise and sunset, which drive night mode. */
export async function fetchWeather(s: Settings): Promise<Weather> {
  const { lat, lon } = s.location;
  return cached(`wx:${lat},${lon}`, 600, async () => {
    const u = new URL('https://api.open-meteo.com/v1/forecast');
    u.search = new URLSearchParams({
      latitude: String(lat), longitude: String(lon),
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,uv_index_max',
      temperature_unit: 'fahrenheit', wind_speed_unit: 'mph',
      timezone: s.timezone, forecast_days: '8'
    }).toString();
    const res = await fetch(u.toString());
    if (!res.ok) throw new Error(`weather HTTP ${res.status}`);
    const j = await res.json() as any;
    const c = j.current, d = j.daily;
    const time = (iso: string) => iso.slice(11, 16); // local HH:MM
    return {
      now: {
        temp: Math.round(c.temperature_2m), feels: Math.round(c.apparent_temperature),
        code: c.weather_code, humidity: Math.round(c.relative_humidity_2m),
        windMph: Math.round(c.wind_speed_10m), windDir: DIRS[Math.round(c.wind_direction_10m / 45) % 8]
      },
      today: {
        hi: Math.round(d.temperature_2m_max[0]), lo: Math.round(d.temperature_2m_min[0]),
        pop: d.precipitation_probability_max[0] ?? 0, uv: Math.round(d.uv_index_max[0] ?? 0),
        sunrise: time(d.sunrise[0]), sunset: time(d.sunset[0])
      },
      days: d.time.slice(1, 8).map((date: string, i: number) => ({
        date, code: d.weather_code[i + 1],
        hi: Math.round(d.temperature_2m_max[i + 1]), lo: Math.round(d.temperature_2m_min[i + 1]),
        pop: d.precipitation_probability_max[i + 1] ?? 0
      }))
    };
  });
}

/** National Weather Service active alerts for the house's location. Free, no key. */
export async function fetchAlerts(s: Settings): Promise<Alert[]> {
  const { lat, lon } = s.location;
  return cached(`nws:${lat},${lon}`, 300, async () => {
    const res = await fetch(`https://api.weather.gov/alerts/active?point=${lat},${lon}`, {
      headers: { 'user-agent': 'macboard family dashboard (dash.mcnamaras.net)', accept: 'application/geo+json' }
    });
    if (!res.ok) throw new Error(`alerts HTTP ${res.status}`);
    const j = await res.json() as any;
    return (j.features || []).map((f: any) => ({
      event: f.properties.event, headline: f.properties.headline,
      severity: f.properties.severity, ends: f.properties.ends || f.properties.expires
    }));
  });
}

/** Open-Meteo weather codes grouped into the four icons the dashboard draws. */
export function iconFor(code: number): 'sun' | 'partly' | 'cloud' | 'snow' | 'rain' {
  if (code === 0 || code === 1) return 'sun';
  if (code === 2) return 'partly';
  if ([71, 73, 75, 77, 85, 86].includes(code)) return 'snow';
  if (code >= 51 && code <= 82 || code >= 95) return 'rain';
  return 'cloud';
}
