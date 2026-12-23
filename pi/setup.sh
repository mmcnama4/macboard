#!/usr/bin/env bash
# macboard kiosk setup for the DAKboard Wall Display v2 Plus (or any Raspberry Pi + screen).
# Run on the Pi, as the normal user (not root), on a fresh Raspberry Pi OS (64-bit, with desktop).
# See pi/CHECKLIST.md. Over SSH on the Pi:
#
#   curl -fsSL https://dash.mcnamaras.net/b/SCREEN_ID/setup.sh -o ~/setup.sh
#   bash ~/setup.sh --url https://dash.mcnamaras.net/b/SCREEN_ID/ --rotate 90 --tailscale
#   bash ~/setup.sh --splash && sudo reboot
#
# Options:
#   --url URL        This screen's private link, from the admin page at dash.mcnamaras.net
#   --rotate DEG     0, 90, 180 or 270. 90 or 270 for portrait (default 90)
#   --tailscale      Also install Tailscale for remote access (you approve it in the browser)
#   --splash         macboard logo at boot, then straight to the dashboard (no Pi desktop or menu bar)
#                    (run after setup, before --lock; reuses the saved link and rotation)
#   --kiosk          Redo just the screen session (pointer, startup), keeping the saved link
#   --splash-rotate DEG   Only if the boot logo shows sideways or upside down: 0, 90, 180 or 270
#   --lock           Last step only: make the memory card read-only to protect it from wear
set -euo pipefail

URL=""
ROTATE="90"
TAILSCALE=0
LOCK=0
SPLASH=0
KIOSK=0
SPLASH_ROTATE=""
ROTATE_SET=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --url) URL="$2"; shift 2 ;;
    --rotate) ROTATE="$2"; ROTATE_SET=1; shift 2 ;;
    --splash) SPLASH=1; shift ;;
    --kiosk) KIOSK=1; shift ;;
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

# No mouse pointer: an invisible pointer theme (every cursor is one transparent pixel).
hide_cursor() {
  local THEME_DIR="$HOME/.icons/macboard-hidden"
  mkdir -p "$THEME_DIR/cursors"
  printf '[Icon Theme]\nName=macboard-hidden\nComment=Invisible pointer for the wall screen\n' > "$THEME_DIR/index.theme"
  python3 - "$THEME_DIR/cursors/left_ptr" <<'PY'
import struct, sys
# Xcursor file with one 1x1 fully transparent image (sizes 24 and 48 point at the same pixel).
images = [24, 48]
header = 16
toc = 12 * len(images)
chunk = 36 + 4  # image header + one ARGB pixel
out = b'Xcur' + struct.pack('<III', header, 0x10000, len(images))
for i, size in enumerate(images):
    out += struct.pack('<III', 0xfffd0002, size, header + toc + i * chunk)
for size in images:
    out += struct.pack('<IIIIIIIII', 36, 0xfffd0002, size, 1, 1, 1, 0, 0, 0) + struct.pack('<I', 0)
open(sys.argv[1], 'wb').write(out)
PY
  local n
  for n in default arrow top_left_arrow pointer hand1 hand2 text xterm ibeam watch wait progress \
           left_ptr_watch crosshair cross move grabbing grab not-allowed help question_arrow \
           col-resize row-resize all-scroll e-resize w-resize n-resize s-resize; do
    ln -sf left_ptr "$THEME_DIR/cursors/$n"
  done
  local ENVF="$HOME/.config/labwc/environment"
  mkdir -p "$(dirname "$ENVF")"; touch "$ENVF"
  sed -i '/^XCURSOR_THEME=/d; /^XCURSOR_SIZE=/d' "$ENVF"
  printf 'XCURSOR_THEME=macboard-hidden\nXCURSOR_SIZE=24\n' >> "$ENVF"
}

