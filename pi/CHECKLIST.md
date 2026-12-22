# Wall screen setup checklist

For the DAKboard Wall Display v2 Plus (older model, card behind a screw). About 30 minutes.

## You'll need
- A microSD card, 32 GB or more. A2/A1-rated (like PNY Elite-X) or high-endurance both work, since the card is locked read-only at the end.
- A microSD reader for your Mac
- A Phillips #2 screwdriver
- This screen's link: open dash.mcnamaras.net, sign in, and tap the copy icon at the end of the screen's link (or **+ Add screen** for a new one)

Keep the DAKboard card. Putting it back returns the screen to DAKboard.

## 1. Flash the new card (on your Mac)
1. Install and open **Raspberry Pi Imager** (raspberrypi.com/software).
2. OS: **Raspberry Pi OS (64-bit)**, the regular one with desktop. Device: whichever Pi the screen has (Raspberry Pi 4 is a good guess).
3. Choose the card, then **Edit settings**:
   - Hostname: `macboard`
   - Username and password: your choice (write them down)
   - Wi-Fi: your network name and password, country US
   - Time zone: America/Chicago
   - Services tab: **Enable SSH** with password login
4. Write the card and eject it.

## 2. Swap the card (at the screen)
1. Unplug the screen and lay it face down on a towel.
2. Remove the screw and swap in the new card (DAKboard's "V2 and V2 Plus SD Card Replacement" guide). Keep the old card.
3. Close it up and plug it in. The first boot takes a few minutes and shows a plain Raspberry Pi desktop.

## 3. Run the setup (from your Mac)
1. Open Terminal and connect: `ssh YOURUSER@macboard.local`
2. Download the script from the screen's link, then run it:
   ```
   curl -fsSL https://dash.mcnamaras.net/b/SCREEN_ID/setup.sh -o ~/setup.sh
   bash ~/setup.sh --url https://dash.mcnamaras.net/b/SCREEN_ID/ --rotate 90 --tailscale
   ```
   - Leave off `--tailscale` if you don't use Tailscale. If you do, it prints a link: open it and approve the screen, then in the Tailscale admin console choose **Disable key expiry** for `macboard`.
   - A "Programmer error, unrecognised boot option" box on newer Raspberry Pi OS is harmless.
3. Add the macboard boot screen: `bash ~/setup.sh --splash`
4. Reboot: `sudo reboot`. Expect: macboard logo, then the dashboard.

## 4. Check it
- [ ] Boot shows the macboard logo, upright, then the dashboard (no Raspberry Pi desktop or menu bar)
- [ ] Portrait, with no mouse pointer
- [ ] Calendars, weather, photos and markets have real data
- [ ] After sunset the screen switches to night mode
- [ ] At bedtime (set in the admin page) the screen turns off, and it turns back on at wake time
- [ ] The admin page shows the screen as Online, and the reload icon reloads it within 30 seconds

## 5. Protect the card (once everything looks right)
```
bash ~/setup.sh --lock
```
This makes the card read-only, so day-to-day use stops wearing it out. Everything you change in the admin page still reaches the screen.

To change anything on the Pi itself later, unlock first, then lock again afterwards:
`sudo raspi-config nonint do_overlayfs 1 && sudo reboot`

## If something goes wrong
- **"No such file" for setup.sh:** download it again with the `curl` line above.
- **Boot logo sideways or upside down:** `bash ~/setup.sh --splash --splash-rotate 270` (or `90`), then reboot.
- **Mouse pointer showing:** `bash ~/setup.sh --kiosk`, then reboot.
- **Black or stuck screen after the kiosk change:** `sudo cp /etc/lightdm/lightdm.conf.macboard-backup /etc/lightdm/lightdm.conf && sudo reboot` returns to the normal desktop session.
- **Black screen for a minute after boot:** the logo page waits for Wi-Fi before loading the dashboard.
- **"Screen not found":** the link is wrong or the screen was deleted. Copy it again from the admin page and re-run setup.
- **Picture sideways:** re-run setup with `--rotate 270` (or `0` for landscape).
- **Can't reach `macboard.local`:** find its address in the eero app, then `ssh YOURUSER@THAT_ADDRESS`. With Tailscale on, `ssh YOURUSER@macboard` works from anywhere.
- **Undo the boot screen:** the `--splash` run prints the two undo commands at the end.
