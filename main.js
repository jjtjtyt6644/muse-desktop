// Aria Desktop — unofficial Windows wrapper for muse.ai, built for Junyu.
// The web app is the real Aria; this shell adds what a browser tab can't:
// tray + global hotkeys, screenshot-to-clipboard, mini always-on-top mode,
// taskbar flash on replies, right-click menu, zoom/find, spellcheck.
const { app, BrowserWindow, Tray, Menu, globalShortcut, shell, nativeImage,
        session, desktopCapturer, clipboard, screen, Notification, ipcMain, dialog, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');

const HOME_URL = 'https://muse.ai';
const ICON = path.join(__dirname, 'assets', 'icon.png');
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
  startHidden: false, notifyDownloads: true, zoomLevel: 0, accent: '#b8f5d0', reduceMotion: false, showDock: true };
let settings = { ...DEFAULTS };
function loadSettings() {
  try {
    const saved = JSON.parse(fs.readFileSync(settingsFile(), 'utf8'));
    for (const [k, v] of Object.entries(saved)) if (validSetting(k, v)) settings[k] = v; // ignore tampered values
  } catch {}
  return settings;
}
function saveSettings() { try { fs.writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)); } catch {} }
function applySetting(key, value) {
  settings[key] = value; saveSettings();
  if (key === 'startWithWindows') app.setLoginItemSettings({ openAtLogin: value });
  if (key === 'floatingButton') { const on = !!(floatWin && !floatWin.isDestroyed()); if (value !== on) toggleFloatButton(); }
  if (key === 'keepAwake') {
    if (value && awakeId == null) awakeId = powerSaveBlocker.start('prevent-display-sleep');
    if (!value && awakeId != null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
  }
  const live = win && !win.isDestroyed();
  if (key === 'alwaysOnTop' && live) win.setAlwaysOnTop(value, 'floating');
  if (key === 'zoomLevel' && live) win.webContents.setZoomLevel(value);
  broadcastSettings();
  return settings;
}
// Keep every surface in step: the page overlay, the settings window, the tray, the float button.
function broadcastSettings() {
  const payload = { ...settings, version: app.getVersion() };
  for (const w of [win, quickWin, settingsWin, floatWin]) {
    if (w && !w.isDestroyed()) w.webContents.send('aria:settings-changed', payload);
  }
  if (tray) buildTrayMenu();
}
const SETTING_TYPES = { zoomLevel: 'number', accent: 'string' };
function validSetting(key, value) {
  if (!(key in DEFAULTS)) return false;
  const type = SETTING_TYPES[key] || 'boolean';
  if (typeof value !== type) return false;
  if (key === 'zoomLevel') return value >= -3 && value <= 3;
  if (key === 'accent') return /^#[0-9a-f]{6}$/i.test(value);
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
    width: 820, height: 600, minWidth: 640, minHeight: 460,
    title: 'Aria Settings', icon: ICON, frame: false, show: false,
    backgroundColor: '#0f1115', autoHideMenuBar: true,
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

function showWin() { if (win) { win.show(); win.focus(); win.flashFrame(false); } }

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
    win.setBounds({ x: workArea.x + workArea.width - 440, y: workArea.y, width: 440, height: workArea.height });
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
      title: 'Aria Quick Chat', icon: ICON, autoHideMenuBar: true,
      alwaysOnTop: true, skipTaskbar: true, backgroundColor: '#111111',
      webPreferences: { partition: 'persist:aria', contextIsolation: true,
        nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') },
    });
    quickWin.webContents.setUserAgent(UA);
    quickWin.loadURL(HOME_URL);
    quickWin.on('close', (e) => { if (!quitting) { e.preventDefault(); quickWin.hide(); } });
    quickWin.webContents.on('before-input-event', (_e, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape') quickWin.hide();
    });
    return;
  }
  if (quickWin.isVisible() && quickWin.isFocused()) quickWin.hide();
  else { quickWin.show(); quickWin.focus(); }
}

