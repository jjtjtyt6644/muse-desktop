// Aria Desktop — unofficial Windows wrapper for muse.ai, built for Junyu.
// The web app is the real Aria; this shell adds what a browser tab can't:
// tray + global hotkeys, screenshot-to-clipboard, mini always-on-top mode,
// taskbar flash on replies, right-click menu, zoom/find, spellcheck.
const { app, BrowserWindow, Tray, Menu, globalShortcut, shell, nativeImage,
        session, desktopCapturer, clipboard, screen, Notification, ipcMain, dialog, powerSaveBlocker, powerMonitor } = require('electron');
const path = require('path');
const url = require('url');
const fs = require('fs');
const installer = require('./installer');
const appearance = require('./appearance');
const bridge = require('./bridge');
const bridgeCore = require('./bridge-core');
const ariaFacts = require('./aria-facts');
// Setup, uninstall and update-apply runs are the same build in a different mode.
const FLOW = installer.detectFlow();
// Development only: run a second copy with its own profile (never in the packaged app).
if (!app.isPackaged && process.env.ARIA_DEV_PROFILE && path.isAbsolute(process.env.ARIA_DEV_PROFILE)) app.setPath('userData', process.env.ARIA_DEV_PROFILE);

const HOME_URL = 'https://muse.ai';
const ICON = path.join(__dirname, 'assets', 'icon.png');
// Windows picks the right size out of a multi-size .ico, so the taskbar, Alt+Tab
// and tray icons stay crisp; the PNG is kept for notifications and the pages.
const WIN_ICON = process.platform === 'win32' ? path.join(__dirname, 'assets', 'icon.ico') : ICON;
if (process.platform === 'win32') app.setAppUserModelId('ai.muse.aria-desktop');
// Present as regular Chrome on Windows so Google/Meta sign-in flows
// don't reject the embedded browser as a disallowed user agent.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let win = null;
let tray = null;
let quitting = false;
let mini = false;
let quickWin = null;
let floatWin = null;
let awakeId = null;
let settingsWin = null;
// Wrapper settings — separate from Muse's built-in settings, persisted locally.
const settingsFile = () => path.join(app.getPath('userData'), 'wrapper-settings.json');
const DEFAULTS = { startWithWindows: false, floatingButton: false, keepAwake: false,
  alwaysOnTop: false, closeToTray: true, notifyTurnDone: true, autoUpdateCheck: true,
  startHidden: false, notifyDownloads: true, zoomLevel: 0, accent: '#b8f5d0', reduceMotion: false, showDock: true, sidebarButton: true, keepPageLoaded: false,
  globalHotkeys: true, spellcheck: true, hardwareAcceleration: true, miniWidth: 440,
  floatSize: 'medium', inspectorWidth: 400, hideTelemetry: true, confirmQuit: false, skippedVersion: '', welcomeSeen: false,
  // Teaching Aria about this app: only with the consent box in the welcome tour.
  teachAria: false, teachSent: false, teachAttempts: 0, teachUpdates: true, teachToldVersion: '', teachUpdateFor: '', teachUpdateAttempts: 0,
  tailscaleAskDismissed: false, tailscaleGuidePending: false };
