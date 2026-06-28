# G2 Network Scanner

An [Even Realities G2](https://www.evenrealities.com/) plugin that shows network information on your glasses and pops up an alert when a new device joins your LAN.

## Screenshots

| View | Preview |
|------|---------|
| [Cover](#) | ![Net Scanner cover](media/Net%20Scanner%20Cover%201.png) |
| [Glasses HUD](#) | ![Network status on glasses](media/Net%20Scanner%20Glasses.png) |
| [Scan progress](#) | ![Scan in progress](media/Net%20Scanner%20Glasses%202.png) |
| [Menu](#) | ![Glasses menu](media/Net%20Scanner%20Glasses%20Menu.png) |

![Net Scanner on G2 glasses](media/Net%20Scanner%20Glasses.png)

![Glasses menu](media/Net%20Scanner%20Glasses%20Menu.png)

## How it works

G2 plugins run inside the Even Realities phone app (WebView), not on the glasses hardware. They cannot scan your LAN directly. This project uses two parts:

1. **G2 plugin** (`src/`) — renders text on the glasses and provides a phone companion UI.
2. **LAN scanner server** (`server/`) — scans your network via ARP + ping, detects new devices, and pushes events over WebSocket.

When a new device appears after the initial baseline scan, your glasses show:

```text
!! ALERT !!

NEW DEVICE

example-device.local
203.0.113.55
02:00:00:00:00:01
```

> Example addresses above use [RFC 5737 documentation ranges](https://datatracker.ietf.org/doc/html/rfc5737) — not real network data.

## Prerequisites

- Even Realities G2 glasses + Even Realities phone app (iOS or Android)
- [Even Hub developer account](https://hub.evenrealities.com/) with **Developer Mode** enabled
- Node.js 20+ on the machine running the scanner server
- Scanner host, phone, and glasses on the **same Wi-Fi network**

## One-time setup

### 1. Enable Developer Mode

1. Register at [hub.evenrealities.com](https://hub.evenrealities.com/)
2. Sign in with the same account in the Even Realities phone app
3. Force-quit and reopen the phone app
4. Open the Even Hub tab — you should see developer options (QR sideload)

### 2. Install dependencies

```bash
git clone <your-repo-url>
cd g2-network-scanner
npm install
npm --prefix server install
```

Optional global tooling:

```bash
npm install -g @evenrealities/evenhub-cli @evenrealities/evenhub-simulator
```

### 3. Find your scanner host's LAN IP

**Linux / macOS**

```bash
hostname -I | awk '{print $1}'    # Linux
ipconfig getifaddr en0              # macOS
```

**Windows**

```powershell
(Get-NetIPAddress -AddressFamily IPv4 | Where-Object InterfaceAlias -notmatch 'Loopback').IPAddress
```

Use that address in your WebSocket URL: `ws://<your-lan-ip>:8787`

## Run

### Linux / macOS

```bash
git clone <your-repo-url>
cd g2-network-scanner
npm install
npm --prefix server install
```

**Terminal 1 — scanner server**

```bash
npm run server
curl http://localhost:8787/health
```

**Terminal 2 — G2 plugin dev server**

```bash
npm run dev
```

**Terminal 3 (optional) — desktop simulator**

```bash
npm run simulate
```

Open `http://localhost:5173` in a browser to confirm the companion UI loads.

### Windows

```powershell
git clone <your-repo-url>
cd g2-network-scanner
npm install
npm --prefix server install
```

**Terminal 1 — scanner server**

```powershell
npm run server
curl http://localhost:8787/health
```

**Terminal 2 — G2 plugin dev server**

```powershell
npm run dev
```

**Terminal 3 (optional) — desktop simulator**

```powershell
npm run simulate
```

### On your phone — sideload the plugin

1. Connect G2 glasses via the Even Realities app
2. Open Even Hub → Developer / QR sideload
3. Scan the QR code from `http://<your-lan-ip>:5173` (Vite shows it in the terminal)
4. In the plugin companion UI, enter: `ws://<your-lan-ip>:8787`
5. Tap **Connect**

You should see network info on the glasses within ~30 seconds.

### Test a "new device" alert

After the first scan completes (baseline), connect a new device to Wi-Fi — for example:

- Join the network from a phone that was on cellular
- Turn on a smart plug, TV, or laptop that was asleep

Within one scan interval (default 30s), the server logs `[join]` and the glasses show the alert popup for 10 seconds.

Quick manual test without waiting for hardware:

```bash
# Simulate by restarting server (clears baseline) OR use a second device
# Watch server terminal for:
# [join] device-name <ip> <mac>
```

## Commands reference

| Command | Purpose |
| --- | --- |
| `npm run server` | Start LAN scanner + WebSocket server on port 8787 |
| `npm run server:dev` | Same, with auto-reload on file changes |
| `npm run dev` | Start G2 plugin dev server (port 5173) |
| `npm run simulate` | Open glasses display simulator |
| `npm run build` | Production build to `dist/` |
| `npm run pack` | Build + package `.ehpk` for Even Hub upload |

## Configuration

Environment variables for the scanner server:

```bash
PORT=8787 SCAN_INTERVAL_MS=30000 npm run server
```

- `PORT` — WebSocket/HTTP port (default `8787`)
- `SCAN_INTERVAL_MS` — how often to rescan when clients are connected (default `30000`)

## Security

The development scanner server (`npm run server`) is intended for **local lab use only**:

- It binds to **all interfaces** (`0.0.0.0`) with **no authentication**.
- Anyone on the same Wi-Fi/LAN can connect and receive scan results (IPs, MAC addresses, hostnames).
- Do **not** expose port 8787 to the public internet or untrusted networks.
- Scan output includes your machine's hostname and local network details while the server is running.

For production or shared networks, add authentication, bind to a specific interface, or run behind a VPN/firewall.

## Glasses controls

- **Double-tap** (temple or R1 ring) — exit the plugin
- Alerts auto-dismiss after 10 seconds and return to the network status view

## Limitations

- **Same Wi-Fi required** — phone must reach the scanner host over LAN; `localhost` only works in the desktop simulator, not on a real phone.
- **ARP/ping based** — devices that block ping may be missed; some may appear only after they send traffic.
- **First scan is silent** — existing devices are recorded as a baseline; only *new* devices after that trigger alerts.
- **macOS focused** — scanner uses `arp`, `ping`, and `host` commands. Linux usually works; Windows needs ping flag tweaks.
- **Background behavior** — QR sideload may pause when the phone app is backgrounded. For always-on monitoring, publish to Even Hub beta testing.

## Project structure

```text
g2-network-scanner/
├── app.json           Even Hub manifest
├── media/             README screenshots
├── index.html         Phone companion UI
├── src/
│   ├── main.ts        Glasses display + WebSocket client
│   ├── phone-scanner.ts  Phone-side network probing
│   └── types.ts       Shared message types
└── server/
    ├── index.ts       WebSocket server
    └── scanner.ts     ARP + ping network scanner
```

## Troubleshooting

| Problem | Fix |
| --- | --- |
| QR scans but app won't load | Disable host firewall or allow Node/Vite; ensure phone and scanner host are on same Wi-Fi (no AP isolation) |
| WebSocket won't connect | Use LAN IP, not `localhost`; confirm `curl http://<your-lan-ip>:8787/health` works from phone browser |
| No devices found | Grant Terminal network access; run server on the same subnet as your router |
| Alert for every device on start | Wait for baseline scan to finish before adding test devices; restart server only when testing |
| Glasses show "Waiting for scanner" | Tap Connect in phone UI with correct `ws://` URL |

## Publishing to Even Hub

1. Add your backend domain to `app.json` `permissions.network.whitelist`
2. Deploy the scanner server (or run it on a always-on home machine)
3. `npm run pack`
4. Upload `dist/net-scanner.ehpk` at [hub.evenrealities.com](https://hub.evenrealities.com/)

For local development, QR sideload has **no** network whitelist restrictions.
