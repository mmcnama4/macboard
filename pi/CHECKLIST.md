# Wall screen setup checklist

For the DAKboard Wall Display v2 Plus (older model, card behind a screw). About 30 minutes.

## You'll need
- A new **high-endurance microSD card**, 32 GB (sold for dashcams and security cameras)
- A microSD reader for your Mac
- A Phillips #2 screwdriver
- This screen's link: open dash.mcnamaras.net, sign in, and press **Copy link** on the screen (or **Add a screen**)

Keep the DAKboard card. Putting it back returns the screen to DAKboard.

## 1. Flash the new card (on your Mac)
1. Install and open **Raspberry Pi Imager** (raspberrypi.com/software).
2. Device: **Raspberry Pi 3** (or whichever the screen reports; any is fine). OS: **Raspberry Pi OS (64-bit)**, the regular one with desktop.
3. Choose the new card, then **Edit settings** when asked:
   - Hostname: `macboard`
   - Username and password: your choice (write them down)
   - Wi-Fi: your network name and password, country US
   - Time zone: America/Chicago
   - Services tab: **Enable SSH** with password login
4. Write the card.
5. When it finishes, re-insert the card. A drive named **bootfs** appears. Copy `pi/setup.sh` from this repo onto it.
6. Eject the card.

## 2. Swap the card (at the screen)
1. Unplug the screen and lay it face down on a towel.
2. Remove the Phillips screw on the bottom and open the cover as in DAKboard's "V2 and V2 Plus SD Card Replacement" guide.
3. Swap in the new card. Keep the old one somewhere safe.
4. Close it up, replace the screw, plug it in. First boot takes a few minutes.
5. Optional: plug in Ethernet if a cable is handy. Wi-Fi works fine.

## 3. Run the setup (from your Mac)
1. Open Terminal and connect: `ssh YOURUSER@macboard.local`
2. Run:
   ```
   bash /boot/firmware/setup.sh --url https://dash.mcnamaras.net/b/SCREEN_ID/ --rotate 90 --tailscale
   ```
   - Use `--rotate 270` if the picture comes out upside down.
   - The Tailscale step prints a link. Open it and approve the screen on your Tailscale account.
3. Reboot: `sudo reboot`. The dashboard should fill the screen in about a minute.

## 4. Check it
- [ ] Dashboard shows, in portrait, with no mouse pointer
- [ ] Calendars, weather and markets have real data
- [ ] After sunset the screen switches to night mode
- [ ] At bedtime (set in the admin page) the screen turns off, and it turns back on at wake time
- [ ] The admin page shows the screen as Online, and **Refresh now** reloads it within 30 seconds

## 5. Protect the card (once everything looks right)
```
ssh YOURUSER@macboard.local
bash /boot/firmware/setup.sh --lock
```
This makes the card read-only, so day-to-day use stops wearing it out. Everything you change in the admin page still reaches the screen.

To change anything on the Pi itself later, unlock first:
`sudo raspi-config nonint do_overlayfs 1 && sudo reboot`

## If something goes wrong
- **Black screen after boot:** wait 2 minutes; the browser waits for the network first.
- **"Screen not found":** the link is wrong or the screen was deleted. Copy it again from the admin page and re-run setup.
- **Picture sideways:** re-run setup with `--rotate 270` (or `0` for landscape).
- **Can't reach `macboard.local`:** find its address in the eero app, then `ssh YOURUSER@THAT_ADDRESS`.