// Only Aria Desktop itself changes these; pages can't.
const MAIN_ONLY = new Set(['tailscaleGuidePending', 'teachSent', 'teachAttempts', 'teachToldVersion', 'teachUpdateFor', 'teachUpdateAttempts']);
let settings = { ...DEFAULTS, bridge: bridgeCore.cleanSettings() };
function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    for (const [k, v] of Object.entries(saved)) if (validSetting(k, v)) settings[k] = v; // ignore tampered values
    settings.bridge = bridgeCore.cleanSettings(saved.bridge); // GUI Bridge settings, validated by bridge-core
  } catch {}
  return settings;
}
// Everything except the GUI Bridge block, which only the Settings window's bridge page sees.
const publicSettings = () => { const { bridge: _b, ...rest } = settings; return rest; };
function saveSettings() { try { fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch {} }
// Startup entry is named "Aria" (older versions left Electron's default name, shown as "Electron").
// The dev copy never touches it, so testing can't break the installed app's entry.
const OLD_STARTUP_NAME = 'electron.app.Electron';
function setStartup(on) {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: false, name: OLD_STARTUP_NAME });
  app.setLoginItemSettings({ openAtLogin: on, name: 'Aria' });
}
function migrateStartup() {
  if (!app.isPackaged || process.platform !== 'win32') return;
  if (app.getLoginItemSettings({ name: OLD_STARTUP_NAME }).openAtLogin) setStartup(true);
}
function applySetting(key, value) {
  settings[key] = value; saveSettings();
  if (key === 'startWithWindows') setStartup(!!value);
  if (key === 'floatingButton') { const on = !!(floatWin && !floatWin.isDestroyed()); if (value !== on) toggleFloatButton(); }
  if (key === 'keepAwake') {
    if (value && awakeId == null) awakeId = powerSaveBlocker.start('prevent-display-sleep');
    if (!value && awakeId != null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
  }
  const live = win && !win.isDestroyed();
  if (key === 'alwaysOnTop' && live) win.setAlwaysOnTop(value, 'floating');
  if (key === 'zoomLevel' && live) win.webContents.setZoomLevel(value);
  if (key === 'globalHotkeys') registerShortcuts();
  if (key === 'spellcheck') session.fromPartition('persist:aria').setSpellCheckerEnabled(!!value);
  if (key === 'floatSize' && floatWin && !floatWin.isDestroyed()) { toggleFloatButton(); toggleFloatButton(); }
  if (key === 'miniWidth' && mini && live) {
    const { workArea } = screen.getDisplayMatching(win.getBounds());
    win.setBounds({ x: workArea.x + workArea.width - value, y: workArea.y, width: value, height: workArea.height });
  }
  broadcastSettings();
  return settings;
}
// Keep every surface in step: the page overlay, the settings window, the tray, the float button.
function broadcastSettings() {
  const payload = { ...publicSettings(), version: app.getVersion() };
  for (const w of [win, quickWin, settingsWin, floatWin]) {
    if (w && !w.isDestroyed()) w.webContents.send('aria:settings-changed', payload);
  }
  if (tray) buildTrayMenu();
}
// ---- Teaching Aria about this app ----
// Only if the user ticked "Teach Aria about this app" in the welcome tour. The setup message is
// sent once (up to 3 launches if it fails); after updates, one short note per version, unless
// that's switched off in Settings. Never the user's own draft, never the bridge token.
let teachTried = false, teaching = false;
function autoSend(text) {
  return new Promise((resolve) => {
    if (!win || win.isDestroyed()) return resolve({ ok: false, reason: 'no-window' });
    const id = Math.random().toString(36).slice(2);
    const done = (r) => { ipcMain.removeListener('aria:auto-send-result', onResult); clearTimeout(timer); resolve(r); };
    const onResult = (e, rid, r) => { if (e.sender === win.webContents && rid === id) done(r && typeof r === 'object' ? { ok: r.ok === true, reason: String(r.reason || '') } : { ok: false, reason: 'bad-reply' }); };
    const timer = setTimeout(() => done({ ok: false, reason: 'timeout' }), 90000);
    ipcMain.on('aria:auto-send-result', onResult);
    win.webContents.send('aria:auto-send', { id, text });
  });
}
async function maybeTeachAria() {
  if (teaching || !settings.teachAria || !win || win.isDestroyed()) return;
  const v = app.getVersion();
  let kind = '', text = '';
  if (!settings.teachSent) {
    if (settings.teachAttempts >= 3) return;
    kind = 'setup'; text = ariaFacts.setupMessage(v, bridge.status().address);
    applySetting('teachAttempts', settings.teachAttempts + 1);
  } else if (settings.teachUpdates && settings.teachToldVersion !== v) {
    text = ariaFacts.updateMessage(v);
    if (!text) { applySetting('teachToldVersion', v); return; }
    const tries = settings.teachUpdateFor === v ? settings.teachUpdateAttempts : 0;
    if (tries >= 3) return;
    kind = 'update';
    applySetting('teachUpdateFor', v); applySetting('teachUpdateAttempts', tries + 1);
  } else return;
  teaching = true;
  let r;
  try { r = await autoSend(text); } finally { teaching = false; }
  if (r.ok) {
    if (kind === 'setup') applySetting('teachSent', true);
    applySetting('teachToldVersion', v);
    return;
  }
  // You were typing your own message: that try doesn't count. Try again in two minutes.
  if (r.reason === 'draft') {
    if (kind === 'setup') applySetting('teachAttempts', Math.max(0, settings.teachAttempts - 1));
    else applySetting('teachUpdateAttempts', Math.max(0, settings.teachUpdateAttempts - 1));
    setTimeout(maybeTeachAria, 120000);
    return;
  }
  if (kind === 'setup' && settings.teachAttempts >= 3) {
    new Notification({ title: 'Aria', body: 'Couldn\'t send the setup message to Aria. You can send it from Aria Settings → GUI Bridge → Teach Aria.', icon: ICON }).show();
  }
}

const SETTING_TYPES = { zoomLevel: 'number', accent: 'string', miniWidth: 'number', floatSize: 'string', inspectorWidth: 'number', skippedVersion: 'string',
  teachAttempts: 'number', teachToldVersion: 'string', teachUpdateFor: 'string', teachUpdateAttempts: 'number' };
function validSetting(key, value) {
  if (!(key in DEFAULTS)) return false;
  const type = SETTING_TYPES[key] || 'boolean';
  if (typeof value !== type) return false;
  if (key === 'zoomLevel') return value >= -3 && value <= 3;
  if (key === 'accent') return /^#[0-9a-f]{6}$/i.test(value);
  if (key === 'skippedVersion' || key === 'teachToldVersion' || key === 'teachUpdateFor') return /^[0-9.]{0,20}$/.test(value);
  if (key === 'teachAttempts' || key === 'teachUpdateAttempts') return Number.isInteger(value) && value >= 0 && value <= 10;
  if (key === 'miniWidth') return value >= 340 && value <= 720;
  if (key === 'inspectorWidth') return value >= 340 && value <= 560;
  if (key === 'floatSize') return ['small', 'medium', 'large'].includes(value);
  return true;
}

// Our own settings window: a local page, not part of muse.ai.
function openSettings(section) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    if (settingsWin.isMinimized()) settingsWin.restore();
    if (settingsWin.webContents.isLoading()) return; // ready-to-show will show it
    settingsWin.show(); settingsWin.focus();
    if (section) settingsWin.webContents.send('aria:settings-section', section);
    return;
  }
  settingsWin = new BrowserWindow({
    width: 1120, height: 780, minWidth: 820, minHeight: 560,
    title: 'Aria Settings', icon: WIN_ICON, frame: false, show: false,
    backgroundColor: '#0b0e11', autoHideMenuBar: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true,
      preload: path.join(__dirname, 'preload-settings.js') },
  });
  settingsWin.loadFile(path.join(__dirname, 'settings.html'), section ? { hash: section } : undefined);
  settingsWin.once('ready-to-show', () => settingsWin.show());
  settingsWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWin.webContents.on('will-navigate', (e) => e.preventDefault());
  settingsWin.on('closed', () => { settingsWin = null; });
}
let prevBounds = null;

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch { return {}; }
}
function saveState() {
  if (!win || mini) return;
  const b = win.getBounds();
  try { fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() })); } catch {}
}

// Only web and mail links ever go to Windows. Anything else (about:, file:, custom schemes) is dropped.
function openOutside(url) {
  try { if (['https:', 'http:', 'mailto:'].includes(new URL(url).protocol)) shell.openExternal(url); } catch {}
}
// window.open with popup features, or a blank window that the page fills in afterwards.
function isSignInPopup(url, disposition) {
  if (!url || url === 'about:blank') return true;
  try { return new URL(url).protocol === 'https:' && disposition === 'new-window'; } catch { return false; }
}
function popupOptions() {
  return {
    width: 520, height: 720, center: true, autoHideMenuBar: true, backgroundColor: '#0b0e11', title: 'Sign in',
    parent: win && !win.isDestroyed() ? win : undefined, icon: WIN_ICON,
    // No preload: a sign-in page is someone else's site and gets none of Aria's page script.
    webPreferences: { preload: undefined, partition: 'persist:aria', contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  };
}
// Links and pop-ups from a Muse page (main window, Quick chat).
function guardMuse(wc) {
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (isInternal(url)) return { action: 'allow' };
    if (isSignInPopup(url, disposition)) return { action: 'allow', overrideBrowserWindowOptions: popupOptions() };
    openOutside(url);
    return { action: 'deny' };
  });
  wc.on('did-create-window', (child) => wirePopup(child));
  wc.on('will-navigate', (e, url) => {
    if (!isInternal(url)) { e.preventDefault(); openOutside(url); }
  });
}
// A sign-in window may go anywhere on the web; its own links and pop-ups open in the browser.
function wirePopup(child) {
  child.setMenuBarVisibility(false);
  child.webContents.setWindowOpenHandler(({ url, disposition }) => {
    if (isSignInPopup(url, disposition)) return { action: 'allow', overrideBrowserWindowOptions: popupOptions() };
    openOutside(url);
    return { action: 'deny' };
  });
  child.webContents.on('did-create-window', (c) => wirePopup(c));
  child.webContents.on('will-navigate', (e, url) => {
    let p = ''; try { p = new URL(url).protocol; } catch {}
    if (p !== 'https:' && p !== 'http:') { e.preventDefault(); openOutside(url); }
  });
}

function isInternal(url) {
  try {
    const h = new URL(url).hostname;
    return h === 'muse.ai' || h.endsWith('.muse.ai') ||
           h === 'meta.ai' || h.endsWith('.meta.ai') ||
           h === 'meta.com' || h.endsWith('.meta.com') ||
           h.endsWith('.facebook.com') || h.endsWith('.instagram.com') ||
           h.endsWith('.threads.net') ||
           h === 'accounts.google.com' || h.endsWith('.google.com');
  } catch { return false; }
}

function showWin() { if (win) { wake(); win.show(); win.focus(); win.flashFrame(false); } }