// Floating button: stays on screen, click reopens Aria, drop files on it.
function toggleFloatButton() {
  if (floatWin && !floatWin.isDestroyed()) { floatWin.close(); floatWin = null; return; }
  const { workArea } = screen.getPrimaryDisplay();
  floatWin = new BrowserWindow({
    width: 60, height: 60,
    x: workArea.x + workArea.width - 76, y: workArea.y + workArea.height - 76,
    frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    resizable: false, hasShadow: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true,
      preload: path.join(__dirname, 'preload-float.js') },
  });
  // Inline the icon: a data: page can't load file:// images.
  const iconUrl = 'data:image/png;base64,' + fs.readFileSync(ICON).toString('base64');
  const accent = settings.accent || '#b8f5d0';
  floatWin.loadURL('data:text/html,' + encodeURIComponent(`<!doctype html><html><head><style>
    html,body{margin:0;height:100%;background:transparent;overflow:hidden}
    body{-webkit-app-region:drag;cursor:pointer;display:grid;place-items:center}
    .f{position:relative;width:52px;height:52px;animation:pop .5s cubic-bezier(.34,1.56,.64,1) both}
    .f img{width:52px;height:52px;display:block;filter:drop-shadow(0 5px 10px rgba(0,0,0,.45));transition:transform .25s cubic-bezier(.22,1,.36,1)}
    .ring{position:absolute;inset:-3px;border-radius:18px;border:2px solid var(--a);opacity:0;pointer-events:none}
    .idle .ring{animation:glow 3.6s ease-in-out infinite}
    .over .ring{opacity:1;animation:none;transform:scale(1.04);transition:opacity .15s ease,transform .2s ease}
    .over img{transform:scale(1.06)}
    .press img{transform:scale(.92);transition-duration:.08s}
    .dropped .ring{animation:ping .6s cubic-bezier(.22,1,.36,1)}
    @keyframes pop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:none}}
    @keyframes glow{0%,100%{opacity:0;transform:scale(.96)}50%{opacity:.45;transform:scale(1.02)}}
    @keyframes ping{from{opacity:1;transform:scale(1)}to{opacity:0;transform:scale(1.25)}}
    .rm *{animation:none!important;transition:none!important}
    @media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
  </style></head><body title="Aria — click to open, drop files to share" style="--a:${accent}">
  <div class="f idle${settings.reduceMotion ? ' rm' : ''}" id="f"><img src="${iconUrl}" draggable="false"><div class="ring"></div></div>
  </body></html>`));
  floatWin.setAlwaysOnTop(true, 'screen-saver');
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
          resolve({ latest, current, url: rel.html_url,
            newer: !!latest && latest.localeCompare(current, undefined, { numeric: true }) > 0 });
        } catch { resolve({ error: 'bad response', current: app.getVersion() }); }
      });
    });
    req.on('error', () => resolve({ error: 'offline', current: app.getVersion() }));
    req.setTimeout(8000, () => { req.destroy(); resolve({ error: 'timeout', current: app.getVersion() }); });
  });
}

async function checkForUpdates(manual) {
  const r = await fetchLatestRelease();
  if (r.newer) {
    const n = new Notification({ title: 'Aria update available',
      body: `v${r.latest} is out (you have v${r.current}). Click to download.`, icon: ICON });
    n.on('click', () => shell.openExternal(r.url));
    n.show();
  } else if (manual) {
    new Notification({ title: 'Aria',
      body: r.error ? 'Update check failed.' : `You're on the latest version (v${r.current}).`, icon: ICON }).show();
  }
  return r;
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
    skipTaskbar: true, show: false, center: true, icon: ICON, title: 'Aria',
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
  win = new BrowserWindow({
    width: s.width || 1280,
    height: s.height || 860,
    x: s.x, y: s.y,
    minWidth: 380, minHeight: 500,
    title: 'Aria',
    icon: ICON,
    autoHideMenuBar: true,
    backgroundColor: '#111111',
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

  // External links open in the default browser; sign-in stays inside.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isInternal(url)) return { action: 'allow' };
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!isInternal(url)) { e.preventDefault(); shell.openExternal(url); }
  });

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

  win.webContents.on('render-process-gone', () => { if (!quitting) win.webContents.reload(); });
  win.on('close', (e) => {
    saveState();
    if (!quitting && settings.closeToTray) { e.preventDefault(); win.hide(); } else if (!quitting) { quitting = true; app.quit(); }
  });
  win.on('resize', saveState);
  win.on('move', saveState);
}