# The 2-minute screen check: on/off schedule. It powers the screen down without disconnecting it
# (wlopm), so the window manager keeps the screen and its rotation; kanshi re-applies the rotation
# if the monitor ever reconnects anyway.
install_screen_check() {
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
# An output left disabled by the older version of this script: switch it back on first.
if [[ "$ENABLED" != "yes" ]]; then
  wlr-randr --output "$OUT" --on --transform "$MACBOARD_TRANSFORM"
  sleep 5
fi
if command -v wlopm >/dev/null; then
  POWER="$(wlopm 2>/dev/null | awk -v o="$OUT" '$1==o{print $2; exit}')"
  if [[ "$WANT" == "false" && "$POWER" != "off" ]]; then wlopm --off "$OUT"; fi
  if [[ "$WANT" == "true" && "$POWER" == "off" ]]; then wlopm --on "$OUT"; sleep 3; fi
elif [[ "$WANT" == "false" ]]; then
  wlr-randr --output "$OUT" --off
  exit 0
fi
# Keep the rotation right: re-apply it whenever it has been reset.
if [[ "$WANT" == "true" ]]; then
  for _ in 1 2 3; do
    OUT="$(wlr-randr 2>/dev/null | awk '/^[A-Za-z]/{print $1; exit}')"
    CUR="$(wlr-randr 2>/dev/null | awk -v o="$OUT" '$1==o{f=1} f&&/Transform:/{print $2; exit}')"
    [[ -z "$OUT" || "$CUR" == "$MACBOARD_TRANSFORM" ]] && break
    wlr-randr --output "$OUT" --transform "$MACBOARD_TRANSFORM"
    sleep 2
  done
fi
EOF
sudo chmod 755 /usr/local/bin/macboard-screen

# kanshi: re-applies the rotation the moment a screen (re)connects.
local T; T="$(source /etc/macboard.conf; echo "$MACBOARD_TRANSFORM")"
mkdir -p "$HOME/.config/kanshi"
printf '%s\n' '# macboard: keep every screen rotated (written by setup.sh)' 'profile {' "  output * enable transform $T" '}' > "$HOME/.config/kanshi/config"
}