// ------------------------------------------------------------------ memory
// While Aria sits hidden in the tray (not just minimised) for 5 minutes, the Muse page is
// swapped for a blank one, which frees most of its memory. It comes back when you open Aria.
// Never while a reply is coming in, a download is running or the GUI Bridge is working.
const SLEEP_MS = (!app.isPackaged && Number(process.env.ARIA_TEST_SLEEP_MS)) || 5 * 60 * 1000;
const SLEEP_PAGE = 'data:text/html;charset=utf-8,' + encodeURIComponent('<!doctype html><title>Muse</title><body style="margin:0;background:#0b0e11"></body>');
let sleepTimer = null, asleepUrl = null, waking = null, activeDownloads = 0, quickSleepTimer = null;
const onMuse = (wc) => { try { return /^(muse|www\.muse)\.ai$/.test(new URL(wc.getURL()).hostname); } catch { return false; } };
// Ask the page whether anything has changed on it lately. No answer counts as busy.
function pageQuiet(wc) {
  return new Promise((resolve) => {
    const done = (v) => { clearTimeout(t); ipcMain.removeListener('aria:idle-reply', on); resolve(v); };
    const t = setTimeout(() => done(false), 2000);
    function on(e, r) { if (e.sender === wc) done(!!r && !r.streaming && r.quietMs > 45000); }
    ipcMain.on('aria:idle-reply', on);
    wc.send('aria:idle-query');
  });
}
async function canSleep(w) {
  if (settings.keepPageLoaded || !w || w.isDestroyed() || w.isVisible()) return false;
  const wc = w.webContents;
  if (!onMuse(wc) || wc.isLoading() || activeDownloads > 0 || bridge.isBusy()) return false;
  return pageQuiet(wc);
}
function scheduleSleep() {
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(async function tryIt() {
    if (!win || win.isDestroyed() || win.isVisible() || asleepUrl) return;
    if (!(await canSleep(win))) { sleepTimer = setTimeout(tryIt, 30000); return; }
    if (win.isVisible()) return;
    asleepUrl = win.webContents.getURL();
    win.loadURL(SLEEP_PAGE).catch(() => {});
  }, SLEEP_MS);
}
function wake() {
  clearTimeout(sleepTimer);
  if (!asleepUrl || !win || win.isDestroyed()) return;
  const url = asleepUrl; asleepUrl = null;
  const wc = win.webContents;
  waking = new Promise((r) => {
    const t = setTimeout(r, 15000);
    wc.once('did-finish-load', () => { clearTimeout(t); setTimeout(r, 1200); });
  }).then(() => { waking = null; });
  win.loadURL(url).catch(() => {});
}
// Send to the main page, waking it first if it was put to sleep.
function toPage(ch, ...args) {
  if (!win || win.isDestroyed()) return;
  if (asleepUrl) wake();
  if (waking) waking.then(() => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...args); });
  else win.webContents.send(ch, ...args);
}
// Quick chat is a second copy of Muse: close it after 5 minutes hidden.
function scheduleQuickSleep() {
  clearTimeout(quickSleepTimer);
  quickSleepTimer = setTimeout(async function tryIt() {
    const q = quickWin;
    if (!q || q.isDestroyed() || q.isVisible()) return;
    if (!(await canSleep(q))) { quickSleepTimer = setTimeout(tryIt, 60000); return; }
    if (q.isVisible()) return;
    q.destroy(); if (quickWin === q) quickWin = null;
  }, SLEEP_MS);
}
// Memory in use by all of Aria's processes, in MB.
function memoryNow() {
  const parts = { app: 0, page: 0, graphics: 0, other: 0 };
  for (const m of app.getAppMetrics()) {
    const mb = (m.memory.privateBytes || m.memory.workingSetSize || 0) / 1024;
    const k = m.type === 'Browser' ? 'app' : m.type === 'Tab' ? 'page' : m.type === 'GPU' ? 'graphics' : 'other';
    parts[k] += mb;
  }
  for (const k of Object.keys(parts)) parts[k] = Math.round(parts[k]);
  return { total: parts.app + parts.page + parts.graphics + parts.other, ...parts };
}
let trayBase = 'Aria — Ctrl+Shift+A';
function setTrayTip(base) {
  if (base) trayBase = base;
  if (tray && !tray.isDestroyed()) tray.setToolTip(`${trayBase}\nUsing ${memoryNow().total} MB of memory`);
}

function toggleWindow() {
  if (!win) return createWindow();
  if (win.isVisible() && win.isFocused()) win.hide();
  else showWin();
}

// Ctrl+Shift+M: narrow always-on-top panel docked to the right edge.
function toggleMini() {
  if (!win) return;
  if (!mini) {
    prevBounds = win.getBounds();
    const { workArea } = screen.getDisplayMatching(prevBounds);
    win.setAlwaysOnTop(true, 'floating');
    const w = settings.miniWidth || 440;
    win.setBounds({ x: workArea.x + workArea.width - w, y: workArea.y, width: w, height: workArea.height });
    mini = true;
  } else {
    win.setAlwaysOnTop(!!settings.alwaysOnTop, 'floating');
    if (prevBounds) win.setBounds(prevBounds);
    mini = false;
  }
  showWin();
}

// Ctrl+Shift+S: screenshot the primary display to the clipboard, then
// pop Aria open so Junyu can just Ctrl+V it into chat.
// Files copied in Explorer, as paths (the clipboard holds them as file:// links).
function clipboardFilePaths() {
  let paths = [];
  try {
    paths = String(clipboard.read('text/uri-list') || '').split(/\r?\n/).map((s) => s.trim())
      .filter((s) => /^file:/i.test(s)).map((u) => { try { return url.fileURLToPath(u); } catch { return ''; } }).filter(Boolean);
  } catch {}
  if (!paths.length && process.platform === 'win32') {
    try {
      const p = clipboard.readBuffer('FileNameW').toString('utf16le').split('\0')[0];
      if (/^(?:[a-zA-Z]:\\|\\\\)/.test(p)) paths = [p];
    } catch {}
  }
  return paths.slice(0, 10);
}
const ATTACH_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
  avif: 'image/avif', heic: 'image/heic', pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json',
  html: 'text/html', mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip' };
// Read files to attach in Muse: regular files only, at most 10, 50 MB each.
async function readAttachments(paths) {
  const out = [];
  for (const p of paths.slice(0, 10)) {
    try {
      if (!path.isAbsolute(p)) continue;
      const st = await fs.promises.stat(p);
      if (!st.isFile() || st.size > 50 * 1048576) continue;
      const ext = path.extname(p).slice(1).toLowerCase();
      out.push({ name: path.basename(p), type: ATTACH_MIME[ext] || 'application/octet-stream', bytes: await fs.promises.readFile(p) });
    } catch {}
  }
  return out;
}
async function screenshotToChat() {
  try {
    const display = screen.getPrimaryDisplay();
    const { width, height } = display.size;
    const scale = display.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) },
    });
    const src = sources.find(s => String(s.display_id) === String(display.id)) || sources[0];
    if (!src) return;
    clipboard.writeImage(src.thumbnail);
    showWin();
    new Notification({ title: 'Aria', body: 'Screenshot copied — press Ctrl+V in chat to send it to me.', icon: ICON }).show();
  } catch (e) { /* capture unavailable; stay silent */ }
}


