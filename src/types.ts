export interface Env {
  ASSETS: Fetcher;
  PHOTOS?: R2Bucket;
  DASH_KV?: KVNamespace;
  /** "1" serves made-up sample data, for local preview. */
  DEMO?: string;
  /** Cloudflare Access team domain, e.g. weathered-wave-be37.cloudflareaccess.com (admin sign-in). */
  ACCESS_TEAM_DOMAIN?: string;
  /** Audience tag of the macboard admin Access application. */
  ACCESS_AUD?: string;
  /** JSON object mapping calendar id (from settings) to its secret iCal address. */
  CALENDAR_URLS?: string;
  /** Home street address, the starting point for drive times. */
  HOME_ADDRESS?: string;
  /** Google Maps Platform key with the Routes API enabled (server side, drive times). */
  GOOGLE_MAPS_KEY?: string;
  /** Google Maps JavaScript API key for the live traffic map (sent to the page; restrict it to dash.mcnamaras.net). */
  GOOGLE_MAPS_BROWSER_KEY?: string;
  /** This Worker, so a heavy calendar can be parsed in its own invocation. */
  SELF?: Fetcher;
  /** Shared secret for that internal call. */
  INTERNAL_KEY?: string;
}

export interface Person { id: string; name: string; initials: string; color: string }
export interface CalendarConfig {
  id: string;
  person?: string;
  role?: 'birthdays' | 'holidays';
  icon?: 'drop' | 'sock';
  label?: string;
  url?: string;
  announce?: boolean;
}
export interface PersonRule { pattern: string; people: string[]; strip?: boolean }
export interface Place { label: string; destination: string }
export interface Market { label: string; symbol: string; prefix?: string }

export interface Settings {
  timezone: string;
  location: { name: string; lat: number; lon: number };
  worldClock: { city: string; tz: string }[];
  people: Person[];
  calendars: CalendarConfig[];
  personRules: PersonRule[];
  /** fit: show home and every place; otherwise centered on home at zoom. */
  /** Week grid: Sun-Sat, Mon-Fri, or today and the next 4 days. */
  weekView?: 'week' | 'weekdays' | 'next5';
  /** Week grid style: stacked list, or a time grid where block height shows length. */
  weekStyle?: 'list' | 'timeline';
  trafficMap: { zoom: number; lines?: 'thin' | 'regular'; fit?: boolean };
  /** Starting point for drive times (falls back to the HOME_ADDRESS secret). */
  homeAddress?: string;
  places: Place[];
  markets: Market[];
  schedule: { nightStart: 'sunset' | '8pm'; sleep: string; wake: string };
  announcements: {
    leadDays: number;
    family: boolean;
    birthdays: boolean;
    school: boolean;
    holidays: boolean;
    weatherAlerts: boolean;
  };
  photos: { intervalMinutes: number; albums?: string[] };
}

export interface CalEvent {
  id: string;
  title: string;
  /** Local date the event starts on, YYYY-MM-DD in the dashboard's time zone. */
  date: string;
  /** Last local date the event covers (inclusive). Same as date for most events. */
  endDate: string;
  allDay: boolean;
  /** ISO instant, timed events only. */
  start?: string;
  end?: string;
  calendar: string;
  people: string[];
  icon?: string;
}

export interface Weather {
  now: { temp: number; feels: number; code: number; humidity: number; windMph: number; windDir: string };
  today: { hi: number; lo: number; pop: number; uv: number; sunrise: string; sunset: string };
  days: { date: string; code: number; hi: number; lo: number; pop: number }[];
}

export interface Alert { event: string; headline: string; severity: string; ends?: string }

export interface MarketQuote { label: string; prefix: string; price: number; changePct: number; series: number[] }

export interface Trip { label: string; minutes: number; ratio: number; from?: { lat: number; lng: number }; to?: { lat: number; lng: number } }

export interface Announcement { text: string; kind: string; priority: number }

export interface Dashboard {
  version: string;
  generatedAt: string;
  settings: Settings;
  weather: Weather | null;
  alerts: Alert[];
  events: CalEvent[];
  birthdays: { name: string; date: string }[];
  markets: MarketQuote[];
  trips: Trip[];
  /** Drive-time lookups are skipped while the screen is asleep. */
  tripsPaused?: boolean;
  /** Home and places, for fitting the traffic map. */
  mapPoints?: { lat: number; lng: number }[];
  photos: string[];
  /** Browser key for the traffic map, if set. */
  mapsKey?: string;
  announcements: Announcement[];
  errors: string[];
}
