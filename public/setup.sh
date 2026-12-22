#!/usr/bin/env bash
# macboard kiosk setup for the DAKboard Wall Display v2 Plus (or any Raspberry Pi + screen).
# Run on the Pi, as the normal user (not root), on a fresh Raspberry Pi OS (64-bit, with desktop).
# Copy this file onto the memory card's boot partition after flashing (see pi/CHECKLIST.md), then over SSH:
#
#   bash /boot/firmware/setup.sh --url https://dash.mcnamaras.net/b/SCREEN_ID/ --rotate 90 --tailscale
#
# Options:
#   --url URL        This screen's private link, from the admin page at dash.mcnamaras.net
#   --rotate DEG     0, 90, 180 or 270. 90 or 270 for portrait (default 90)
#   --tailscale      Also install Tailscale for remote access (you approve it in the browser)
#   --splash         Replace the Raspberry Pi boot screen with the macboard logo and hide the menu bar
#                    (run after setup, before --lock; reuses the saved link and rotation)
#   --splash-rotate DEG   Only if the boot logo shows sideways or upside down: 0, 90, 180 or 270
#   --lock           Last step only: make the memory card read-only to protect it from wear
set -euo pipefail

URL=""
ROTATE="90"
TAILSCALE=0
LOCK=0
SPLASH=0
SPLASH_ROTATE=""
ROTATE_SET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --rotate) ROTATE="$2"; ROTATE_SET=1; shift 2 ;;
    --splash) SPLASH=1; shift ;;
    --splash-rotate) SPLASH_ROTATE="$2"; shift 2 ;;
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

# Desktop picture and colors for the stock Raspberry Pi desktop (shown before the dashboard loads).
write_desktop_conf() {
  mkdir -p "$(dirname "$1")"
  printf '%s\n' '[*]' 'wallpaper_mode=fit' 'wallpaper_common=1' "wallpaper=$2" 'desktop_bg=#0b0d12' \
    'desktop_fg=#f3f4f6' 'desktop_shadow=#0b0d12' 'show_documents=0' 'show_trash=0' 'show_mounts=0' > "$1"
}

# Hide the Raspberry Pi menu bar (it reappears only if a mouse touches the screen edge).
hide_panel() {
  for f in "$HOME/.config/wf-panel-pi.ini" "$HOME/.config/wf-panel-pi/wf-panel-pi.ini"; do
    mkdir -p "$(dirname "$f")"; touch "$f"
    grep -q '^\[panel\]' "$f" || printf '[panel]\n' >> "$f"
    for kv in autohide=true autohide_duration=300; do
      k="${kv%%=*}"
      if grep -q "^$k=" "$f"; then sed -i "s/^$k=.*/$kv/" "$f"; else sed -i "/^\[panel\]/a $kv" "$f"; fi
    done
  done
}

if [[ $SPLASH -eq 1 ]]; then
  # Reuse the link and rotation saved by the main setup unless given again.
  if [[ -f /etc/macboard.conf ]]; then
    # shellcheck disable=SC1091
    source /etc/macboard.conf
    [[ -n "$URL" ]] || URL="$MACBOARD_URL"
    if [[ $ROTATE_SET -eq 0 ]]; then ROTATE="${MACBOARD_TRANSFORM:-90}"; [[ "$ROTATE" == normal ]] && ROTATE=0; fi
  fi
  [[ "$URL" =~ ^https://.+/b/[A-Za-z0-9]+/?$ ]] || { echo "Run the main setup first, or add --url with the screen link."; exit 1; }
  [[ "$URL" == */ ]] || URL="$URL/"
  BOOT_ROT="${SPLASH_ROTATE:-$ROTATE}"
  case "$BOOT_ROT" in 0|90|180|270) ;; *) echo "--splash-rotate must be 0, 90, 180 or 270"; exit 1 ;; esac
  ORIENT=portrait; [[ "$ROTATE" == 0 || "$ROTATE" == 180 ]] && ORIENT=landscape
  SHARE=/usr/local/share/macboard
  THEME=/usr/share/plymouth/themes/macboard

  echo "==> Downloading the macboard logo images"
  sudo mkdir -p "$SHARE" "$THEME"
  sudo curl -fsSL "${URL}splash/wallpaper-${ORIENT}.png" -o "$SHARE/wallpaper.png"
  sudo curl -fsSL "${URL}splash/boot-${BOOT_ROT}.png" -o "$THEME/boot.png"

  echo "==> Installing the boot screen tools"
  sudo apt-get install -y plymouth plymouth-themes

  echo "==> No rainbow square at power-on"
  CFG=/boot/firmware/config.txt; [[ -f $CFG ]] || CFG=/boot/config.txt
  grep -q '^disable_splash=1' "$CFG" || echo 'disable_splash=1' | sudo tee -a "$CFG" >/dev/null

  echo "==> Quiet startup (no scrolling text, no Raspberry Pi logos, no cursor)"
  CMD=/boot/firmware/cmdline.txt; [[ -f $CMD ]] || CMD=/boot/cmdline.txt
  [[ -f "$CMD.macboard-backup" ]] || sudo cp "$CMD" "$CMD.macboard-backup"
  LINE="$(tr -d '\n' < "$CMD")"
  LINE="${LINE//console=tty1/console=tty3}"
  for t in quiet splash loglevel=3 logo.nologo vt.global_cursor_default=0 plymouth.ignore-serial-consoles; do
    [[ " $LINE " == *" $t "* ]] || LINE="$LINE $t"
  done
  echo "$LINE" | sudo tee "$CMD" >/dev/null

  echo "==> macboard boot screen"
  printf '%s\n' '[Plymouth Theme]' 'Name=macboard' "Description=macboard logo on the dashboard's dark background" 'ModuleName=script' '' \
    '[script]' "ImageDir=$THEME" "ScriptFile=$THEME/macboard.script" | sudo tee "$THEME/macboard.plymouth" >/dev/null
  printf '%s\n' \
    '# Dark background with the logo image centered and scaled to fit the screen.' \
    'Window.SetBackgroundTopColor(0.043, 0.051, 0.071);' \
    'Window.SetBackgroundBottomColor(0.043, 0.051, 0.071);' \
    'logo.image = Image("boot.png");' \
    'w = Window.GetWidth(); h = Window.GetHeight();' \
    'scale = Math.Min(w / logo.image.GetWidth(), h / logo.image.GetHeight());' \
    'logo.image = logo.image.Scale(logo.image.GetWidth() * scale, logo.image.GetHeight() * scale);' \
    'logo.sprite = Sprite(logo.image);' \
    'logo.sprite.SetX(w / 2 - logo.image.GetWidth() / 2);' \
    'logo.sprite.SetY(h / 2 - logo.image.GetHeight() / 2);' | sudo tee "$THEME/macboard.script" >/dev/null
  echo "    (rebuilding the startup image, about a minute)"
  sudo plymouth-set-default-theme -R macboard || sudo plymouth-set-default-theme macboard

  echo "==> Hide the menu bar"
  hide_panel

  echo "==> Logo as the desktop picture, shown while the dashboard loads"
  for f in 0 1 HDMI-A-1 HDMI-A-2; do
    write_desktop_conf "$HOME/.config/pcmanfm/LXDE-pi/desktop-items-$f.conf" "$SHARE/wallpaper.png"
  done

  echo
  echo "Done. Reboot to see it:  sudo reboot"
  echo "If the boot logo is sideways or upside down, run this again with --splash-rotate 270 (or 90)."
  echo "To undo: sudo cp $CMD.macboard-backup $CMD && sudo plymouth-set-default-theme -R pix"
  exit 0