// --- Mac app parity ---------------------------------------------------------
// Quick chat: Alt+Space floating card over whatever app is in front.
function toggleQuickChat() {
  if (!quickWin || quickWin.isDestroyed()) {
    const { workArea } = screen.getPrimaryDisplay();
    quickWin = new BrowserWindow({
      width: 440, height: 600,
      x: workArea.x + workArea.width - 460, y: workArea.y + 20,
      title: 'Aria Quick Chat', icon: WIN_ICON, autoHideMenuBar: false,
      alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#111111',
      webPreferences: { partition: 'persist:aria', contextIsolation: true,
        nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
    });
    quickWin.webContents.setUserAgent(UA);
    guardMuse(quickWin.webContents);
    quickWin.loadURL(HOME_URL);
    quickWin.on('close', (e) => { if (!quitting) { e.preventDefault(); quickWin.hide(); } });
    quickWin.on('hide', scheduleQuickSleep);
    quickWin.on('show', () => clearTimeout(quickSleepTimer));
    quickWin.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') quickWin.hide();
    });
    return;
  }
  if (quickWin.isVisible() && quickWin.isFocused()) quickWin.hide();
  else { quickWin.show(); quickWin.focus(); }
}

// Floating button: stays on screen; click reopens Aria, drag to move,
// right-click for a menu, drop files on it to share them.
const FLOAT_SIZES = { small: 44, medium: 56, large: 68 };
const floatStateFile = () => path.join(app.getPath('userData'), 'float-state.json');
let floatDrag = null;
function floatStart(size) {
  const pad = 10, box = size + pad * 2;
  const { workArea } = screen.getPrimaryDisplay();
  let pos = null;
  try { pos = JSON.parse(fs.readFileSync(floatStateFile(), 'utf8')); } catch {}
  const fits = pos && screen.getAllDisplays().some(({ workArea: w }) =>
    pos.x >= w.x - box / 2 && pos.y >= w.y - box / 2 && pos.x <= w.x + w.width - box / 2 && pos.y <= w.y + w.height - box / 2);
  return fits ? { x: pos.x, y: pos.y, box, pad }
    : { x: workArea.x + workArea.width - box - 12, y: workArea.y + workArea.height - box - 12, box, pad };
}
function toggleFloatButton() {
  if (floatWin && !floatWin.isDestroyed()) { floatWin.close(); floatWin = null; return; }
  const size = FLOAT_SIZES[settings.floatSize] || 56;
  const { x, y, box, pad } = floatStart(size);
  floatWin = new BrowserWindow({
    width: box, height: box, x, y,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, hasShadow: false, focusable: true, title: 'Aria button',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true,
      preload: path.join(__dirname, 'preload-float.js') },
  });
  const fw = floatWin;
  fw.on('closed', () => { if (floatWin === fw) floatWin = null; });
  // Inline the icon: a data: page can't load file:// images.
  const iconUrl = 'data:image/png;base64,' + fs.readFileSync(ICON).toString('base64');
  const accent = settings.accent || '#b8f5d0';
  const r = Math.round(size * 0.29);
  floatWin.loadURL('data:text/html,' + encodeURIComponent(`<!doctype html><html><head><style>
    html,body{margin:0;height:100%;background:transparent;overflow:hidden;user-select:none}
    body{display:grid;place-items:center}
    .f{position:relative;width:${size}px;height:${size}px;cursor:pointer;touch-action:none;animation:pop .5s cubic-bezier(.34,1.56,.64,1) both}
    .f img{width:${size}px;height:${size}px;display:block;pointer-events:none;filter:drop-shadow(0 4px 8px rgba(0,0,0,.45));transition:transform .25s cubic-bezier(.22,1,.36,1),filter .25s}
    .f:hover img{transform:scale(1.07);filter:drop-shadow(0 6px 12px rgba(0,0,0,.5))}
    .ring{position:absolute;inset:-4px;border-radius:${r + 4}px;border:2px solid var(--a);opacity:0;pointer-events:none}
    .idle .ring{animation:glow 3.6s ease-in-out infinite}
    .f:hover .ring{opacity:.55;animation:none;transition:opacity .2s}
    .over .ring{opacity:1;animation:none;transform:scale(1.05);transition:opacity .15s ease,transform .2s ease}
    .over img{transform:scale(1.1)}
    .press img{transform:scale(.9);transition-duration:.08s}
    .drag{cursor:grabbing}.drag img{transform:scale(1.04)}
    .dropped .ring{animation:ping .6s cubic-bezier(.22,1,.36,1)}
    .clicked img{animation:tap .35s cubic-bezier(.34,1.56,.64,1)}
    @keyframes pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
    @keyframes glow{0%,100%{opacity:0;transform:scale(.96)}50%{opacity:.4;transform:scale(1.02)}}
    @keyframes ping{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(1.3)}}
    @keyframes tap{0%{transform:scale(.9)}100%{transform:scale(1)}}
    .rm *{animation:none!important;transition:none!important}
    @media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
  </style></head><body title="Aria: click to open, drag to move, right-click for more, drop files to share" style="--a:${accent}">
  <div class="f idle${settings.reduceMotion ? ' rm' : ''}" id="f"><img src="${iconUrl}" alt=""><div class="ring"></div></div>
  </body></html>`));
  floatWin.setAlwaysOnTop(true, 'screen-saver');
  // The window is a little bigger than the icon (room for its shadow and ring). Only
  // the icon itself takes the mouse: everywhere else clicks, scrolls and drags go
  // straight through to whatever is underneath. Checked from here, not the page, so
  // it also works while a file is being dragged over from Explorer.
  let inside = null;
  fw.setIgnoreMouseEvents(true);
  const hit = setInterval(() => {
    if (fw.isDestroyed()) { clearInterval(hit); return; }
    const p = screen.getCursorScreenPoint(), b = fw.getBounds();
    const dx = Math.abs(p.x - (b.x + b.width / 2)), dy = Math.abs(p.y - (b.y + b.height / 2)), h = size / 2;
    // Rounded-square icon: inside the square, minus the corners outside the rounding.
    const cr = r, over = dx <= h && dy <= h && !(dx > h - cr && dy > h - cr && Math.hypot(dx - (h - cr), dy - (h - cr)) > cr);
    const want = over || !!floatDrag;
    if (want !== inside) { inside = want; fw.setIgnoreMouseEvents(!want); }
  }, 60);
  fw.on('closed', () => clearInterval(hit));
}
function floatSender(e) { return floatWin && !floatWin.isDestroyed() && e.sender === floatWin.webContents; }
function floatMenu() {
  Menu.buildFromTemplate([
    { label: 'Open Aria', click: showWin },
    { label: 'Quick chat', click: toggleQuickChat },
    { label: 'Screenshot to chat', click: screenshotToChat },
    { type: 'separator' },
    { label: 'Aria Settings…', click: () => openSettings('window') },
    { label: 'Reset position', click: () => { try { fs.unlinkSync(floatStateFile()); } catch {} toggleFloatButton(); toggleFloatButton(); } },
    { label: 'Hide floating button', click: () => applySetting('floatingButton', false) },
  ]).popup({ window: floatWin });
}


