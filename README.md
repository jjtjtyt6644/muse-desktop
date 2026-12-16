<div align="center">

<img src="assets/logo.svg" alt="Aria Desktop logo" width="112">

# Aria Desktop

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

## 🆕 What's new in 1.8.3

- **Floating button stays out of the way** — only the icon itself catches the mouse now. Clicks, scrolling and dragging right next to it reach whatever is underneath
- **Pasting files works** — copy pictures or files in File Explorer and press Ctrl+V in Muse: they attach as real files instead of pasting their names. Dropping files on the floating button and Ctrl+Shift+Q attach real files too, and Ctrl+Shift+Q now also pastes a copied picture or screenshot
- **Quick chat gets its own framing** — under Background → Position and size, switch between Main window and Quick chat to place and zoom the picture for each. Or turn the background off for Quick chat under More options
- **Four new typing styles** — Slide in, Rise, Ink and Word by word, alongside Fade up, Soft focus, Glow and Typewriter
- **No more dark smeared box while replies type** — the animated text never carries a copy of the bubble's background, and Soft focus (was Blur in) no longer smears over frosted glass
- Typewriter no longer draws a second cursor

## What's new in 1.8.2

- **Fix a spot** — if part of Muse ever looks wrong with Aria's styling (after a Muse update, say), open Settings → Appearance → More, click **Fix a spot**, then click that part in Muse. Aria leaves it in Muse's own style from then on, no update needed. Each fix can be undone
- **No more blurry box at the top of the chat** with a background on. Muse's soft fade there is now simply see-through
- **Smoother typing** — replies no longer restart their animation from the first word every time Muse adds text
- **A proper typing cursor** — it sits right after the last letter you can see, glides along as text appears, moves cleanly to new lines and blinks once it catches up, instead of jumping ahead

## What's new in 1.8.1

- **Updates find you** — Aria now looks for updates every 4 hours while it's running and after your PC wakes from sleep, not only when it starts. Handy since Aria usually stays in the tray for days
- An update window that's already open (or downloading) is never interrupted, and if you close it, Aria waits a day before showing that version again

## What's new in 1.8.0

- **Drop, paste or browse** — drag a picture, GIF or video onto Settings → Appearance, paste one with Ctrl+V, or pick it with Choose file. PNG, JPG, GIF, WebP, AVIF, BMP, SVG, MP4, WebM and MOV
- **Pictures the right way round** — phone photos that came out sideways are turned upright automatically, and you can rotate or mirror any picture yourself
- **Position and size** — drag the picture to place it, scroll or use the slider to zoom from 50 to 300%, pick which part stays in view, and choose Fill, Fit, Actual size or Tile. Every picture (and every slide) remembers its own framing
- **Cover everything** — the background now shows behind Muse's sidebar and top bar too, and optionally behind Aria's title bar (the window buttons sit on top of the picture)
- **Recent backgrounds** — your last 12 pictures and videos stay one click away
- **Show or hide the background** from the tray menu or the command palette
- **Match background** — set the chat accent from your picture's colours
- **Faster and lighter** — huge photos are shrunk to screen size, heavy blur is done once instead of every frame, slideshows load one picture at a time, and with Battery saver GIFs and videos stand still on battery and pause while Aria is hidden
- **Keep text readable** — bright pictures get a little extra dimming, only as much as needed
- **Simpler Settings** — Appearance is now five clear tabs (Themes, Background, Chat, Typing, More), with rarely used options folded away under More options
- **The welcome tour shows once**, the first time Aria opens. Replay it any time from Settings
- **No more menu bar on Alt** — pressing Alt no longer pops up a File / Edit / View bar

## What's new in 1.7.0

- **Appearance** — a new section in Aria Settings to restyle Muse inside Aria, with a full-width live preview pinned at the top:
  - **Background**: a gradient, your own picture, a slideshow or a muted looping video. Blur it anywhere from 0 to 60 px (slider or exact number), dim it, and set how see-through Muse's bubbles and message box are, with their own frosted-glass blur. Pictures and videos stay on your PC
  - **Chat**: your own message colour and accent, chat font and code font, text size and chat width
  - **Typing**: replace Muse's text animation with Fade up, Blur in, Typewriter or Glow, at five speeds, with an optional caret and a soft sound when a reply finishes
  - **Themes**: Mint, Dusk, Ocean and Ember presets, save your own, export and import them as `.ariatheme` files, and switch themes automatically by time of day
- **Compatibility watcher** — Aria checks Muse's page on every load and after Muse updates. If Muse changes its layout, Aria re-learns where things are; anything it can't match is paused rather than left broken, and Settings → Appearance → Compatibility shows what's matched
- **Redesigned Settings window** — calmer, wider layout with bundled Inter, Space Grotesk and Cascadia Code fonts
- **Start with Windows** now appears as "Aria" in Task Manager's Startup tab

