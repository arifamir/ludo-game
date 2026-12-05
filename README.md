<div align="center">

<img src="docs/media/icon.png" alt="Ludo app icon" width="128">

# Ludo

**The classic board game, beautifully made for your desktop.**
Play with friends on one screen or take on the computer — on macOS, Windows and Linux.

[![Release](https://img.shields.io/github/v/release/arifamir/ludo-game?color=C9A45C&label=download)](https://github.com/arifamir/ludo-game/releases/latest)
[![Build](https://img.shields.io/github/actions/workflow/status/arifamir/ludo-game/release.yml?label=build)](https://github.com/arifamir/ludo-game/actions/workflows/release.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-2E5BB5)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-2F8F5B)

<img src="docs/media/dice-roll.gif" alt="A glossy 3D die is thrown across the Ludo board, bounces and lands on a number" width="480">

</div>

## Features

- **A real 3D board** in a "lacquer and brass" style, with tactile tiles, glossy pieces and soft shadows.
- **A proper 3D die.** It's thrown from the current player's corner, tumbles, bounces and rolls to a stop.
- **2–4 players**, each seat **human or computer**. Play pass-and-play with friends, against the computer, or mix both.
- **Full Ludo rules.** A 6 brings a piece out and earns another roll. Landing on a rival sends it home. Stars and start squares are safe. You need the exact number to reach home.
- **Sound.** Dice clacks, piano notes as pieces hop, voice callouts and background music, all generated in-app. Each one can be switched on or off.
- **Comfortable to play:** keyboard shortcuts (Space to roll), a reduce-motion setting and a layout that also works in narrow windows.

<p align="center">
  <img src="docs/media/welcome.png" alt="Welcome screen with the board emblem and the player setup card" width="49%">
  <img src="docs/media/gameplay.png" alt="Game in progress: the board with the player sidebar, die and roll button" width="49%">
</p>

## Install

### One-line install

**macOS and Linux**

```bash
curl -fsSL https://raw.githubusercontent.com/arifamir/ludo-game/main/install.sh | bash
```

**Windows** (PowerShell)

```powershell
irm https://raw.githubusercontent.com/arifamir/ludo-game/main/install.ps1 | iex
```

The script picks the right build for your system and checks its SHA-256 checksum before installing:

| System                             | What it installs                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **macOS** (Apple Silicon or Intel) | `Ludo.app` into `/Applications`, or `~/Applications` if that isn't writable, and lets it open without Gatekeeper prompts |
| **Debian / Ubuntu**                | The `.deb` package via `apt` (asks for your password)                                                                    |
| **Other Linux**                    | The AppImage into `~/.local/share/ludo`, with a `ludo` command and an app-menu entry                                     |
| **Windows**                        | Runs the installer                                                                                                       |

Options: `LUDO_VERSION=1.0.0` installs a specific release, `LUDO_FORMAT=appimage` forces the AppImage on Debian/Ubuntu, and `LUDO_UNINSTALL=1` removes Ludo.
For example: `curl -fsSL …/install.sh | LUDO_UNINSTALL=1 bash`.

### Manual download

Grab the file for your system from the [latest release](https://github.com/arifamir/ludo-game/releases/latest):

| System               | File                                                          |
| -------------------- | ------------------------------------------------------------- |
| macOS, Apple Silicon | `Ludo-<version>-arm64-mac.dmg` (or `.zip`)                    |
| macOS, Intel         | `Ludo-<version>-x64-mac.dmg` (or `.zip`)                      |
| Windows 10/11        | `Ludo-<version>-x64-win.exe` (installer) or `.zip` (portable) |
| Linux x64            | `.AppImage` or `amd64` `.deb`                                 |
| Linux ARM64          | `arm64` `.AppImage` or `.deb`                                 |

Every release includes `SHA256SUMS.txt` so you can verify your download.

> **Builds aren't code-signed yet.**
> On **macOS**, if you downloaded the app by hand and it says it "can't be opened" or "is damaged", run
> `xattr -cr /Applications/Ludo.app` once (the install script does this for you).
> On **Windows**, SmartScreen may warn you: choose **More info → Run anyway**.
> **Linux:** AppImages need FUSE 2 (`sudo apt install libfuse2` on Ubuntu/Debian).
>
> Only download Ludo from this repository's [Releases page](https://github.com/arifamir/ludo-game/releases), and check the file against `SHA256SUMS.txt`.

## How to play

1. On the welcome screen, tick the colours that are playing (2–4), name them, and set each to **Human** or **CPU**.
2. Press **Roll dice** (or <kbd>Space</kbd>). A **6** brings a piece out of its yard and gives you another roll. Three 6s in a row forfeit the turn.
3. Click a **glowing piece** to move it. Land on a rival to send it back to its yard and earn another roll, unless it sits on a **star** or a **start square**, which are safe.
4. After a full lap, pieces enter your coloured home lane. Reaching the centre needs the **exact** number.
5. The first player with all four pieces home wins. Play continues for the remaining places.

Press <kbd>Esc</kbd> to close menus. The speaker button opens sound and motion settings.

## Build from source

Requires [Node.js](https://nodejs.org) 22+.

```bash
git clone https://github.com/arifamir/ludo-game.git
cd ludo-game
npm install
npm run dev          # run with hot reload
```

| Command                           | What it does                                           |
| --------------------------------- | ------------------------------------------------------ |
| `npm run dev`                     | Start the app with hot reload                          |
| `npm test`                        | Engine unit tests, including 200+ simulated full games |
| `npm run typecheck`               | Strict TypeScript check                                |
| `npm run lint` / `npm run format` | ESLint / Prettier                                      |
| `npm run build`                   | Production bundle                                      |
| `npm run dist`                    | Installers for your current OS (in `dist_installer/`)  |

### How it's built

| Concern      | Choice                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------- |
| App shell    | Electron (context isolation, sandboxed preload)                                          |
| Bundling     | electron-vite                                                                            |
| Language     | TypeScript, `strict` + `noUncheckedIndexedAccess`                                        |
| 3D rendering | Three.js: physically based materials, soft shadows, top-down orthographic camera         |
| Animation    | GSAP timelines (dice throw, piece hops, captures)                                        |
| Sound        | Web Audio synthesis, no audio files needed ([optional samples](assets/sounds/README.md)) |
| Game logic   | A pure, immutable rules engine with no DOM dependencies                                  |
| Packaging    | electron-builder: dmg/zip (macOS), NSIS/zip (Windows), AppImage/deb (Linux)              |

```
src/
├── main/       Electron main process (window, app lifecycle)
├── preload/    Typed contextBridge IPC surface
├── shared/     IPC contract shared by main and renderer
├── engine/     Rules engine: board, legal moves, captures, win detection, seeded RNG
├── ai/         Computer-player heuristics
└── renderer/   Three.js scene, GSAP animations, Web Audio, HTML interface
tests/          Engine tests
```

### Releasing

Pushing a version tag builds every platform on GitHub Actions and publishes a release with all installers and checksums:

```bash
npm version 1.1.0    # bumps package.json and creates the v1.1.0 tag
git push --follow-tags
```

Optional: macOS builds are signed with a Developer ID and notarized by Apple when these repository secrets are set. Without them, everything is built unsigned.

| Secret                 | Value                                                         |
| ---------------------- | ------------------------------------------------------------- |
| `MAC_CSC_LINK`         | Base64 of the exported Developer ID Application `.p12`        |
| `MAC_CSC_KEY_PASSWORD` | Password of that `.p12`                                       |
| `APPLE_API_KEY_P8`     | Contents of the App Store Connect API key (`AuthKey_XXXX.p8`) |
| `APPLE_API_KEY_ID`     | That key's ID                                                 |
| `APPLE_API_ISSUER`     | The Issuer ID shown above the keys list in App Store Connect  |

## Contributing

Issues and pull requests are welcome. Before opening a PR, please run `npm run typecheck && npm run lint && npm test`.

## License

[MIT](LICENSE) © Arif Amir