// Self-update check against GitHub Releases (Mac app parity).
function fetchLatestRelease() {
  return new Promise((resolve) => {
    const https = require('https');
    const req = https.get({
      hostname: 'api.github.com',
      path: '/repos/jjtjtyt6644/muse-desktop/releases/latest',
      headers: { 'User-Agent': 'aria-desktop', Accept: 'application/vnd.github+json' },
    }, (res) => {
      let data = '';
      res.on('data', (c) => data += c);
      res.on('end', () => {
        try {
          const rel = JSON.parse(data);
          const latest = String(rel.tag_name || '').replace(/^v/, '');
          const current = app.getVersion();
          const assets = (rel.assets || []).map((a) => ({ name: a.name, size: a.size, digest: a.digest, url: a.browser_download_url }));
          resolve({ latest, current, url: rel.html_url, assets, notes: String(rel.body || '').slice(0, 12000),
            newer: !!latest && latest.localeCompare(current, undefined, { numeric: true }) > 0 });
        } catch { resolve({ error: 'bad response', current: app.getVersion() }); }
      });
    });
    req.on('error', () => resolve({ error: 'offline', current: app.getVersion() }));
    req.setTimeout(8000, () => { req.destroy(); resolve({ error: 'timeout', current: app.getVersion() }); });
  });
}

const updaterContext = () => ({
  setSetting: (k, v) => { if (validSetting(k, v)) applySetting(k, v); },
  getSetting: (k) => settings[k],
  beforeQuit: () => { quitting = true; globalShortcut.unregisterAll(); if (tray) tray.destroy(); },
});
// Newer release: show the update screen. Automatic checks respect "Skip this version",
// never disturb an update window that's already open, and after the window is
// closed they wait a day before showing the same version again.
const UPDATE_EVERY = (!app.isPackaged && +process.env.ARIA_UPDATE_EVERY_MS) || 4 * 3600e3, REMIND_AFTER = 24 * 3600e3; // the env override is for testing unpackaged copies only
let lastCheck = 0, lastPrompt = { version: '', at: 0 };
async function checkForUpdates(manual) {
  if (!manual && installer.flowOpen()) return {};
  lastCheck = Date.now();
  const r = await fetchLatestRelease();
  const nagged = r.latest === lastPrompt.version && Date.now() - lastPrompt.at < REMIND_AFTER;
  if (r.newer && (manual || (r.latest !== settings.skippedVersion && !nagged && !installer.flowOpen()))) {
    lastPrompt = { version: r.latest, at: Date.now() };
    installer.showUpdate({ ...r, background: !manual }, updaterContext());
  } else if (manual) {
    new Notification({ title: 'Aria',
      body: r.error ? 'Update check failed.' : `You're on the latest version (v${r.current}).`, icon: ICON }).show();
  }
  return r;
}

// Give Windows our name and logo for notifications (instead of "Electron" or a raw id).
function registerIdentity() {
  try {
    const png = path.join(app.getPath('userData'), 'aria-icon.png');
    fs.writeFileSync(png, fs.readFileSync(ICON));
    installer.registerAppIdentity(png);
  } catch {}
}

let lastRecovery = 0;
let retryTimer = null;
let retryCount = 0;
async function hardReload() {
  if (!win) return;
  try { await win.webContents.session.clearCache(); } catch {}
  win.webContents.reloadIgnoringCache();
}
function scheduleRetry() {
  if (retryTimer) return;
  const delay = Math.min(3000 * Math.pow(2, retryCount), 30000);
  retryCount++;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (win && !win.isDestroyed()) win.webContents.reloadIgnoringCache();
  }, delay);
}
// Our own offline screen instead of a blank or Chromium error page. It counts
// down (backing off 5s → 60s) and navigates back to Muse by itself.
function showOffline() {
  if (!win || win.isDestroyed()) return;
  const delay = Math.min(5 * Math.pow(2, retryCount), 60);
  retryCount++;
  win.loadFile(path.join(__dirname, 'offline.html'),
    { query: { delay: String(delay), accent: settings.accent || '' } }).catch(() => {});
}

// Branded launch splash while Muse loads; the main window appears when ready.
let splashWin = null;
let revealed = false;
let pendingMaximize = false;
function showSplash() {
  splashWin = new BrowserWindow({
    width: 300, height: 290, frame: false, transparent: true, resizable: false, movable: true,
    skipTaskbar: true, show: false, center: true, icon: WIN_ICON, title: 'Aria',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  splashWin.loadFile(path.join(__dirname, 'splash.html'));
  splashWin.once('ready-to-show', () => { if (splashWin && !revealed) splashWin.show(); });
  splashWin.on('closed', () => { splashWin = null; });
}
let revealTimer = null;
function revealMain() {
  clearTimeout(revealTimer);
  if (revealed || !win || win.isDestroyed()) return;
  revealed = true;
  if (!settings.startHidden) {
    if (pendingMaximize) win.maximize();
    win.show();
  }
  const sp = splashWin;
  if (sp && !sp.isDestroyed()) {
    sp.webContents.executeJavaScript("document.body.classList.add('out')").catch(() => {});
    setTimeout(() => { if (!sp.isDestroyed()) sp.destroy(); }, 260);
  }
}

function watchForBrokenPage() {
  const wc = win.webContents;
  wc.on('did-finish-load', async () => {
    if (!wc.getURL().startsWith('https://')) return; // our offline page
    retryCount = 0;
    try {
      const broken = await wc.executeJavaScript(
        `(() => { const t = document.body ? document.body.innerText.slice(0,600) : '';
           return t.includes('__HATCH_PREHYDRATION') || t.includes('data-sonner-toaster') || t.includes('chrome-extension://'); })()`);
      if (broken && Date.now() - lastRecovery > 120000) {
        lastRecovery = Date.now();
        new Notification({ title: 'Aria', body: 'Page loaded broken — clearing cache and reloading.', icon: ICON }).show();
        hardReload();
      }
    } catch {}
  });
  wc.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = aborted (normal navigation)
    showOffline();
  });
  wc.on('render-process-gone', () => scheduleRetry());
  wc.on('unresponsive', () => scheduleRetry());
}