## What's new in 1.6.0

- **New installer** — `Aria-Desktop-<version>-Setup.exe` opens an animated setup window: pick a folder, choose Start menu / desktop shortcuts and start-with-Windows, watch it install, then launch. No admin rights needed
- **One-click updates** — when a new version is out, Aria shows what's new with a single **Update** button. Aria closes, a small updater window downloads the new version, checks it against GitHub's published SHA-256 checksum, installs it and reopens Aria. Works for both installed and portable copies
- **Animated uninstaller** — from Windows Settings → Apps or Aria Settings → Updates & About. Choose whether to keep your settings and sign-in, watch each step, and the last files clean themselves up when you close it
- **Aria everywhere in Windows** — the app's own icon and name are now built into `Aria.exe`, so the taskbar, Alt+Tab, Task Manager and notifications all show Aria with its logo instead of Electron

## What's new in 1.5.0

- **Redesigned Inspector** — new header with update, settings and **close** buttons (or press `Esc`); stat cards including a failed-request count; a labelled latency chart with an average line; pill tabs with live counts; tidy request rows you can **click to expand** (full URL, status, timing); an *Errors only* filter; a proper event timeline; grouped shortcut list; switch-style quick settings; and helpful empty states
- **Floating button that actually works** — click to open Aria, drag to move it anywhere (it remembers where you put it), right-click for a menu, drop files on it to share them. Three sizes
- **Crisp taskbar logo** — Windows now gets a multi-size icon and a proper app ID, so the Aria logo shows sharply in the taskbar, Alt+Tab and the tray
- **More settings** — turn global shortcuts off if they clash with other apps, ask before quitting, spell check, hardware acceleration, floating button size, mini panel width, Inspector width, hide telemetry by default, reset the floating button's position, clear cache, and restart Aria

## What's new in 1.4.0

