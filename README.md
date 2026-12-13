<div align="center">

# 🦕 Aria Desktop

**An unofficial Windows desktop app for [Muse](https://muse.ai), Meta's personal AI agent.**

Muse ships a Mac app but no Windows app. Aria Desktop fills the gap: the full
Muse web experience in its own window, plus the desktop superpowers a browser
tab can't offer — global hotkeys, a system tray, screenshot-to-chat, and a
built-in inspector that shows what your agent is doing in real time.

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue.svg)](#download)
[![Built with Electron](https://img.shields.io/badge/built%20with-Electron-47848F.svg)](https://www.electronjs.org/)

</div>

> **Disclaimer:** This is an independent, unofficial project. It is not
> affiliated with, endorsed by, or sponsored by Meta. "Muse" is a product of
> Meta. Aria Desktop simply loads [muse.ai](https://muse.ai) in a
> desktop shell — it uses no API keys and adds no extra cost. You sign in
> with your normal account and get the same agent, chats, memory, and
> connectors as the web app.

---

## ✨ Features

### Desktop shell
- **Own window, own session** — muse.ai full-screen, login persists between launches, window size/position remembered
- **System tray** — closing the window hides to tray instead of quitting; optional start-with-Windows
- **Taskbar flash + unread badge** when your agent replies while the window is hidden
- **Right-click menu** with *"Ask Aria about this"*, spellcheck, zoom (`Ctrl +/-/0`), and find-in-page (`Ctrl+F`)
- External links open in your default browser; sign-in stays inside the app
- Download notifications and automatic reload if the renderer crashes

### Global hotkeys
| Shortcut | Action |
|---|---|
| `Ctrl+Shift+A` | Summon / hide Aria from anywhere |
| `Ctrl+Shift+S` | Screenshot your screen to the clipboard and open Aria — then `Ctrl+V` in chat |
| `Ctrl+Shift+M` | Mini mode: narrow always-on-top panel docked to the right edge |
| `Ctrl+Shift+T` | Toggle the Inspector drawer |
| `Ctrl+Shift+Q` | Paste clipboard contents into the composer |
| `Ctrl+Shift+P` | Always-on-top toggle |
| `Ctrl+Shift+K` | Command palette (every action, searchable) |

### 🍎 Mac app parity
Features the official Mac app has that Chrome doesn't, recreated for Windows:
- **Quick chat** (`Alt+Space`) — a small floating chat card over whatever app is in front; `Esc` or the hotkey again closes it
- **Floating button** — an always-on-top dinosaur button (tray menu toggle); click to reopen, **drop files onto it** to send their paths to the composer
- **Menu-bar icon** — system tray with quick chat, floating button, keep-awake, update check, start-with-Windows
- **Self-update check** — checks GitHub Releases on launch and from the tray, notifies when a newer version is out
- **Keep screen awake** toggle for long agent tasks

### 🔍 Inspector drawer
A dev-tools-style panel the web UI doesn't have:
- **Activity log** — every network call the app makes (method, host, path, status, timing), streamed live, with telemetry filtering, repeat collapsing, search, and pause
- **Status timeline** — thinking / searching / tool-activity events with timestamps, plus per-turn duration
- **Stats** — turns sent, estimated tokens, live stream speed (tokens/sec), latency sparkline, session time
- **Prompt snippets** — save go-to prompts, insert into the composer in one click
- **Export chat to Markdown** and **inspector log to JSON** in one click
- **Scratchpad** that persists locally, focus mode, accent themes, hotkey cheat sheet
- **Wrapper Settings tab** — start-with-Windows, floating button, keep-awake, always-on-top, close-to-tray, notifications, auto update check; stored locally and fully separate from Muse's built-in account settings, so nothing conflicts
- **Broken-page recovery** — if muse.ai ever loads as raw code, the app detects it, clears cache and reloads automatically (manual: Ctrl+Shift+R or tray → Hard reload)
- **Animated welcome screen** on first launch and every update, explaining the app and its hotkeys (replayable from Wrapper Settings)
- **In-app update check** — version and update status in the Inspector header, with a download button when a newer release exists
- **Turn-done notification** when a reply finishes while the window is hidden

> Note: the Inspector shows only what reaches your machine. The model's
> internal reasoning is never sent to the client and cannot be displayed.

---

## ⬇️ Download

Grab the latest portable build from the
[Releases](../../releases) page, or build it yourself (below).

1. Run `Aria-Desktop-<version>-portable.exe` — no installation needed
2. Windows SmartScreen will warn because the binary is unsigned:
   **More info → Run anyway**
3. Sign in with your Muse account once; the session persists

**Requirements:** Windows 10/11 (64-bit) and a Muse account.

## 🛠️ Build from source

```bash
git clone https://github.com/jjtjtyt6644/muse-desktop.git
cd muse-desktop
npm install
npm start          # run in development
npm run dist       # package Windows portable + NSIS installer
```

Packaging a Windows build from Linux/macOS requires
[Wine](https://www.winehq.org/) for the NSIS installer target; the portable
target builds without it.

## 🧱 How it works

The entire app is two files:

- **`main.js`** — Electron main process: window, tray, global hotkeys,
  screenshot capture, context menu, and a `webRequest` listener that streams
  muse.ai/meta.ai request metadata (paths only, query strings stripped) to
  the Inspector
- **`preload.js`** — injects the Inspector overlay (shadow DOM) and observes
  page status changes and turn timing

The renderer is sandboxed with context isolation and no Node integration.
Permissions (notifications, microphone for voice notes) are granted only to
muse.ai/meta.ai origins.

## 🤝 Contributing

Issues and pull requests are welcome. Please keep the app a thin shell: the
goal is desktop ergonomics around the official web app, not a reimplementation
of it.

## 📄 License

[MIT](LICENSE) © 2026 Junyu
