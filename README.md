# macboard

The McNamara family wall dashboard, running on the old DAKboard Wall Display v2 Plus and hosted on Cloudflare Workers.

- **dash.mcnamaras.net** is the admin page: Google sign-in through Cloudflare Access (Matt and Mari). Each screen is a tab with its own settings.
- **dash.mcnamaras.net/b/&lt;screen id&gt;/** is a wall screen. The long random id is the key, so the screen needs no sign-in. The Kitchen/Office screen is `SQ5xsKXUhHUMFFtXgsyrUzrG`.

| Day | Night |
|---|---|
| ![Day](docs/screenshot-day.png) | ![Night](docs/screenshot-night.png) |

*(Preview mode with sample data.)*

## What's on the screen

Top to bottom, the same order as the admin page:

- **Clock and date** for the home city, with a **message bar** under the date (your own message, or automatic heads-ups)
- **World clock**: up to 5 cities
- **Weather**: today in detail plus 7 days (Open-Meteo, free). Moon icons after sunset.
- **Calendar**
  - Birthdays strip, a **Today** list (one third) and the **week** (two thirds)
  - Week shows Sun–Sat, Mon–Fri (next week's on weekends), or the next 5 days
  - Week style: **List** (with each event's length, like "1h 30m") or **Time grid** (Google Calendar style: events at their times, height shows length, overlaps cascade, red now line)
  - Color-coded by person, with icons for Precision Colors (drop) and No Cold Feet (sock) events
  - The same event on two calendars shows once
- **Photos** from Google Photos shared albums. Photos close to the frame's shape fill it; others show whole over a blurred copy of themselves. Crossfades.
- **Traffic**: live Google traffic map in the dashboard's colors, fitted to home and every place (or centered on home), thin lines by default. Drive times to each place (Google Routes API).
- **Markets**: two symbols (BTC and the S&P 500 by default) over 30 days
- **Night mode** from sunset (or 8 PM), and a screen **sleep schedule**
- A small macboard logo in the bottom-right corner. No mouse pointer.

Automatic messages (each can be turned off): family all-day events (3 days ahead), birthdays, District 27 days off, US holidays, National Weather Service alerts.

## How it fits together

```
Raspberry Pi ── Chromium kiosk ──> dash.mcnamaras.net/b/<id>/        (Cloudflare Worker "macboard")
     │                                ├── api/dashboard   everything the screen shows
     │                                ├── api/ping        every 30 s: reload on deploy or "Refresh now"
     └── every 2 min: api/screen       ├── api/screen      on or off right now
                                      ├── setup.sh        the Pi setup script
                                      └── splash/*.png    boot logo and loading logo
Phone/laptop ── Google sign-in ──> dash.mcnamaras.net (admin page + /api/admin/*)
```

- **Hosting:** Cloudflare account mmcnama4@gmail.com (not the Precision Colors account), zone `mcnamaras.net`. Workers Builds deploys every push to `main` of github.com/mmcnama4/macboard. `workers_dev` and preview URLs are off, so the only way in is the custom domain.
- **Settings:** `config/settings.json` is the starting point. Everything saved in the admin page is stored per screen in KV (`config:<screen id>`), whole sections at a time. New screens copy the current screen's settings.
- **KV (`DASH_KV`):** screens (`boards`), per-screen settings and messages, on/off and refresh flags, last-seen times, cached drive times and place positions (`trips:*`, `geo:*`), cached album photo lists (`album:*`).
- **Privacy:** screens never receive calendar links, the home address or album links. Those stay in KV or Cloudflare secrets. Nothing secret is in this repo.

### Calendars and the CPU limit

The free Workers plan gives each request about 10 ms of CPU. A personal Google calendar with years of history is megabytes of iCal and blew through that, so:

- `src/sources/ics.ts` is a small iCal reader (replaced ical.js). It skims each event with plain string search and only fully reads events near the requested window. It handles all-day, UTC and TZID times, RRULE (DAILY, WEEKLY, MONTHLY, YEARLY with INTERVAL, COUNT, UNTIL, BYDAY incl. 1SA/-1FR, BYMONTHDAY, BYMONTH, BYSETPOS, WKST), EXDATE, moved or cancelled occurrences and DURATION. It gave the same events as ical.js on the real feeds.
- Each calendar is parsed in its own Worker invocation (the `SELF` service binding, protected by the `INTERNAL_KEY` secret), so one huge feed can't fail the screen request.
- Each feed's parsed events are cached for 15 minutes in the Cache API, and the last copy is kept for a day and shown if a refresh fails.

### Drive times and Google costs

Every drive-time lookup is a billable Routes API request, so results are shared by all screens (KV), refreshed every 20 minutes at weekday rush hours (6–9 AM, 3–7 PM) and hourly otherwise, and skipped while the screen sleeps. That's roughly 3,800 requests a month. Check current Google pricing and keep a budget alert on the project.

## Cloudflare setup (already done; for rebuilding)

```bash
npm install
npx wrangler login
npx wrangler kv namespace create DASH_KV     # id goes in wrangler.jsonc

npx wrangler secret put GOOGLE_MAPS_BROWSER_KEY  # Maps JavaScript API key, for the traffic map
npx wrangler secret put GOOGLE_MAPS_KEY          # Routes API key, for drive times (server only)
npx wrangler secret put INTERNAL_KEY             # any long random string (openssl rand -hex 24)
npm run deploy
```

Optional fallbacks, used only until the admin page has saved its own values: `CALENDAR_URLS` (JSON of calendar id to iCal link) and `HOME_ADDRESS`.

**Admin sign-in:** a Cloudflare Access application "macboard admin" for `dash.mcnamaras.net` (Household policy, Google login), plus a Bypass application "macboard screens (open)" for `dash.mcnamaras.net/b`. The admin application's audience tag is `ACCESS_AUD` in `wrangler.jsonc`. The Worker checks the Access token itself.

**Google Cloud** (project "Dak Board Maps"): the browser key "Dakboard Traffic Map API" for the map, and "macboard Routes (server)", restricted to the Routes API, for drive times.

## Changing things

Almost everything is in the admin page, per screen:

- Screen name, link (copy and open icons), reload now, display on schedule, always on or off
- Home city (sets the clock, weather and sunset) and world clock cities, picked from a city search
- Message under the date, with an optional end date, and the automatic message sources
- People (name, color) and their calendars: tap a person, paste each calendar's **Secret address in iCal format** (Google Calendar → Settings → the calendar → Integrate calendar), choose an icon. Birthdays and holidays have their own chip.
- Week grid (Sun–Sat, Mon–Fri, next 5 days) and week style (List or Time grid)
- Google Photos shared album links and how often the photo changes
- Drive-time start address and places, what the map shows, thin or regular traffic lines
- Market symbols (Yahoo Finance symbols like BTC-USD, ^GSPC, AAPL)
- Night mode start and sleep/wake times

Changes reach the screen within 5 minutes; code deploys and "Refresh now" reload it within 30 seconds (without the logo flash).

Still in code: titles like `Jake - Lego club` go on that person's color with the name removed (made from each person's name automatically, plus `personRules` in `settings.json`), and **District 27 days off** in `data/school-nb27.json` (update once a year from the district calendar).

## The wall screen

Full steps: **[pi/CHECKLIST.md](pi/CHECKLIST.md)**. In short, on a fresh Raspberry Pi OS (64-bit, desktop) card, over SSH:

```bash
curl -fsSL https://dash.mcnamaras.net/b/SCREEN_ID/setup.sh -o ~/setup.sh
bash ~/setup.sh --url https://dash.mcnamaras.net/b/SCREEN_ID/ --rotate 90 --tailscale
bash ~/setup.sh --splash
sudo reboot
bash ~/setup.sh --lock        # last, once everything looks right
```

What the script sets up:

- **Kiosk session:** logs straight into a bare labwc session (no Raspberry Pi desktop or menu bar). It rotates the screen first, shows the logo as the background (swaybg), and opens Chromium on a small local logo page that hands over to the dashboard once the network is up. Chromium restarts if it ever quits.
- **No mouse pointer:** an invisible pointer theme (`~/.icons/macboard-hidden`, set in `~/.config/labwc/environment`). Delete that environment file and reboot to get the pointer back.
- **Sleep schedule:** a timer asks `api/screen` every 2 minutes and powers the display down or up with `wlopm`, which keeps the screen connected so it keeps its rotation. `kanshi` re-applies the rotation instantly if the monitor ever reconnects, and the check re-applies it too.
- **Upkeep:** nightly reboot at 3:30 AM, system logs kept in memory, optional Tailscale (`--tailscale`, Tailscale SSH on, hostname `macboard`; disable key expiry for it in the Tailscale admin console).
- **`--splash`:** macboard boot screen. Turns off the rainbow square, quiets the startup text and logos, installs a Plymouth theme showing the logo (pre-turned to match the screen rotation, `--splash-rotate` to override) and rebuilds the startup image. Undo lines are printed at the end.
- **`--kiosk`:** redoes just the kiosk session (pointer, startup) without the boot logo rebuild.
- **`--lock`:** makes the card read-only (overlay). Undo with `sudo raspi-config nonint do_overlayfs 1 && sudo reboot`. Admin page changes keep working while locked; changes on the Pi itself are lost at reboot.

### Locking and unlocking the card

The screen's card is **locked** (read-only) so everyday use doesn't wear it out. While locked, anything changed on the Pi itself is kept in memory only and wiped at the next reboot, including the nightly 3:30 AM one.

**No unlock needed** for anything in the admin page or anything deployed to the dashboard (layout, calendars, settings, photos). All of that comes from the cloud.

**Unlock only to change the Pi itself:** re-running the setup script with a new version (`--splash`, `--kiosk`, rotation), installing updates, or editing files on it.

```bash
ssh YOURUSER@macboard.local            # or ssh YOURUSER@macboard over Tailscale

# 1. Unlock (reboots)
sudo raspi-config nonint do_overlayfs 1 && sudo reboot

# 2. Reconnect and make the change, for example:
curl -fsSL https://dash.mcnamaras.net/b/SQ5xsKXUhHUMFFtXgsyrUzrG/setup.sh -o ~/setup.sh
bash ~/setup.sh --kiosk
sudo reboot

# 3. Lock again (reboots)
bash ~/setup.sh --lock
```

To check the current state: `grep -q boot=overlay /proc/cmdline && echo locked || echo unlocked`. The same switch is also in the menu: `sudo raspi-config`, then Performance Options, then Overlay File System.

The script is served from each screen's link (`public/setup.sh` is a copy of `pi/setup.sh`; the npm scripts refresh it, and both are committed). It's written for current Raspberry Pi OS, including the Debian 13 based release, where labwc is the only desktop.

## Development

```bash
npm run demo        # sample data, no sign-in: admin at http://localhost:8787, screen at /b/demo00000000000000000000/
npm run dev         # local with real data (needs .dev.vars, see .dev.vars.example)
npm test            # iCal reader, messages, traffic timing, photos, admin settings rules
npm run typecheck
```

Add `?theme=dark` or `?theme=light` to a screen address to preview a theme.

Logo and design mockups live on the design canvas "Family wall dashboard directions" (Logo A, Layout tiles, is the one in use). The boot and loading images in `public/splash/` are rendered from it with Plus Jakarta Sans 800: logo mark `#3B82F6`, `#F97316`, `#14B8A6` on `#0B0D12`.

## Ideas

- Admin rotation setting and a landscape layout, if a second screen goes up differently
- District 27 calendar feed if the district publishes one
- Remove the brief black flash between the local logo page and the dashboard