function createWindow() {
  const s = loadState();
  const titlebar = process.platform === 'win32' && appearance.titlebarWanted();
  appearance.setTitlebarActive(titlebar);
  win = new BrowserWindow({
    width: s.width || 1280,
    height: s.height || 860,
    x: s.x, y: s.y,
    minWidth: 380, minHeight: 500,
    title: 'Aria',
    icon: WIN_ICON,
    autoHideMenuBar: false,
    backgroundColor: '#111111',
    // Appearance → "Picture behind the title bar": Muse draws under a see-through title bar.
    ...(titlebar ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#e8ecef', height: 32 } } : {}),
    show: false, // revealMain() shows it once the page is ready
    webPreferences: {
      partition: 'persist:aria',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  revealed = false;
  pendingMaximize = !!s.maximized;
  win.webContents.setUserAgent(UA);
  win.loadURL(HOME_URL).catch(() => {}); // failures are handled by did-fail-load
  win.webContents.once('did-finish-load', revealMain);
  revealTimer = setTimeout(revealMain, 12000); // never leave the user staring at the splash
  watchForBrokenPage(); // auto-recovery from v1.3.3/1.3.4 was defined but never wired up
  win.webContents.on('did-finish-load', () => win.webContents.setZoomLevel(settings.zoomLevel || 0));
  win.webContents.on('did-finish-load', () => { if (!teachTried) { teachTried = true; setTimeout(maybeTeachAria, 8000); } });

  // External links open in the default browser; sign-in stays inside. Pop-ups that Muse opens
  // with window.open (e.g. "Connect" for Spotify and other apps) are sign-in windows: they open
  // inside Aria so Muse can see them finish.
  guardMuse(win.webContents);

  // Right-click menu (Electron has none by default).
  win.webContents.on('context-menu', (_e, params) => {
    const items = [];
    if (params.misspelledWord) {
      for (const sug of params.dictionarySuggestions.slice(0, 5)) {
        items.push({ label: sug, click: () => win.webContents.replaceMisspelling(sug) });
      }
      if (items.length) items.push({ type: 'separator' });
    }
    if (params.isEditable) {
      items.push(
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
      );
    } else if (params.selectionText) {
      items.push(
        { role: 'copy' },
        { label: 'Ask Aria about this', click: () => { clipboard.writeText(params.selectionText); showWin(); } },
        { label: 'Search the web', click: () => shell.openExternal('https://www.google.com/search?q=' + encodeURIComponent(params.selectionText)) },
      );
    }
    if (params.linkURL) {
      items.push({ label: 'Open link in browser', click: () => shell.openExternal(params.linkURL) },
                 { label: 'Copy link', click: () => clipboard.writeText(params.linkURL) });
    }
    items.push({ type: 'separator' },
      { label: 'Screenshot to chat (Ctrl+Shift+S)', click: screenshotToChat },
      { label: mini ? 'Exit mini mode (Ctrl+Shift+M)' : 'Mini mode (Ctrl+Shift+M)', click: toggleMini },
      { label: 'Reload', click: () => win.webContents.reload() },
      { label: 'Aria Settings… (Ctrl+,)', click: () => openSettings() });
    Menu.buildFromTemplate(items).popup();
  });

  // Zoom + find shortcuts.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const mod = input.control || input.meta;
    if (mod && (input.key === '=' || input.key === '+')) { win.webContents.setZoomLevel(win.webContents.getZoomLevel() + 0.5); e.preventDefault(); }
    else if (mod && input.key === '-') { win.webContents.setZoomLevel(win.webContents.getZoomLevel() - 0.5); e.preventDefault(); }
    else if (mod && input.key === '0') { win.webContents.setZoomLevel(settings.zoomLevel || 0); e.preventDefault(); }
    else if (mod && input.key === ',') { openSettings(); e.preventDefault(); }
    else if (mod && input.key.toLowerCase() === 'f') {
      win.webContents.executeJavaScript(`window.find(prompt('Find in page:') || '')`).catch(() => {});
      e.preventDefault();
    }
  });

  // Flash the taskbar when the page title gains an unread count while hidden.
  win.webContents.on('page-title-updated', (_e, title) => {
    const m = title.match(/\((\d+)\)/);
    if (m && (!win.isVisible() || !win.isFocused())) {
      win.flashFrame(true);
      win.setOverlayIcon(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }), `${m[1]} unread`);
    } else {
      win.flashFrame(false);
      win.setOverlayIcon(null, '');
    }
  });
  win.on('focus', () => { win.flashFrame(false); win.setOverlayIcon(null, ''); });
  win.on('hide', scheduleSleep);
  win.webContents.once('did-finish-load', () => { if (!win.isVisible()) scheduleSleep(); }); // started hidden
  win.on('show', wake);

  win.webContents.on('render-process-gone', () => { if (!quitting) win.webContents.reload(); });
  win.on('close', (e) => {
    saveState();
    if (!quitting && settings.closeToTray) { e.preventDefault(); win.hide(); } else if (!quitting) { quitting = true; app.quit(); }
  });
  win.on('resize', saveState);
  win.on('move', saveState);
}

async function quitApp() {
  if (settings.confirmQuit) {
    const { response } = await dialog.showMessageBox({ type: 'question', buttons: ['Quit', 'Cancel'], defaultId: 0, cancelId: 1,
      title: 'Aria', message: 'Quit Aria?', detail: 'Global shortcuts and notifications stop until you open it again.', icon: ICON });
    if (response !== 0) return;
  }
  quitting = true; app.quit();
}

// Tray icon with a small dot for the GUI Bridge: mint when Aria is connected, amber while waiting or paused.
const trayIcons = {};
function trayIcon(tone) {
  if (!tone) return process.platform === 'win32' ? WIN_ICON : nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 });
  if (trayIcons[tone]) return trayIcons[tone];
  const img = nativeImage.createEmpty();
  const base = nativeImage.createFromPath(ICON);
  for (const size of [16, 32]) {
    const bmp = base.resize({ width: size, height: size, quality: 'best' }).toBitmap();
    const color = tone === 'good' ? [0xb8, 0xf5, 0xd0] : [0xff, 0xd4, 0x79];
    const r = size * 0.24, cx = size - r - 0.5, cy = size - r - 0.5;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const i = (y * size + x) * 4;
      if (d <= r) { bmp[i] = color[2]; bmp[i + 1] = color[1]; bmp[i + 2] = color[0]; bmp[i + 3] = 255; }
      else if (d <= r + size / 16 + 0.5) { bmp[i] = 0x11; bmp[i + 1] = 0x0e; bmp[i + 2] = 0x0b; bmp[i + 3] = 255; }
    }
    img.addRepresentation({ scaleFactor: size / 16, width: size, height: size, buffer: nativeImage.createFromBitmap(bmp, { width: size, height: size }).toPNG() });
  }
  return (trayIcons[tone] = img);
}
let trayTone = null;
function createTray() {
  tray = new Tray(trayIcon(null));
  setTrayTip('Aria — Ctrl+Shift+A');
  setInterval(() => setTrayTip(), 30000).unref?.();
  buildTrayMenu();
  tray.on('click', toggleWindow);
}
const BRIDGE_LABEL = { paused: 'Paused', off: 'Off', connected: 'On · Aria connected', waiting: 'On · waiting for Aria', 'no-tailscale': 'Needs Tailscale', 'tailscale-off': 'Waiting for Tailscale', error: 'Could not start' };
function bridgeTrayItems() {
  const st = bridge.status();
  return [
    { label: 'GUI Bridge: ' + (BRIDGE_LABEL[st.paused ? 'paused' : st.state] || st.state), enabled: false },
    { label: 'Let Aria use this PC', type: 'checkbox', checked: st.enabled, click: (i) => { bridge.setEnabled(i.checked); if (i.checked && !st.hasToken) openSettings('bridge'); } },
    ...(st.running ? [{ label: st.paused ? 'Resume GUI Bridge' : 'Pause GUI Bridge', click: () => bridge.setPaused(!st.paused) }] : []),
    ...(st.running || st.enabled ? [{ label: 'Stop GUI Bridge now (Ctrl+Alt+Shift+B)', click: () => bridge.kill() }] : []),
  ];
}
function buildTrayMenu() {
  const menu = Menu.buildFromTemplate([
    { label: 'Open Aria (Ctrl+Shift+A)', click: showWin },
    { label: 'Aria Settings… (Ctrl+,)', click: () => openSettings() },
    { label: 'Quick chat (Alt+Space)', click: toggleQuickChat },
    { label: 'Floating button', type: 'checkbox', checked: settings.floatingButton, click: (i) => applySetting('floatingButton', i.checked) },
    { label: 'Keep screen awake', type: 'checkbox', checked: settings.keepAwake, click: (i) => applySetting('keepAwake', i.checked) },
    { label: 'Check for updates…', click: () => checkForUpdates(true) },
    { label: 'Screenshot to chat (Ctrl+Shift+S)', click: screenshotToChat },
    { label: 'Mini mode (Ctrl+Shift+M)', click: toggleMini },
    { label: 'Inspector (Ctrl+Shift+T)', click: () => { showWin(); toPage('aria:toggle-inspector'); } },
    { label: 'Command palette (Ctrl+Shift+K)', click: () => { showWin(); toPage('aria:palette'); } },
    { label: 'Show background', type: 'checkbox', checked: !appearance.isHidden(), click: (i) => appearance.setHidden(!i.checked) },
    { label: 'Always on top (Ctrl+Shift+P)', click: () => win.setAlwaysOnTop(!win.isAlwaysOnTop(), 'floating') },
    { label: 'Reload', click: () => win.webContents.reload() },
    { label: 'Open muse.ai in browser', click: () => shell.openExternal(HOME_URL) },
    { type: 'separator' },
    ...bridgeTrayItems(),
    { type: 'separator' },
    {
      label: 'Start with Windows', type: 'checkbox',
      checked: settings.startWithWindows,
      click: (item) => applySetting('startWithWindows', item.checked),
    },
    { type: 'separator' },
    { label: 'Quit Aria', click: quitApp },
  ]);
  tray.setContextMenu(menu);
  const bst = bridge.status();
  setTrayTip(!bst.running ? 'Aria — Ctrl+Shift+A' : bst.paused ? 'Aria — GUI Bridge is paused' : bst.state === 'connected' ? 'Aria — GUI Bridge is on, Aria connected' : 'Aria — GUI Bridge is on, waiting for Aria');
  const tone = !bst.running ? null : bst.state === 'connected' && !bst.paused ? 'good' : 'warn';
  if (tone !== trayTone) { trayTone = tone; tray.setImage(trayIcon(tone)); }
}

