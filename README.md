# Flash Games (FlashTap · FlashBingo · MoneyBag · Monopoly)

Cross-platform (Windows & Linux) self-hosted LAN party game suite for DJs and event hosts.

## Included Games
- **FlashTap** — Fast-finger pub quiz with QR join, voting rounds, live reactions, and neural TTS.
- **FlashBingo** — Multi-stage LAN bingo with live slips, claims, and lucky number bonus.
- **MoneyBag** — High-stakes briefcase/moneybag party game.
- **Monopoly** — 3D LAN party board game.

## Running from Source (Windows & Linux)
Requires **Node.js 18+**.

```bash
npm install
# Run desktop app (Electron):
npm run dev

# Or run the headless web server only (default port 3000):
npm start
```

## Building Installers

### Windows (`.exe` NSIS installer)
```bash
npm run dist:win
```
Output: `dist/Flash-Games-Setup-<version>-win-x64.exe`

### Linux (`.deb` and `.AppImage`)
```bash
npm run dist:linux
```
Outputs:
- `dist/Flash-Games-<version>-linux-x64.deb` (Ubuntu / Debian / Mint / Pop!_OS)
- `dist/Flash-Games-<version>-linux-x64.AppImage` (Universal Linux)

> **Ubuntu 24.04+ AppImage note:** If Ubuntu's AppArmor user-namespace policy blocks launching the AppImage directly, either install the `.deb` package (`sudo apt install ./Flash-Games-*.deb`) or launch the AppImage with `--no-sandbox`.

### Automated Builds (GitHub Actions)
Every push to `main` builds both Windows and Linux installers as GitHub Actions artifacts. Pushing a version tag (e.g. `v2.6.0`) automatically publishes a GitHub Release with all installers attached.
