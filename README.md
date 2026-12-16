<div align="center">

<img src="assets/logo.svg" alt="Aria Desktop logo" width="104">

# Aria Desktop

### Your Muse agent, your way.

The [Muse](https://muse.ai) desktop app for people who want more: your own backgrounds and themes,
frosted glass, nine typing animations, global hotkeys, a quick-chat overlay,
and a live look at what your agent is doing.

<br>

[![Download for Windows](https://img.shields.io/badge/Download_for_Windows-b8f5d0?style=for-the-badge&logo=windows&logoColor=0b0e11&labelColor=b8f5d0&color=b8f5d0)](https://github.com/jjtjtyt6644/muse-desktop/releases/latest)

[![Latest release](https://img.shields.io/github/v/release/jjtjtyt6644/muse-desktop?style=flat-square&color=0b0e11&labelColor=1b2026&label=latest)](https://github.com/jjtjtyt6644/muse-desktop/releases/latest) [![Downloads](https://img.shields.io/github/downloads/jjtjtyt6644/muse-desktop/total?style=flat-square&color=0b0e11&labelColor=1b2026)](https://github.com/jjtjtyt6644/muse-desktop/releases) [![Windows 10 / 11](https://img.shields.io/badge/Windows-10%20%7C%2011-0b0e11?style=flat-square&labelColor=1b2026)](#install) [![License: MIT](https://img.shields.io/badge/license-MIT-0b0e11?style=flat-square&labelColor=1b2026)](LICENSE)

<br>

<img src="docs/screenshots/hero.jpg" alt="Aria Desktop with a custom background, glass panels and the Muse chat" width="100%">

<sub>Unofficial project, not affiliated with Meta. Sign in with your normal Muse account: same agent, chats, memory and connectors.</sub>

</div>

<br>

## Why Aria

Meta now has an official Muse app for Windows in the Microsoft Store (since 15 December 2026).
Aria is the independent alternative for people who want to make Muse their own and see what's going
on under the hood. It keeps its own sign-in and settings, so you can have both installed side by side.


<table>
<tr>
<td width="33%" valign="top">

**🎨 Make it yours**<br>
Your own picture, GIF, slideshow or video behind the chat, frosted glass, colours, fonts and nine typing animations.

</td>
<td width="33%" valign="top">

**⚡ One key away**<br>
<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> from anywhere, <kbd>Alt</kbd>+<kbd>Space</kbd> for a floating quick chat, screenshot straight into the conversation.

</td>
<td width="33%" valign="top">

**🔍 See it think**<br>
A built-in Inspector streams every request, status change and turn time, live, while your agent works.

</td>
</tr>
<tr>
<td valign="top">

**📎 Paste anything**<br>
Copy files in Explorer, press <kbd>Ctrl</kbd>+<kbd>V</kbd>, and they attach as real files. Drop them on the floating button too.

</td>
<td valign="top">

**🪶 Stays out of the way**<br>
Lives in the tray, starts with Windows if you like, and the floating button only catches clicks on itself.

</td>
<td valign="top">

**🔄 Updates itself**<br>
One click to update. Every download is checked against the release's SHA-256 before it installs.

</td>
</tr>
</table>

<br>

## 🎨 Make it yours

Drop in any picture, GIF or video (or paste one) and Aria puts it behind Muse: the chat, the
sidebar, even the title bar. Phone photos are turned upright automatically. Drag to place it,
zoom, rotate or mirror, and give Quick chat its own framing. Bright pictures get just enough
dimming to keep text readable.

<table>
<tr>
<td width="50%"><img src="docs/screenshots/background.jpg" alt="Background settings: position, zoom, rotate and blur"></td>
<td width="50%"><img src="docs/screenshots/typing.jpg" alt="Nine typing animations with a live preview"></td>
</tr>
<tr>
<td align="center"><sub><b>Position, zoom, blur and dim</b>, with a live preview of your chat</sub></td>
<td align="center"><sub><b>Nine typing animations</b>: Fade up, Soft focus, Slide in, Rise, Ink, Glow, Word by word, Typewriter</sub></td>
</tr>
</table>

- **Backgrounds**: gradients, pictures, animated GIFs, slideshows and muted looping videos, kept on your PC
- **Glass**: Muse's bubbles, message box and sidebar turn to frosted glass over your picture
- **Chat style**: your own accent (or one picked from your picture), message tint, chat and code fonts, text size and width
- **Typing**: a smooth cursor that follows the text, adjustable speed and an optional "reply finished" sound
- **Themes**: Mint, Dusk, Ocean and Ember, save your own, share them as `.ariatheme` files, and switch automatically for day and night
- **Battery saver**: GIFs and videos hold still on battery and pause while Aria is hidden

<p align="center"><img src="docs/screenshots/themes.jpg" alt="Theme picker" width="80%"></p>

> [!TIP]
> If a Muse update ever makes something look off, open **Settings → Appearance → More → Fix a spot**
> and click the part that looks wrong. Aria leaves it in Muse's own style. No update needed.

<br>

## ⚡ Always one shortcut away

<table>
<tr>
<td width="55%" valign="top">

| Shortcut | What it does |
|---|---|
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>A</kbd> | Show or hide Aria, from any app |
| <kbd>Alt</kbd>+<kbd>Space</kbd> | Quick chat over whatever you're doing |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | Screenshot to the chat |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Q</kbd> | Paste your clipboard (text, picture or files) |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>M</kbd> | Mini panel docked to the screen edge |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> | Always on top |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> | Inspector |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> | Command palette |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | Aria Settings |

</td>
<td width="45%" valign="top">

<img src="docs/screenshots/palette.jpg" alt="Command palette" width="100%">

<sub>Every action, one search away.</sub>

</td>
</tr>
</table>

<br>

## 🔍 The Inspector

A developer-tools style drawer the web app doesn't have:

- **Activity**: every request the page makes, live, with timing, status, search, an errors-only filter and noise hidden
- **Timeline**: thinking, searching and tool steps as they happen, with how long each turn took
- **Stats**: turns, estimated tokens, live tokens per second, a latency sparkline
- **Tools**: saved prompt snippets, a scratchpad, focus mode, and one-click export of the chat to Markdown or the log to JSON

<sub>It shows only what reaches your machine. The model's private reasoning is never sent to the app, so it can't be displayed.</sub>

<br>

## 🪟 A real Windows app

- **Quick chat** floats over any app and closes with <kbd>Esc</kbd>
- **Floating button**: always on top, drag it anywhere, drop files on it to attach them
- **Tray icon** with quick chat, keep-awake, background on/off and more; closing hides to the tray
- **Unread badge and taskbar flash** when your agent replies while Aria is in the background
- **Spell check, zoom, find in page** and a right-click "Ask Aria about this"
- **Recovers by itself** from dropped connections and broken page loads
- **Its own installer and uninstaller**, listed in Windows Settings → Apps

<p align="center"><img src="docs/screenshots/tour.jpg" alt="Welcome tour" width="80%"><br><sub>A short welcome tour on first launch.</sub></p>

<br>

## Install

1. Download **`Aria-Desktop-<version>-Setup.exe`** from the [latest release](https://github.com/jjtjtyt6644/muse-desktop/releases/latest)
   (or the **portable** `.exe` to run it without installing)
2. Windows SmartScreen may warn because the app isn't code-signed: **More info → Run anyway**
3. Sign in to Muse once. Aria remembers you.

That's it. Aria checks for updates on its own and asks before installing one.

**Needs:** Windows 10 or 11 (64-bit) and a Muse account.

<br>

## Privacy and safety

- Aria loads [muse.ai](https://muse.ai) itself: no API keys, no extra cost, no middleman server
- Settings, themes and your pictures stay in your Windows profile
- The page runs sandboxed with context isolation, and permissions (notifications, microphone) are granted only to Muse
- Updates come only from this repository's releases and must match GitHub's published SHA-256

<br>

<details>
<summary><b>Build from source</b></summary>

<br>

```bash
git clone https://github.com/jjtjtyt6644/muse-desktop.git
cd muse-desktop
npm install
npm start          # run in development
npm run dist       # build the installer and portable .exe
```

Packaging the installer on Linux or macOS needs [Wine](https://www.winehq.org/); the portable target builds without it.

</details>

<details>
<summary><b>How it works</b></summary>

<br>

| File | Role |
|---|---|
| `main.js` | Main process: windows (main, quick chat, splash, settings, floating button), tray, hotkeys, screenshots, file paste, recovery, update checks |
| `preload.js` | Injected into Muse in its own shadow DOM: Inspector, command palette, welcome tour, Aria button, shortcut sheet |
| `appearance.js` | Appearance store: validates every setting, keeps your pictures and videos, themes, import and export, day/night schedule |
| `appearance-page.js` | Runs in the Muse page: background, glass, colours and fonts, typing animations (drawn on a copy of the reply, so Muse's text is never changed) and the compatibility watcher |
| `settings.html` / `settings.js` | The Aria Settings window, talking to the main process through a narrow `contextBridge` API |
| `installer.js`, `flow.*` | Aria's own installer, updater and uninstaller in one animated window |
| `offline.*`, `splash.html` | The offline screen and launch splash |
| `assets/` | Logo, icons and the bundled Inter, Space Grotesk and Cascadia Code fonts (SIL OFL 1.1) |

</details>

<br>

## What's new

Every release and its notes are on the [Releases page](https://github.com/jjtjtyt6644/muse-desktop/releases).

## Contributing

Issues and pull requests are welcome. Aria aims to stay a thin, polished shell around the
official web app, not a replacement for it.

## License

[MIT](LICENSE) © 2026 Junyu

<sub>Aria Desktop is an independent project. It is not affiliated with, endorsed by or sponsored by Meta. "Muse" is a product of Meta.</sub>