# The kiosk: a bare labwc session that shows only the logo and the dashboard.
# Raspberry Pi OS's own session also starts its desktop and menu bar, which flash
# before the browser covers them, so we log straight into plain labwc instead.
install_kiosk() {
  local SHARE=/usr/local/share/macboard
  sudo mkdir -p "$SHARE"
  # The logo picture (also used behind the dashboard while it loads).
  if [[ ! -s "$SHARE/wallpaper.png" ]]; then
    # shellcheck disable=SC1091
    local T; T="$(source /etc/macboard.conf; echo "$MACBOARD_TRANSFORM")"
    local O=portrait; [[ "$T" == normal || "$T" == 180 ]] && O=landscape
    sudo curl -fsSL "$(source /etc/macboard.conf; echo "$MACBOARD_URL")splash/wallpaper-$O.png" -o "$SHARE/wallpaper.png" || true
  fi

  # Turn the screen first, before anything is drawn.
  sudo tee /usr/local/bin/macboard-rotate >/dev/null <<'EOF'
#!/usr/bin/env bash
source /etc/macboard.conf
for _ in $(seq 1 20); do
  OUT="$(wlr-randr 2>/dev/null | awk '/^[A-Za-z]/{print $1; exit}')"
  [[ -n "$OUT" ]] && { wlr-randr --output "$OUT" --transform "$MACBOARD_TRANSFORM"; exit 0; }
  sleep 0.25
done
EOF
  sudo chmod 755 /usr/local/bin/macboard-rotate

  # Local page the browser opens first: the logo until the network is up, then the dashboard.
  sudo tee "$SHARE/loading.html" >/dev/null <<'EOF'
<!doctype html>
<html><head><meta charset="utf-8"><title>macboard</title>
<style>html,body{margin:0;height:100%;background:#0B0D12;cursor:none;overflow:hidden}
img{width:100%;height:100%;object-fit:contain;display:block}</style></head>
<body><img src="wallpaper.png" alt="">
<script>
const target = new URLSearchParams(location.search).get('to');
async function go() {
  try { await fetch(target + 'api/ping', { mode: 'no-cors', cache: 'no-store' }); location.replace(target); }
  catch { setTimeout(go, 2000); }
}
if (target) go();
</script></body></html>
EOF

  sudo tee /usr/local/bin/macboard-kiosk >/dev/null <<'EOF'
#!/usr/bin/env bash
# Starts the dashboard full screen and restarts the browser if it ever quits.
source /etc/macboard.conf
CHROME="$(command -v chromium || command -v chromium-browser)"
START="file:///usr/local/share/macboard/loading.html?to=${MACBOARD_URL}"
while true; do
  "$CHROME" --kiosk --noerrdialogs --disable-infobars --no-first-run --disable-session-crashed-bubble \
    --disable-features=Translate,TranslateUI --overscroll-history-navigation=0 --password-store=basic \
    --check-for-update-interval=31536000 --autoplay-policy=no-user-gesture-required \
    --default-background-color=ff0b0d12 --ozone-platform=wayland "$START"
  sleep 5
done
EOF
  sudo chmod 755 /usr/local/bin/macboard-kiosk

  hide_cursor
  echo "    Screen power and rotation tools"
  sudo apt-get install -y wlopm kanshi >/dev/null || echo "    (couldn't install wlopm/kanshi; using the fallback)"
  install_screen_check

  # Our session's whole startup list: turn the screen, logo background, dashboard.
  mkdir -p "$HOME/.config/labwc"
  printf '%s\n' '# macboard kiosk session (written by setup.sh)' \
    'command -v kanshi >/dev/null && kanshi &' \
    '/usr/local/bin/macboard-rotate' \
    "swaybg -c '#0B0D12' -i $SHARE/wallpaper.png -m fit &" \
    '/usr/local/bin/macboard-kiosk &' > "$HOME/.config/labwc/autostart"

  # Log straight into plain labwc (no Raspberry Pi desktop or menu bar).
  local LD=/etc/lightdm/lightdm.conf
  if [[ -f /usr/share/wayland-sessions/labwc.desktop && -f $LD ]]; then
    [[ -f "$LD.macboard-backup" ]] || sudo cp "$LD" "$LD.macboard-backup"
    grep -q '^\[Seat:\*\]' "$LD" || printf '\n[Seat:*]\n' | sudo tee -a "$LD" >/dev/null
    for kv in "autologin-user=$USER" autologin-session=labwc user-session=labwc; do
      local k="${kv%%=*}"
      if grep -q "^$k=" "$LD"; then sudo sed -i "s|^$k=.*|$kv|" "$LD"
      elif grep -q "^#$k=" "$LD"; then sudo sed -i "0,/^#$k=.*/s||$kv|" "$LD"
      else sudo sed -i "/^\[Seat:\*\]/a $kv" "$LD"; fi
    done
    echo "    Logging straight into the kiosk (undo: sudo cp $LD.macboard-backup $LD)"
  else
    echo "    Plain labwc session not found; keeping the Raspberry Pi desktop session."
    grep -q macboard-kiosk "$HOME/.config/labwc/autostart" || echo '/usr/local/bin/macboard-kiosk &' >> "$HOME/.config/labwc/autostart"
  fi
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

if [[ $KIOSK -eq 1 ]]; then
  [[ -f /etc/macboard.conf ]] || { echo "Run the main setup first."; exit 1; }
  echo "==> Redoing the kiosk session"
  install_kiosk
  echo; echo "Done. Reboot to apply:  sudo reboot"
  exit 0
fi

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
  sudo apt-get install -y plymouth plymouth-themes swaybg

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

  echo "==> Straight from the boot logo to the dashboard (no Raspberry Pi desktop)"
  install_kiosk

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
sudo apt-get install -y "$CHROMIUM_PKG" wlr-randr curl jq swaybg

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

echo "==> Kiosk: log straight into the dashboard"
install_kiosk

echo "==> Screen sleep schedule (asks the dashboard every 2 minutes)"
install_screen_check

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
echo "Next: bash ~/setup.sh --splash  (boot logo), then when everything looks right:  bash ~/setup.sh --lock"
