# Space Drone — Mobile App (Android, iOS & PWA)

Native mobile wrapper for the lightweight 3D deep-space drone game using **Capacitor (Android & iOS)** + **PWA (Installable Offline App)** with full **Multi-Touch Controls**, **PS4 DualShock 4 Bluetooth**, and **VR BOX Mode**.

## Controls
- **Left Virtual Thumbstick**: Fly Forward / Back & Turn Left / Right
- **Right Pad**:
  - `▲ / ▼`: Climb / Descend
  - `⚡`: Hyper Turbo boost
  - `■`: Space Brake (hover)
  - `🚀 FIRE`: Launch guided missile at locked target
- **Top Bar**: `🥽 VR` (Side-by-Side VR BOX mode), `CAM` (`CHASE` / `FPV` / `CINEMATIC`), `↺` Reset, `🔊` Sound
- **Optional PS4 Controller**: Pair DualShock 4 via phone Bluetooth and play directly!

## Build as Native Android App (.apk)
```bash
cd ~/Documents/Projects/mobile/space-drone-mobile
npm run cap:android
```
Then inside **Android Studio**: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

## Build as Native iPhone App (iOS)
```bash
cd ~/Documents/Projects/mobile/space-drone-mobile
npm run cap:ios
```
Then inside **Xcode**: select your iPhone/Signing Team and press **Run ▶**.

## Instant Install as Mobile App (PWA)
Deploy `dist/` to **Vercel / Netlify**, open the link on your phone, and tap:
- **iPhone Safari**: Share → **Add to Home Screen**
- **Android Chrome**: Menu → **Install App**