function createTray() {
  const img = nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Aria — Ctrl+Shift+A');
  buildTrayMenu();
  tray.on('click', toggleWindow);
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
    { label: 'Inspector (Ctrl+Shift+T)', click: () => { showWin(); win.webContents.send('aria:toggle-inspector'); } },
    { label: 'Command palette (Ctrl+Shift+K)', click: () => { showWin(); win.webContents.send('aria:palette'); } },
    { label: 'Always on top (Ctrl+Shift+P)', click: () => win.setAlwaysOnTop(!win.isAlwaysOnTop(), 'floating') },
    { label: 'Reload', click: () => win.webContents.reload() },
    { label: 'Open muse.ai in browser', click: () => shell.openExternal(HOME_URL) },
    { type: 'separator' },
    {
      label: 'Start with Windows', type: 'checkbox',
      checked: settings.startWithWindows,
      click: (item) => applySetting('startWithWindows', item.checked),
    },
    { type: 'separator' },
    { label: 'Quit Aria', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWin);
  app.whenReady().then(() => {
    const ses = session.fromPartition('persist:aria');
    ses.setUserAgent(UA);
    // Allow web notifications + mic (voice notes) from muse.ai only.
    ses.setPermissionRequestHandler((_wc, permission, cb, details) => {
      const ok = ['notifications', 'media'].includes(permission) && isInternal(details.requestingUrl || '');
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
      item.once('done', (_e2, state2) => {
        if (state2 === 'completed' && settings.notifyDownloads) {
          new Notification({ title: 'Aria', body: `Downloaded ${item.getFilename()}`, icon: ICON }).show();
        }
      });
    });
    ipcMain.on('aria:screenshot', screenshotToChat);
    ipcMain.handle('aria:check-updates', () => checkForUpdates(false));
    ipcMain.handle('aria:get-settings', () => ({ ...settings, version: app.getVersion() }));
    // Only our own windows may change settings.
    const ours = (e) => [win, quickWin, settingsWin].some((w) => w && !w.isDestroyed() && e.sender === w.webContents);
    ipcMain.handle('aria:set-setting', (e, key, value) => (ours(e) && validSetting(key, value)) ? applySetting(key, value) : settings);
    ipcMain.on('aria:open-settings', (e, section) => ours(e) && openSettings(typeof section === 'string' ? section : undefined));
    // Actions from the settings window only.
    ipcMain.handle('aria:settings-action', async (e, action) => {
      if (!settingsWin || e.sender !== settingsWin.webContents) return null;
      switch (action) {
        case 'minimize': settingsWin.minimize(); break;
        case 'close': settingsWin.close(); break;
        case 'open-data-folder': shell.openPath(app.getPath('userData')); break;
        case 'show-aria': showWin(); break;
        case 'inspector': if (win && !win.isDestroyed()) { showWin(); win.webContents.send('aria:toggle-inspector'); } break;
        case 'welcome': if (win && !win.isDestroyed()) { showWin(); win.webContents.send('aria:welcome'); } break;
        case 'reset':
          for (const [k, v] of Object.entries(DEFAULTS)) applySetting(k, v);
          break;
      }
      return { ...settings, version: app.getVersion() };
    });
    ipcMain.on('aria:open-url', (_e, url) => { if (typeof url === 'string' && /^https:\/\/github\.com\//.test(url)) shell.openExternal(url); });
    ipcMain.on('aria:float-click', showWin);
    ipcMain.on('aria:float-drop', (_e, paths) => {
      showWin();
      setTimeout(() => win.webContents.send('aria:insert-text', paths.join('\n')), 300);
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
    loadSettings();
    if (!settings.startHidden) showSplash();
    createWindow();
    createTray();
    if (settings.floatingButton) toggleFloatButton();
    if (settings.keepAwake) awakeId = powerSaveBlocker.start('prevent-display-sleep');
    if (settings.alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
    globalShortcut.register('Control+Shift+A', toggleWindow);
    globalShortcut.register('Control+Shift+S', screenshotToChat);
    globalShortcut.register('Control+Shift+M', toggleMini);
    globalShortcut.register('Control+Shift+T', () => { showWin(); win.webContents.send('aria:toggle-inspector'); });
    globalShortcut.register('Control+Shift+K', () => { showWin(); win.webContents.send('aria:palette'); });
    if (!globalShortcut.register('Alt+Space', toggleQuickChat)) {
      globalShortcut.register('Control+Alt+Space', toggleQuickChat);
    }
    if (settings.autoUpdateCheck) setTimeout(() => checkForUpdates(false), 15000);
    globalShortcut.register('Control+Shift+P', () => { if (win) win.setAlwaysOnTop(!win.isAlwaysOnTop(), 'floating'); });
    globalShortcut.register('Control+Shift+Q', () => {
      const text = clipboard.readText();
      showWin();
      if (text) setTimeout(() => win.webContents.send('aria:insert-text', text), 250);
    });
    app.on('activate', () => { if (!win) createWindow(); else showWin(); });
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { /* stay alive in tray */ });
}
