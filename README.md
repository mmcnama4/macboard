# macboard

The McNamara family wall dashboard.

- **dash.mcnamaras.net** is the admin page (Google sign-in through Cloudflare Access, Matt and Mari): screens and their links, messages, schedule, on/off and refresh.
- **dash.mcnamaras.net/b/&lt;screen id&gt;/** is each wall screen. The long random id is the key, so the screen needs no sign-in.

- **Clock and world clock** (Paris, Los Angeles, Skopje, Hong Kong, Kuala Lumpur)
- **Weather**: today in detail plus 7 days, from Open-Meteo (free, no key)
- **Calendar**: today's agenda, tomorrow, the week, color-coded by person, with icons for Precision Colors and No Cold Feet events
- **Birthdays** strip and automatic **heads-up messages** (family all-day events, birthdays, District 27 days off, holidays, NWS weather alerts)
- **Traffic**: live Google traffic map styled to match the theme, plus drive times to the Loop, O'Hare, the office and the parents (Google Routes API)
- **Markets**: BTC and the S&P 500 over 30 days
- **Photo album** from a Cloudflare R2 bucket
- **Night mode** from sunset (or 8 PM) to sunrise, and a screen **sleep schedule** the Pi follows

| Day | Night |
|---|---|
| ![Day](docs/screenshot-day.png) | ![Night](docs/screenshot-night.png) |

*(Preview mode with sample data.)*

## How it fits together

```
Raspberry Pi ── Chromium kiosk ──> dash.mcnamaras.net/b/<id>/   (Cloudflare Worker)
     │                                ├── api/dashboard  everything the screen shows
     └── every 2 min: api/screen       ├── api/ping       reload on deploy or "Refresh now"
                                      └── api/screen     on or off right now
Phone/laptop ── Google sign-in ──> dash.mcnamaras.net  (admin page + /api/admin/*)
config/settings.json holds people, calendars, places; KV holds screens and admin changes.
```

Secrets (calendar addresses, home address, keys) are Cloudflare secrets, never in this repo.

## First-time Cloudflare setup

Needs Node 20+ and the `mcnamaras.net` zone in your Cloudflare account.

```bash
npm install
npx wrangler login

# One-time resources
npx wrangler r2 bucket create dash-photos
npx wrangler kv namespace create DASH_KV     # paste the printed id into wrangler.jsonc

# Secrets
npx wrangler secret put CALENDAR_URLS        # see below
npx wrangler secret put HOME_ADDRESS         # street address, start point for drive times
npx wrangler secret put GOOGLE_MAPS_KEY      # optional; Routes API key for drive times
npx wrangler secret put GOOGLE_MAPS_BROWSER_KEY  # optional; Maps JavaScript API key for the live traffic map

npm run deploy
```

Admin sign-in: a Cloudflare Access application for `dash.mcnamaras.net` (Household policy), plus a Bypass application for `dash.mcnamaras.net/b`. Put the admin application's audience tag in `ACCESS_AUD` in `wrangler.jsonc`. The Worker checks the Access token itself, and `workers_dev` is off so there's no way around it.

### CALENDAR_URLS

A JSON object mapping each calendar `id` in `config/settings.json` to its **secret iCal address**:

```json
{
  "matt": "https://calendar.google.com/calendar/ical/.../private-.../basic.ics",
  "pc": "https://calendar.google.com/calendar/ical/.../basic.ics",
  "ncf": "https://...",
  "mari": "https://...",
  "family": "https://...",
  "birthdays": "https://..."
}
```

Where to find it: Google Calendar on the web → Settings → pick the calendar → **Integrate calendar** → **Secret address in iCal format**. For Google Workspace accounts (Precision Colors, No Cold Feet), the admin console has to allow external sharing for the secret address to appear. The US holidays calendar is public and already set in `settings.json`.

Changes to a calendar usually show up within a few minutes.

### Google Maps key (drive times)

Google Cloud Console → create a project → enable **Routes API** → create an API key restricted to the Routes API. Drive times refresh every 10 minutes and only while the screen is awake (about 4 routes x 6 per hour x 16.5 hours a day). Check current Routes API pricing and set a budget alert.

### Traffic map

The map uses the Maps JavaScript API with the traffic layer, with custom day and night styles matched to the dashboard (points of interest, transit and small-street labels hidden). Center and zoom are `trafficMap` in `settings.json`. The browser key is sent to the page, so restrict it in Google Cloud to the `dash.mcnamaras.net/*` referrer. Without a key, a simple drawn map is shown instead.

### Photos

Upload to the `dash-photos` bucket in the Cloudflare dashboard (R2 → dash-photos → Upload), or:

```bash
npx wrangler r2 object put dash-photos/beach-2026.jpg --file ./beach-2026.jpg --remote
```

The screen shuffles them and changes every 10 minutes. Landscape photos fit best.

## Changing things

Everything you'd normally tweak is in **`config/settings.json`**: people and colors, which calendars belong to whom, calendar icons, world clock cities, drive-time places, market symbols, night mode start, sleep and wake times, message sources. Edit, then `npm run deploy`. The screen notices the new version and reloads itself.

Kids' events on the shared family calendar are matched by title: `Jake - Lego club` shows in Jake's color as "Lego club", and anything with "kids" in it goes to both (see `personRules`).

One-off messages, the sleep schedule, night mode, message sources, screen on/off and refresh are all in the admin page.

School days off for District 27 are in `data/school-nb27.json`. Update once a year from the district calendar.

## The wall screen

See **[pi/CHECKLIST.md](pi/CHECKLIST.md)**: flash a new card, swap it into the DAKboard display, run `pi/setup.sh`.

## Development

```bash
npm run demo        # local preview with sample data: admin at http://localhost:8787, screen at /b/demo00000000000000000000/
npm run dev         # local, with real data (needs a .dev.vars file with the secrets)
npm test            # calendar parsing and message tests
npm run typecheck
```

Add `?theme=dark` or `?theme=light` to the address to preview a theme.

## Next

- Edit people, calendars and places from the admin page
- District 27 calendar feed if the district publishes one