// Global shortcuts (can be switched off in Aria Settings when they clash with other apps).
function registerShortcuts() {
  globalShortcut.unregisterAll();
  bridge.registerKill(); // the GUI Bridge kill switch works even with global shortcuts off
  if (!settings.globalHotkeys) return;
  globalShortcut.register('Control+Shift+A', toggleWindow);
  globalShortcut.register('Control+Shift+S', screenshotToChat);
  globalShortcut.register('Control+Shift+M', toggleMini);
  globalShortcut.register('Control+Shift+T', () => { showWin(); toPage('aria:toggle-inspector'); });
  globalShortcut.register('Control+Shift+K', () => { showWin(); toPage('aria:palette'); });
  if (!globalShortcut.register('Alt+Space', toggleQuickChat)) {
    globalShortcut.register('Control+Alt+Space', toggleQuickChat);
  }
  globalShortcut.register('Control+Shift+P', () => { if (win) win.setAlwaysOnTop(!win.isAlwaysOnTop(), 'floating'); });
  globalShortcut.register('Control+Shift+Q', async () => {
    let files = await readAttachments(clipboardFilePaths());
    if (!files.length) {
      const img = clipboard.readImage();
      if (!img.isEmpty()) files = [{ name: 'pasted-image.png', type: 'image/png', bytes: img.toPNG() }];
    }
    const text = files.length ? '' : clipboard.readText();
    showWin();
    setTimeout(() => {
      if (files.length) toPage('aria:attach', files);
      else if (text) toPage('aria:insert-text', text);
    }, 250);
  });
}

