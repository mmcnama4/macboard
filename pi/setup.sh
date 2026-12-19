#!/usr/bin/env bash
# macboard kiosk setup for the DAKboard Wall Display v2 Plus (or any Raspberry Pi + screen).
# Run on the Pi, as the normal user (not root), on a fresh Raspberry Pi OS (64-bit, with desktop).
# Copy this file onto the memory card's boot partition after flashing (see pi/CHECKLIST.md), then over SSH:
#
#   bash /boot/firmware/setup.sh --key YOUR_DASH_TOKEN --rotate 90 --tailscale
#
# Options:
#   --url URL        Dashboard address (default https://dash.mcnamaras.net)
#   --key TOKEN      The DASH_TOKEN secret, so the screen can open the private page
#   --rotate DEG     0, 90, 180 or 270. 90 or 270 for portrait (default 90)
#   --tailscale      Also install Tailscale for remote access (you approve it in the browser)
#   --lock           Last step only: make the memory card read-only to protect it from wear
set -euo pipefail

URL="https://dash.mcnamaras.net"
KEY=""
ROTATE="90"
TAILSCALE=0
LOCK=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --key) KEY="$2"; shift 2 ;;
    --rotate) ROTATE="$2"; shift 2 ;;
    --tailscale) TAILSCALE=1; shift ;;
    --lock) LOCK=1; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

if [[ $EUID -eq 0 ]]; then echo "Run as your normal user, not with sudo."; exit 1; fi
USER_NAME="$(id -un)"
MODEL="$(tr -d '\0' < /proc/device-tree/model 2>/dev/null || echo unknown)"
echo "==> macboard setup on: $MODEL"

if [[ $LOCK -eq 1 ]]; then
  echo "==> Turning on the read-only overlay. Changes after this are kept in memory only."
  echo "    To make changes later: sudo raspi-config nonint do_overlayfs 1 && sudo reboot"
  sudo raspi-config nonint do_overlayfs 0
  echo "==> Done. Rebooting in 5 seconds."
  sleep 5; sudo reboot
fi

[[ -n "$KEY" ]] || { echo "Missing --key (the DASH_TOKEN)."; exit 1; }
case "$ROTATE" in 0) TRANSFORM=normal ;; 90|180|270) TRANSFORM="$ROTATE" ;; *) echo "--rotate must be 0, 90, 180 or 270"; exit 1 ;; esac

echo "==> Installing packages"
sudo apt-get update -y
CHROMIUM_PKG=chromium
apt-cache show chromium >/dev/null 2>&1 || CHROMIUM_PKG=chromium-browser
sudo apt-get install -y "$CHROMIUM_PKG" wlr-randr curl jq

echo "==> Desktop auto-login, Wayland (labwc), no screen blanking"
sudo raspi-config nonint do_boot_behaviour B4   # desktop, auto-login
sudo raspi-config nonint do_wayland W3 2>/dev/null || true   # labwc where supported
sudo raspi-config nonint do_blanking 1 2>/dev/null || true   # disable blanking

echo "==> Saving settings to /etc/macboard.conf"
sudo tee /etc/macboard.conf >/dev/null <<EOF
MACBOARD_URL="$URL"
MACBOARD_KEY="$KEY"
MACBOARD_TRANSFORM="$TRANSFORM"
EOF
sudo chmod 640 /etc/macboard.conf
sudo chgrp "$USER_NAME" /etc/macboard.conf

echo "==> Kiosk launcher"
sudo tee /usr/local/bin/macboard-kiosk >/dev/null <<'EOF'
#!/usr/bin/env bash
# Starts the dashboard full screen and restarts the browser if it ever quits.
source /etc/macboard.conf
sleep 3
OUT="$(wlr-randr 2>/dev/null | awk '/^[A-Za-z]/{print $1; exit}')"
[[ -n "$OUT" ]] && wlr-randr --output "$OUT" --transform "$MACBOARD_TRANSFORM" || true
# Wait for the network so the first page load works.
for _ in $(seq 1 60); do curl -fsS -o /dev/null "$MACBOARD_URL/health" && break; sleep 2; done
CHROME="$(command -v chromium || command -v chromium-browser)"
while true; do
  "$CHROME" --kiosk --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \
    --disable-features=Translate,TranslateUI --overscroll-history-navigation=0 --password-store=basic \
    --check-for-update-interval=31536000 --autoplay-policy=no-user-gesture-required \
    --ozone-platform=wayland "$MACBOARD_URL/?k=$MACBOARD_KEY"
  sleep 5
done
EOF
sudo chmod 755 /usr/local/bin/macboard-kiosk

mkdir -p "$HOME/.config/labwc"
AUTOSTART="$HOME/.config/labwc/autostart"
touch "$AUTOSTART"
grep -q macboard-kiosk "$AUTOSTART" || echo "/usr/local/bin/macboard-kiosk &" >> "$AUTOSTART"

echo "==> Screen sleep schedule (asks the dashboard every 2 minutes)"
sudo tee /usr/local/bin/macboard-screen >/dev/null <<'EOF'
#!/usr/bin/env bash
# Turns the display off or on to match the schedule set on dash.mcnamaras.net.
source /etc/macboard.conf
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}"
WANT="$(curl -fsS -m 10 -H "x-dash-key: $MACBOARD_KEY" "$MACBOARD_URL/api/screen" | jq -r '.on' 2>/dev/null || echo unknown)"
[[ "$WANT" == "true" || "$WANT" == "false" ]] || exit 0
OUT="$(wlr-randr 2>/dev/null | awk '/^[A-Za-z]/{print $1; exit}')"
[[ -n "$OUT" ]] || exit 0
ENABLED="$(wlr-randr 2>/dev/null | awk -v o="$OUT" '$1==o{f=1} f&&/Enabled:/{print $2; exit}')"
if [[ "$WANT" == "false" && "$ENABLED" == "yes" ]]; then
  wlr-randr --output "$OUT" --off
elif [[ "$WANT" == "true" && "$ENABLED" != "yes" ]]; then
  wlr-randr --output "$OUT" --on --transform "$MACBOARD_TRANSFORM"
fi
EOF
sudo chmod 755 /usr/local/bin/macboard-screen

mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/macboard-screen.service" <<'EOF'
[Unit]
Description=macboard screen schedule

[Service]
Type=oneshot
ExecStart=/usr/local/bin/macboard-screen
EOF
cat > "$HOME/.config/systemd/user/macboard-screen.timer" <<'EOF'
[Unit]
Description=Check the macboard screen schedule every 2 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
EOF
systemctl --user daemon-reload
systemctl --user enable macboard-screen.timer
sudo loginctl enable-linger "$USER_NAME"

echo "==> Nightly reboot at 3:30 AM"
echo "30 3 * * * root /sbin/shutdown -r now" | sudo tee /etc/cron.d/macboard-reboot >/dev/null

echo "==> Keep logs in memory to spare the memory card"
sudo sed -i 's/^#\?Storage=.*/Storage=volatile/' /etc/systemd/journald.conf

if [[ $TAILSCALE -eq 1 ]]; then
  echo "==> Installing Tailscale (official installer)"
  curl -fsSL https://tailscale.com/install.sh | sh
  echo "==> Open the link below to add this screen to your Tailscale account:"
  sudo tailscale up --ssh --hostname macboard
fi

echo
echo "All set. Reboot to start the dashboard:  sudo reboot"
echo "When everything looks right, protect the memory card:  bash setup.sh --lock"