fi

[[ "$URL" =~ ^https://.+/b/[A-Za-z0-9]+/?$ ]] || { echo "Missing or wrong --url. Copy the screen link from the admin page."; exit 1; }
[[ "$URL" == */ ]] || URL="$URL/"
case "$ROTATE" in 0) TRANSFORM=normal ;; 90|180|270) TRANSFORM="$ROTATE" ;; *) echo "--rotate must be 0, 90, 180 or 270"; exit 1 ;; esac

echo "==> Installing packages"
sudo apt-get update -y
CHROMIUM_PKG=chromium
apt-cache show chromium >/dev/null 2>&1 || CHROMIUM_PKG=chromium-browser
sudo apt-get install -y "$CHROMIUM_PKG" wlr-randr curl jq

echo "==> Desktop auto-login, Wayland (labwc), no screen blanking"
RC="$(command -v raspi-config)"
sudo raspi-config nonint do_boot_behaviour B4 </dev/null >/dev/null 2>&1 || true   # desktop, auto-login
# Older Raspberry Pi OS offers X11/Wayfire/labwc; newer releases are labwc only and have no W3.
if grep -q '"W3"\|W3)' "$RC" 2>/dev/null; then
  sudo raspi-config nonint do_wayland W3 </dev/null >/dev/null 2>&1 || true
fi
sudo raspi-config nonint do_blanking 1 </dev/null >/dev/null 2>&1 || true   # disable blanking
# Make sure auto-login really took (option codes differ between releases).
if [[ -f /etc/lightdm/lightdm.conf ]] && ! grep -q "^autologin-user=$USER" /etc/lightdm/lightdm.conf; then
  sudo sed -i "s/^#\?autologin-user=.*/autologin-user=$USER/" /etc/lightdm/lightdm.conf
  grep -q "^autologin-user=" /etc/lightdm/lightdm.conf || printf '[Seat:*]\nautologin-user=%s\n' "$USER" | sudo tee -a /etc/lightdm/lightdm.conf >/dev/null
fi
if [[ -f /etc/lightdm/lightdm.conf ]] && grep -q "^#\?user-session=" /etc/lightdm/lightdm.conf && [[ -f /usr/share/wayland-sessions/labwc.desktop ]]; then
  sudo sed -i "s/^#\?user-session=.*/user-session=labwc/; s/^#\?autologin-session=.*/autologin-session=labwc/" /etc/lightdm/lightdm.conf
fi

echo "==> Hide the menu bar"
hide_panel

echo "==> Saving settings to /etc/macboard.conf"
sudo tee /etc/macboard.conf >/dev/null <<EOF
MACBOARD_URL="$URL"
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
for _ in $(seq 1 60); do curl -fsS -o /dev/null "${MACBOARD_URL}api/ping" && break; sleep 2; done
CHROME="$(command -v chromium || command -v chromium-browser)"
while true; do
  "$CHROME" --kiosk --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \
    --disable-features=Translate,TranslateUI --overscroll-history-navigation=0 --password-store=basic \
    --check-for-update-interval=31536000 --autoplay-policy=no-user-gesture-required \
    --ozone-platform=wayland "$MACBOARD_URL"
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
# Turns the display off or on to match the schedule (and on/off buttons) in the admin page.
source /etc/macboard.conf
export XDG_RUNTIME_DIR="/run/user/$(id -u)"
export WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-wayland-0}"
WANT="$(curl -fsS -m 10 "${MACBOARD_URL}api/screen" | jq -r '.on' 2>/dev/null || echo unknown)"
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