if (FLOW) {
  const realUserData = app.getPath('userData');
  app.setPath('userData', path.join(app.getPath('temp'), `aria-${FLOW}-${process.pid}`));
  installer.runFlow(FLOW, {
    realUserData,
    writeUserSetting: (k, v) => {
      const f = path.join(realUserData, 'wrapper-settings.json');
      let cur = {}; try { cur = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
      cur[k] = v; fs.mkdirSync(realUserData, { recursive: true }); fs.writeFileSync(f, JSON.stringify(cur, null, 2));
    },
  });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWin);
  loadSettings();
  if (!settings.hardwareAcceleration) app.disableHardwareAcceleration();
  // No File/Edit/View bar in any Aria window, not even when Alt is pressed. Its
  // keyboard shortcuts (copy, paste, undo) keep working.
  app.on('browser-window-created', (_e, w) => w.setMenuBarVisibility(false));
  app.whenReady().then(() => {
    try { migrateStartup(); } catch {}
    const ses = session.fromPartition('persist:aria');
    ses.setUserAgent(UA);
    // Appearance runs in the Muse page next to preload.js.
    ses.setPreloads([path.join(__dirname, 'appearance-page.js')]);
    appearance.init({ getWin: () => win, getQuickWin: () => quickWin, getSettingsWin: () => settingsWin, onChange: () => { if (tray) buildTrayMenu(); } });
    // Allow web notifications + mic (voice notes) from muse.ai only.
    ses.setPermissionRequestHandler((_wc, permission, cb, details) => {
      // clipboard-sanitized-write = navigator.clipboard.writeText, used by Muse's "Copy code" buttons.
      const ok = ['notifications', 'media', 'clipboard-sanitized-write'].includes(permission) && isInternal(details.requestingUrl || '');
      cb(ok);
    });
    // Inspector activity feed: log muse.ai/meta.ai requests (path only,
    // query strings stripped) and stream them to the overlay.
    const pending = new Map();
    const filter = { urls: ['https://muse.ai/*', 'https://*.muse.ai/*', 'https://*.meta.ai/*'] };
    ses.webRequest.onBeforeRequest(filter, (d, cb) => { pending.set(d.id, Date.now()); cb({}); });
    const done = (d) => {
      if (!win || win.isDestroyed()) return;
      try {
        const u = new URL(d.url);
        win.webContents.send('aria:net', {
          t: Date.now(), method: d.method, host: u.hostname, path: u.pathname,
          status: d.statusCode || 0, type: d.resourceType,
          ms: pending.has(d.id) ? Date.now() - pending.get(d.id) : null,
        });
      } catch {}
      pending.delete(d.id);
    };
    ses.webRequest.onCompleted(filter, done);
    ses.webRequest.onErrorOccurred(filter, (d) => done({ ...d, statusCode: 0 }));
    // Download finished -> notification + reveal.
    ses.on('will-download', (_e, item) => {
      activeDownloads++;
      item.once('done', (_e2, state2) => {
        activeDownloads = Math.max(0, activeDownloads - 1);
        if (state2 === 'completed' && settings.notifyDownloads) {
          new Notification({ title: 'Aria', body: `Downloaded ${item.getFilename()}`, icon: ICON }).show();
        }
      });
    });
    ipcMain.on('aria:screenshot', screenshotToChat);
    ipcMain.handle('aria:check-updates', () => fetchLatestRelease());
    ipcMain.handle('aria:memory', (e) => (settingsWin && !settingsWin.isDestroyed() && e.sender === settingsWin.webContents ? memoryNow() : null));
    ipcMain.on('aria:open-updater', (e) => { if ([win, settingsWin].some((w) => w && !w.isDestroyed() && e.sender === w.webContents)) checkForUpdates(true); });
    ipcMain.handle('aria:get-settings', () => ({ ...publicSettings(), version: app.getVersion(), installKind: installer.installKind() }));
    // Only our own windows may change settings.
    const ours = (e) => [win, quickWin, settingsWin].some((w) => w && !w.isDestroyed() && e.sender === w.webContents);
    ipcMain.handle('aria:set-setting', (e, key, value) => { if (ours(e) && !MAIN_ONLY.has(key) && validSetting(key, value)) applySetting(key, value); return { ...publicSettings(), version: app.getVersion() }; });
    // The welcome tour's "Teach Aria about this app" box. Only the main window may give consent.
    ipcMain.on('aria:teach-consent', (e, yes) => {
      if (!win || win.isDestroyed() || e.sender !== win.webContents) return;
      applySetting('teachAria', yes === true);
      if (yes === true) setTimeout(maybeTeachAria, 1500);
    });
    ipcMain.on('aria:open-settings', (e, section) => ours(e) && openSettings(typeof section === 'string' ? section : undefined));
    // Actions from the settings window only.
    ipcMain.handle('aria:settings-action', async (e, action) => {
      if (!settingsWin || e.sender !== settingsWin.webContents) return null;
      switch (action) {
        case 'minimize': settingsWin.minimize(); break;
        case 'close': settingsWin.close(); break;
        case 'open-data-folder': shell.openPath(app.getPath('userData')); break;
        case 'show-aria': showWin(); break;
        case 'clear-cache': await hardReload(); break;
        case 'float-reset': try { fs.unlinkSync(floatStateFile()); } catch {} if (floatWin && !floatWin.isDestroyed()) { toggleFloatButton(); toggleFloatButton(); } break;
        case 'relaunch': quitting = true; app.relaunch(); app.exit(0); break;
        case 'inspector': if (win && !win.isDestroyed()) { showWin(); toPage('aria:toggle-inspector'); } break;
        case 'welcome': if (win && !win.isDestroyed()) { showWin(); toPage('aria:welcome'); } break;
        case 'open-updater': checkForUpdates(true); break;
        case 'uninstall': installer.launchUninstall(updaterContext()); break;
        case 'reset':
          for (const [k, v] of Object.entries(DEFAULTS)) applySetting(k, v);
          break;
      }
      return { ...publicSettings(), version: app.getVersion() };
    });
    ipcMain.on('aria:open-url', (_e, url) => { if (typeof url === 'string' && /^https:\/\/github\.com\//.test(url)) shell.openExternal(url); });
    ipcMain.on('aria:float-click', (e) => { if (floatSender(e)) showWin(); });
    ipcMain.on('aria:float-menu', (e) => { if (floatSender(e)) floatMenu(); });
    ipcMain.on('aria:float-drag-start', (e, x, y) => {
      if (!floatSender(e) || typeof x !== 'number' || typeof y !== 'number') return;
      const [wx, wy] = floatWin.getPosition();
      floatDrag = { sx: x, sy: y, wx, wy };
    });
    ipcMain.on('aria:float-drag', (e, x, y) => {
      if (!floatSender(e) || !floatDrag || typeof x !== 'number' || typeof y !== 'number') return;
      floatWin.setPosition(Math.round(floatDrag.wx + x - floatDrag.sx), Math.round(floatDrag.wy + y - floatDrag.sy));
    });
    ipcMain.on('aria:float-drag-end', (e) => {
      if (!floatSender(e) || !floatDrag) return;
      floatDrag = null;
      const [x, y] = floatWin.getPosition();
      try { fs.writeFileSync(floatStateFile(), JSON.stringify({ x, y })); } catch {}
    });
    ipcMain.on('aria:float-drop', async (e, paths) => {
      if (!floatSender(e) || !Array.isArray(paths)) return;
      const files = await readAttachments(paths.filter((p) => typeof p === 'string'));
      showWin();
      setTimeout(() => {
        if (files.length) toPage('aria:attach', files);
        else toPage('aria:insert-text', paths.filter((p) => typeof p === 'string').join('\n'));
      }, 300);
    });
    // Ctrl+V with files copied in Explorer: the page only gets their names, so it
    // asks here for the files themselves. Only what is on the clipboard right now.
    ipcMain.handle('aria:clipboard-files', async (e) => {
      if (![win, quickWin].some((w) => w && !w.isDestroyed() && e.sender === w.webContents)) return [];
      return readAttachments(clipboardFilePaths());
    });
    ipcMain.on('aria:net-status', (_e, online) => {
  if (online && win && !win.isDestroyed()) {
    // Internet came back: if page is broken/stale, fresh reload fixes it
    win.webContents.executeJavaScript(
      `document.body ? document.body.innerText.slice(0,300) : ''`
    ).then((t) => {
      if (t.includes('__HATCH') || t.length < 20) hardReload();
    }).catch(() => hardReload());
  }
});
ipcMain.on('aria:turn-done', (_e, secs) => {
      if (settings.notifyTurnDone && win && (!win.isVisible() || !win.isFocused())) {
        new Notification({ title: 'Aria', body: `Reply ready (took ${secs}s) — Ctrl+Shift+A to open.`, icon: ICON }).show();
        win.flashFrame(true);
      }
    });
    ipcMain.on('aria:export-log', async (_e, json) => {
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export inspector log', defaultPath: `aria-inspector-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (!canceled && filePath) fs.writeFileSync(filePath, json);
    });
    ipcMain.on('aria:mini', toggleMini);
    ipcMain.on('aria:export', async (_e, md) => {
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Export chat', defaultPath: `aria-chat-${new Date().toISOString().slice(0, 10)}.md`,
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
      if (!canceled && filePath) fs.writeFileSync(filePath, md);
    });
    ses.setSpellCheckerEnabled(!!settings.spellcheck);
    registerIdentity();
    bridge.init({
      getSettings: () => settings.bridge,
      saveSettings: (b) => { settings.bridge = b; saveSettings(); },
      getSettingsWin: () => settingsWin,
      openSettings,
      onChange: () => { if (tray) buildTrayMenu(); },
      // Setup message for Aria: into the Muse message box for the user to review and send.
      insertIntoChat: (text) => { showWin(); setTimeout(() => { if (win && !win.isDestroyed()) toPage('aria:insert-text', text); }, 250); },
    });
    // The installer or updater just put Tailscale on this PC: guide the user to sign in, once.
    if (settings.tailscaleGuidePending) { applySetting('tailscaleGuidePending', false); setTimeout(() => bridge.onboardAfterInstall(), 4000); }
    if (!settings.startHidden) showSplash();
    createWindow();
    createTray();
    if (settings.floatingButton) toggleFloatButton();
    if (settings.keepAwake) awakeId = powerSaveBlocker.start('prevent-display-sleep');
    if (settings.alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
    registerShortcuts();
    // Look for updates shortly after start, then every 4 hours while Aria runs (it
    // usually lives in the tray for days), and again after the PC wakes from sleep.
    const autoCheck = () => { if (settings.autoUpdateCheck) checkForUpdates(false).catch(() => {}); };
    setTimeout(autoCheck, 15000);
    setInterval(autoCheck, UPDATE_EVERY);
    powerMonitor.on('resume', () => setTimeout(() => { if (Date.now() - lastCheck > 3600e3) autoCheck(); }, 30000));
    app.on('activate', () => { if (!win) createWindow(); else showWin(); });
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { /* stay alive in tray */ });
}