- **New look** — a new Aria mark (a gradient "A" with a spark), used for the window, tray, taskbar, installer and in-app screens
- **Full-screen onboarding tour** — a scroll-through welcome with live, animated previews of quick chat, the Inspector, the command palette and settings (arrow keys / dots to navigate, `Esc` to skip; replay it from Aria Settings)
- **Aria Settings window** (`Ctrl+,`) — the app's own settings, outside the Muse page: General, Window, Appearance, Notifications, Shortcuts, and Updates & About
- **Aria button inside Muse** — a small Aria button in the bottom-right corner of the page (after onboarding) opens a menu with Aria Settings, the Inspector, the command palette, screenshot-to-chat and the shortcut list; every item shows its shortcut, so you learn the keys as you go (can be hidden in Aria Settings → Window)
- **Forgot a shortcut?** — press `Ctrl+/` (or `?` outside a text box), or pick *Keyboard shortcuts* from the Aria button or the command palette, for a full cheat sheet
- **New settings** — start hidden in the tray, default page zoom, download notifications, a shared accent colour, and **Reduce motion**
- **Launch splash** — a branded animated splash while Muse loads, instead of a blank window
- **Offline screen** — when the internet drops you get a proper "Can't reach Muse" screen that counts down, backs off, and reconnects automatically the moment you're back online
- **Smoother everywhere** — the Inspector slides in and out, tabs have a sliding indicator, only *new* log rows animate in (and the log no longer yanks you to the bottom while you're reading), stats tick when they change; the command palette animates and now supports `↑`/`↓`; the floating button pops in, glows, and reacts to presses and file drops
- **Fixes** — broken-page auto-recovery is now actually wired up; "Open Inspector" on the welcome screen no longer throws; leaving mini mode keeps your always-on-top preference; the floating button's icon now loads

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
| `Ctrl+,` | Aria Settings window (while Aria is focused) |
| `Ctrl+/` | Keyboard shortcut cheat sheet (while Aria is focused) |

### 🍎 Mac app parity
Features the official Mac app has that Chrome doesn't, recreated for Windows:
- **Quick chat** (`Alt+Space`) — a small floating chat card over whatever app is in front; `Esc` or the hotkey again closes it
- **Floating button** — an always-on-top Aria button (tray menu or Aria Settings); click to reopen, drag to move (position is remembered), right-click for a menu, **drop files onto it** to send their paths to the composer
- **Menu-bar icon** — system tray with quick chat, floating button, keep-awake, update check, start-with-Windows
- **Self-update check** — checks GitHub Releases on launch and from the tray, notifies when a newer version is out
- **Keep screen awake** toggle for long agent tasks

### 🔍 Inspector drawer
A dev-tools-style panel the web UI doesn't have:
- **Activity log** — every network call the app makes (method, host, path, status, timing), streamed live, with telemetry filtering, an errors-only filter, repeat collapsing, search, pause, and click-to-expand details
- **Status timeline** — thinking / searching / tool-activity events with timestamps, plus per-turn duration
- **Stats** — turns sent, estimated tokens, live stream speed (tokens/sec), latency sparkline, session time
- **Prompt snippets** — save go-to prompts, insert into the composer in one click
- **Export chat to Markdown** and **inspector log to JSON** in one click
- **Scratchpad** that persists locally, focus mode, accent themes, hotkey cheat sheet
- **Aria Settings** — a dedicated window (`Ctrl+,`, tray, palette, the Inspector's gear button) for start-with-Windows, start hidden, close-to-tray, keep-awake, always-on-top, global shortcuts, confirm-on-quit, spell check, hardware acceleration, floating button and its size, mini panel and Inspector width, default zoom, accent colour, reduce motion, notifications and update checks; stored locally and fully separate from Muse's built-in account settings, so nothing conflicts
- **Broken-page recovery** — if muse.ai ever loads as raw code, the app detects it, clears cache and reloads automatically (manual: Ctrl+Shift+R or tray → Hard reload)
- **Onboarding tour** on first launch and every update (replayable from Aria Settings → Appearance)
- **In-app update check** — version and update status in the Inspector header, with a download button when a newer release exists
- **Turn-done notification** when a reply finishes while the window is hidden

> Note: the Inspector shows only what reaches your machine. The model's
> internal reasoning is never sent to the client and cannot be displayed.

---

## ⬇️ Download

Grab the latest build from the [Releases](../../releases) page, or build it yourself (below).

1. Run **`Aria-Desktop-<version>-Setup.exe`** to install Aria (Start menu entry, optional desktop shortcut, listed in Windows Settings → Apps), or run **`Aria-Desktop-<version>-portable.exe`** to use it without installing
2. Windows SmartScreen will warn because the binary is unsigned:
   **More info → Run anyway**
3. Sign in with your Muse account once; the session persists
4. Future versions install themselves: click **Update** when Aria tells you one is out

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

- **`main.js`** — Electron main process: windows (main, quick chat, splash,
  settings, floating button), tray, global hotkeys, screenshot capture,
  context menu, offline/broken-page recovery, and a `webRequest` listener that
  streams muse.ai/meta.ai request metadata (paths only, query strings
  stripped) to the Inspector
- **`preload.js`** — injects the Inspector, command palette, onboarding
  tour, in-page Aria button and shortcut sheet into the page (each in its own shadow DOM) and observes page status
  changes and turn timing
- **`settings.html` / `settings.js` / `preload-settings.js`** — the Aria
  Settings window, talking to the main process through a narrow
  `contextBridge` API (settings are validated in the main process)
- **`splash.html`**, **`offline.html` / `offline.js`** — the launch splash and
  the offline screen, both local pages
- **`preload-float.js`** — the floating button's click, drag, right-click menu and file-drop handling
- **`installer.js`**, **`flow.html` / `flow.js` / `preload-flow.js`** — Aria's own installer, updater
  and uninstaller. The Setup file is the portable build renamed: when its name contains "Setup"
  (or it's started with `--setup`, `--uninstall`, `--download-update` or `--apply-update`), Aria
  runs one of these flows in a single animated window instead of the app. Updates are downloaded
  only from this repo's GitHub releases and must match the SHA-256 digest GitHub publishes
- **`appearance.js`** — the Appearance store in the main process: validates every setting, copies
  chosen pictures and videos into Aria's own folder, themes, import/export and the day/night schedule
- **`appearance-page.js`** — runs in the Muse page: background layer, glass, colours and fonts,
  the typing animations (drawn on a copy of the reply, so Muse's own text is never changed) and the
  compatibility watcher
- **`assets/fonts/`** — Inter, Space Grotesk and Cascadia Code (SIL Open Font License 1.1)
- **`scripts/make-setup.js`** — copies the portable build to `…-Setup.exe` after `npm run dist`
- **`assets/logo.svg`** — source of the logo; `assets/icon.png` and
  `build/icon.ico` are rendered from it

The renderer is sandboxed with context isolation and no Node integration.
Permissions (notifications, microphone for voice notes) are granted only to
muse.ai/meta.ai origins.

## 🤝 Contributing

Issues and pull requests are welcome. Please keep the app a thin shell: the
goal is desktop ergonomics around the official web app, not a reimplementation
of it.

## 📄 License

[MIT](LICENSE) © 2026 Junyu
