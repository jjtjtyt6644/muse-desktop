'use strict';
// GUI Bridge: lets Aria (the Muse agent on her cloud VM) see this screen and click/type,
// over Tailscale only, with a bearer token and the user's approval.
// Off by default. Everything it does is written to userData/bridge-log.jsonl.
const { app, BrowserWindow, screen, desktopCapturer, nativeImage, ipcMain, clipboard, shell, Notification, globalShortcut } = require('electron');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const core = require('./bridge-core');

let W = null; // Win32 layer, loaded on first use so a koffi problem can't stop Aria from starting
function win32() { if (!W) W = require('./bridge-win32'); return W; }

const KILL_KEY = 'Control+Alt+Shift+B';
const APPROVAL_MS = 30000;
const OVERLAY_IDLE_MS = 6000;
const ICON = path.join(__dirname, 'assets', 'icon.png');

let ctx = null;
let server = null, sockets = new Set();
let running = false, boundIp = null, lastError = '';
let gen = 0; // bumps on every stop; queued work from an older run is dropped
let sessionOk = false;
let queue = Promise.resolve();
let revealToken = null; // plain token, kept in memory only for the run that created it
let lastClient = null;
let retryTimer = null;
let tailscale = { installed: false, cli: null, state: '' };
const limiter = new core.RateLimiter({ action: 10, shot: 2 });
let spaceWidth = core.DEFAULT_MAX_WIDTH; // width of the screenshot space clients last asked for
const pending = new Map(); // approval id -> { resolve, timer }
let approveWin = null, setupWin = null, overlayWin = null;
let overlayTimer = null, overlayHit = null;

const cfg = () => ctx.getSettings();
function save(patch) { ctx.saveSettings(core.cleanSettings({ ...cfg(), ...patch })); }
const userFile = (n) => path.join(app.getPath('userData'), n);
const logFile = () => userFile('bridge-log.jsonl');
const tokenFile = () => userFile('bridge-token.json');

// ------------------------------------------------------------------ token
function tokenHash() {
  try { const t = JSON.parse(fs.readFileSync(tokenFile(), 'utf8')); return /^[0-9a-f]{64}$/.test(t.hash) ? t.hash : null; } catch { return null; }
}
function regenerate() {
  const token = core.newToken();
  fs.writeFileSync(tokenFile(), JSON.stringify({ hash: core.hashToken(token), created: new Date().toISOString() }));
  revealToken = token;
  save({ connectedOnce: false });
  audit('/token', 'New token created', 'ok');
  changed();
  return token;
}

// ------------------------------------------------------------------ audit log
function audit(endpoint, summary, result, from) {
  try {
    const f = logFile();
    try { if (fs.statSync(f).size > 5 * 1048576) fs.renameSync(f, f + '.1'); } catch {}
    fs.appendFileSync(f, JSON.stringify({ time: new Date().toISOString(), endpoint, summary, result, ...(from ? { from } : {}) }) + '\n');
  } catch {}
}

// ------------------------------------------------------------------ Tailscale
function tailscaleExe() {
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, 'Tailscale', 'tailscale.exe');
    if (fs.existsSync(p)) return p;
  }
  return null;
}
function detectTailscale() {
  return new Promise((resolve) => {
    const ip = core.findTailscaleIp(os.networkInterfaces());
    const cli = tailscaleExe();
    const done = (state) => { tailscale = { installed: !!(cli || ip), cli, state, ip }; resolve(tailscale); };
    if (!cli) return done(ip ? 'Running' : '');
    execFile(cli, ['status', '--json', '--peers=false'], { timeout: 4000, windowsHide: true }, (err, out) => {
      try { done(JSON.parse(out).BackendState || ''); } catch { done(ip ? 'Running' : (err ? 'Stopped' : '')); }
    });
  });
}

// ------------------------------------------------------------------ status
function state() {
  if (running) return cfg().connectedOnce ? 'connected' : 'waiting';
  if (!cfg().enabled) return 'off';
  if (!tailscale.installed) return 'no-tailscale';
  if (!tailscale.ip) return 'tailscale-off';
  return 'error';
}
function status() {
  const s = cfg();
  return {
    state: state(), running, enabled: s.enabled, ip: boundIp || tailscale.ip || null, port: s.port,
    address: (boundIp || tailscale.ip) ? `http://${boundIp || tailscale.ip}:${s.port}` : null,
    error: lastError, hasToken: !!tokenHash(), token: revealToken, approval: s.approval, blocked: s.blocked,
    quality: s.quality, hideSetup: s.hideSetup, connectedOnce: s.connectedOnce, lastClient,
    tailscaleInstalled: tailscale.installed, tailscaleState: tailscale.state, killKey: 'Ctrl+Alt+Shift+B', log: logFile(),
  };
}
function changed() {
  const st = status();
  for (const w of [ctx.getSettingsWin(), setupWin]) if (w && !w.isDestroyed()) w.webContents.send('aria:bridge-changed', st);
  ctx.onChange(st);
}

// ------------------------------------------------------------------ start / stop
async function start() {
  if (running) return status();
  clearTimeout(retryTimer);
  lastError = '';
  await detectTailscale();
  const ip = tailscale.ip;
  if (!ip) {
    lastError = tailscale.installed ? 'Tailscale is installed but not connected, so there is no 100.x address to listen on.' : 'Tailscale is not installed. The bridge only listens on your private Tailscale address.';
    // Keep watching: the bridge starts by itself once Tailscale connects.
    if (cfg().enabled) retryTimer = setTimeout(() => { if (cfg().enabled && !running) start(); }, 10000);
    changed();
    return status();
  }
  if (!tokenHash()) regenerate();
  const port = cfg().port;
  const srv = http.createServer(handle);
  srv.requestTimeout = 60000; srv.headersTimeout = 15000; srv.maxHeadersCount = 30;
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  try {
    await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(port, ip, resolve); });
  } catch (e) {
    lastError = e.code === 'EADDRINUSE' ? `Port ${port} is already in use on ${ip}. Pick another port.` : `Could not listen on ${ip}:${port} (${e.code || e.message}).`;
    changed();
    return status();
  }
  srv.on('error', (e) => { lastError = 'The bridge stopped: ' + (e.code || e.message); stop('error'); });
  server = srv; running = true; boundIp = ip; sessionOk = false;
  audit('/bridge', `Bridge on at ${ip}:${port}`, 'on');
  registerKill();
  changed();
  return status();
}

function stop(reason = 'off') {
  clearTimeout(retryTimer);
  gen++;
  sessionOk = false;
  for (const [, p] of pending) { clearTimeout(p.timer); p.resolve('stopped'); }
  pending.clear();
  if (approveWin && !approveWin.isDestroyed()) approveWin.destroy();
  hideOverlay(true);
  const was = running;
  running = false;
  if (server) { try { server.close(); } catch {} server = null; }
  for (const s of sockets) s.destroy();
  sockets.clear();
  boundIp = null;
  try { globalShortcut.unregister(KILL_KEY); } catch {}
  if (was) audit('/bridge', reason === 'kill' ? 'Stopped with the kill switch' : 'Bridge off', 'off');
  changed();
}

// Kill switch: tray item, Stop buttons and Ctrl+Alt+Shift+B. Turns the bridge off and keeps it off.
function kill() {
  const was = running || cfg().enabled;
  save({ enabled: false });
  stop('kill');
  if (was) new Notification({ title: 'Aria', body: 'GUI Bridge stopped. Aria can no longer see or control this PC.', icon: ICON }).show();
}
function registerKill() {
  if (!running) return;
  try { if (!globalShortcut.isRegistered(KILL_KEY)) globalShortcut.register(KILL_KEY, kill); } catch {}
}

async function setEnabled(on) {
  save({ enabled: !!on });
  if (!on) { stop('off'); return status(); }
  await start();
  maybeShowSetup();
  return status();
}

// ------------------------------------------------------------------ HTTP
function reply(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 65536) { reject(Object.assign(new Error('Request too large (64 KB max)'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(Object.assign(new Error('Body must be JSON'), { code: 400 })); }
    });
    req.on('error', reject);
  });
}

async function handle(req, res) {
  const from = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const route = String(req.url || '').split('?')[0];
  const myGen = gen;
  try {
    if (!core.isTailscaleIp(from)) { audit(route, 'Refused: not from a Tailscale address', 'refused', from); return reply(res, 403, { error: 'forbidden', message: 'Only Tailscale addresses may connect' }); }
    const wait = limiter.take(route === '/screenshot' ? 'shot' : 'action');
    if (wait) { res.setHeader('Retry-After', '1'); return reply(res, 429, { error: 'rate_limited', retryAfterMs: wait, message: 'Max 10 actions and 2 screenshots per second' }); }
    if (!core.checkAuth(req.headers.authorization, tokenHash())) { audit(route, 'Missing or wrong token', 'unauthorized', from); return reply(res, 401, { error: 'unauthorized' }); }
    const method = core.ROUTES[route];
    if (!method) return reply(res, 404, { error: 'not_found', routes: Object.keys(core.ROUTES) });
    if (req.method !== method) return reply(res, 405, { error: 'method_not_allowed', expected: method });
    noteClient(from);
    if (route === '/health') return reply(res, 200, health());
    const args = core.validate(route, await readBody(req));
    const summary = core.describe(route, args);
    // One action at a time, in order, so nothing can slip past an open approval prompt.
    const result = await enqueue(() => run(route, args, summary, from, myGen));
    reply(res, result.code || 200, result.body);
  } catch (e) {
    const code = e.code === 413 || e.code === 400 ? e.code : (e.status || 400);
    if (!res.headersSent) reply(res, code, { error: code === 413 ? 'too_large' : 'bad_request', message: e.message });
  }
}
let queued = 0;
function enqueue(fn) {
  if (queued >= 20) return Promise.resolve(fail(429, 'busy', 'Too many requests are waiting for approval'));
  queued++;
  const run1 = () => { queued--; return fn(); };
  const p = queue.then(run1, run1);
  queue = p.catch(() => {});
  return p;
}

function noteClient(ip) {
  lastClient = { ip, at: new Date().toISOString() };
  if (!cfg().connectedOnce) {
    save({ connectedOnce: true });
    if (setupWin && !setupWin.isDestroyed()) setupWin.webContents.send('aria:bridge-changed', status());
    new Notification({ title: 'Aria', body: 'Aria connected to the GUI Bridge. You will be asked before each action.', icon: ICON }).show();
    changed();
  }
}

function health() {
  const d = screen.getPrimaryDisplay();
  const sp = core.screenSpace(d, spaceWidth);
  return {
    ok: true, app: 'Aria Desktop', version: app.getVersion(), bridge: running ? 'on' : 'off', approval: cfg().approval,
    screen: { width: d.size.width, height: d.size.height, scaleFactor: d.scaleFactor, physicalWidth: sp.physW, physicalHeight: sp.physH },
    screenshot: { width: sp.width, height: sp.height, maxWidth: spaceWidth },
    coordinates: 'Send x/y in screenshot pixels (the full-screen screenshot size above). The bridge converts them to physical pixels.',
  };
}

// ------------------------------------------------------------------ actions
const fail = (code, error, message, extra) => ({ code, body: { error, message, ...extra } });
const own = (w) => !!w && w.pid === process.pid; // Aria's own windows: Settings, prompts, the chat itself

async function run(route, a, summary, from, myGen) {
  if (myGen !== gen || !running) return fail(503, 'bridge_stopped', 'The bridge was turned off');
  // Refuse up front when the target is already blocked, before bothering the user.
  if (route !== '/screenshot' && route !== '/windows') { const b = blockedTarget(route, a); if (b) { audit(route, summary, 'blocked', from); return fail(403, 'blocked_app', b); } }
  const verdict = await approve(route, a, summary, from);
  if (myGen !== gen || !running) { audit(route, summary, 'denied (bridge stopped)', from); return fail(503, 'bridge_stopped', 'The bridge was turned off'); }
  if (verdict !== 'allow') {
    audit(route, summary, verdict === 'timeout' ? 'denied (no answer in 30 s)' : 'denied', from);
    return fail(403, 'denied', verdict === 'timeout' ? 'Not approved within 30 seconds' : 'The user denied this action', { reason: verdict });
  }
  // Check again: windows may have moved while the prompt was open.
  if (route !== '/screenshot' && route !== '/windows') { const b = blockedTarget(route, a); if (b) { audit(route, summary, 'blocked', from); return fail(403, 'blocked_app', b); } }
  showOverlay(summary);
  try {
    const body = await act(route, a);
    audit(route, summary, cfg().approval === 'always' ? 'allowed (no prompt)' : 'approved', from);
    return { code: 200, body: { ok: true, ...body } };
  } catch (e) {
    audit(route, summary, 'error: ' + e.message.slice(0, 120), from);
    return fail(e.status || 500, e.kind || 'failed', e.message);
  }
}

function space() { return core.screenSpace(screen.getPrimaryDisplay(), spaceWidth); }
function blockedTarget(route, a) {
  const list = cfg().blocked;
  const why = (w, where) => own(w) ? `Aria's own windows can't be controlled through the bridge (${where}).` : core.isBlocked(w && w.process, list) ? `${w.process} is on your blocked apps list (${where}).` : '';
  const fg = win32().foreground();
  if (route === '/click' || route === '/scroll' || route === '/type' || route === '/key') {
    const r = why(fg, 'the window in front'); if (r) return r;
  }
  if (route === '/click' || route === '/scroll') {
    const p = core.toPhysical(a.x, a.y, space());
    const r = why(win32().windowAt(p.x, p.y), 'the window under the pointer'); if (r) return r;
  }
  if (route === '/focus') {
    const w = findWindow(a.titleContains);
    if (w) { const r = why(w, 'the window to focus'); if (r) return r; }
  }
  return '';
}
function findWindow(titleContains) {
  const q = titleContains.toLowerCase();
  return win32().listWindows().find((w) => !(own(w) && /^Aria (approval|activity)$/.test(w.title)) && w.title.toLowerCase().includes(q)) || null;
}

async function act(route, a) {
  const sp = space();
  switch (route) {
    case '/click': { const p = core.toPhysical(a.x, a.y, sp); win32().click(p.x, p.y, a.button, a.double); return { x: a.x, y: a.y, physical: p }; }
    case '/move': { const p = core.toPhysical(a.x, a.y, sp); win32().moveTo(p.x, p.y); return { x: a.x, y: a.y, physical: p }; }
    case '/scroll': { const p = core.toPhysical(a.x, a.y, sp); win32().scroll(p.x, p.y, a.deltaY, a.deltaX); return { x: a.x, y: a.y, physical: p }; }
    case '/type': {
      // Re-checked before every character: if you switch to a blocked app (or to Aria) mid-sentence, typing stops.
      let stoppedBy = '';
      const ok = () => {
        if (!running) return false;
        const fg = win32().foreground();
        if (own(fg) || core.isBlocked(fg && fg.process, cfg().blocked)) { stoppedBy = own(fg) ? 'Aria' : fg.process; return false; }
        return true;
      };
      try { await win32().typeText(a.text, 6, ok); }
      catch (e) {
        if (stoppedBy) throw Object.assign(new Error(`Stopped typing: ${stoppedBy} came to the front`), { status: 403, kind: 'blocked_app' });
        throw e;
      }
      return { typed: a.text.length };
    }
    case '/key': await win32().pressKeys(a.keys); return { pressed: a.keys };
    case '/windows': {
      const list = cfg().blocked;
      return {
        space: { width: sp.width, height: sp.height },
        windows: win32().listWindows().filter((w) => !(own(w) && /^Aria (approval|activity)$/.test(w.title))).map((w) => {
          const blocked = core.isBlocked(w.process, list);
          return { title: blocked ? '(blocked app)' : w.title, process: w.process, focused: !!w.focused, minimized: w.minimized, blocked, aria: own(w),
            bounds: core.rectToSpace(w.bounds, sp) };
        }),
      };
    }
    case '/focus': {
      const w = findWindow(a.titleContains);
      if (!w) throw Object.assign(new Error(`No open window title contains "${a.titleContains}"`), { status: 404, kind: 'not_found' });
      const ok = win32().focus(w.hwnd);
      return { focused: ok, title: w.title, process: w.process };
    }
    case '/screenshot': return capture(a);
  }
  throw new Error('Unknown action');
}

// ------------------------------------------------------------------ screenshots
// Always the primary screen, captured at full resolution, then cropped (region or
// window), scaled into screenshot space and encoded as JPEG. Blocked apps and Aria's
// Settings window are painted black.
async function capture(a = {}, opts = {}) {
  if (a.maxWidth) spaceWidth = a.maxWidth;
  const d = screen.getPrimaryDisplay();
  const sp = core.screenSpace(d, spaceWidth);
  const quality = a.quality || cfg().quality;
  // The activity overlay and the setup guide (which can show the token) go fully transparent
  // for the moment of capture: Electron's screen capture ignores Windows' exclude-from-capture flag.
  const veiled = [overlayWin, setupWin, approveWin].filter((w) => w && !w.isDestroyed() && w.isVisible() && w.getOpacity() > 0);
  for (const w of veiled) w.setOpacity(0);
  if (veiled.length) await new Promise((r) => setTimeout(r, 90)); // let the compositor draw a frame without them
  let sources;
  try { sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: sp.physW, height: sp.physH } }); }
  finally { for (const w of veiled) if (!w.isDestroyed()) w.setOpacity(1); }
  const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
  if (!src || src.thumbnail.isEmpty()) throw Object.assign(new Error('Windows did not return a screen image'), { status: 500, kind: 'capture_failed' });
  let img = src.thumbnail;
  const sz = img.getSize();
  if (sz.width !== sp.physW) img = img.resize({ width: sp.physW, height: sp.physH }); // DPI quirks: normalise to physical pixels

  const list = cfg().blocked;
  const wins = opts.windows || win32().listWindows();
  let rect = { x: 0, y: 0, width: sp.physW, height: sp.physH };
  let note = '', wholeBlocked = false, target = null;
  if (a.region) rect = core.regionToPhysical(a.region, sp);
  if (a.window) {
    target = wins.find((w) => w.title.toLowerCase().includes(a.window.titleContains.toLowerCase()));
    if (!target) throw Object.assign(new Error(`No open window title contains "${a.window.titleContains}"`), { status: 404, kind: 'not_found' });
    if (target.minimized) throw Object.assign(new Error(`"${target.title}" is minimised. Focus it first.`), { status: 409, kind: 'minimized' });
    rect = core.clipToScreen(target.bounds, sp);
    if (!rect) throw Object.assign(new Error(`"${target.title}" is not on the primary screen`), { status: 409, kind: 'off_screen' });
    if (core.isBlocked(target.process, list)) { wholeBlocked = true; note = `${target.process} is on the blocked apps list, so this image is black.`; }
  }
  const outW = Math.max(1, Math.round(rect.width / sp.ratio)), outH = Math.max(1, Math.round(rect.height / sp.ratio));
  let out = img.crop(rect).resize({ width: outW, height: outH, quality: 'good' });

  // Black out blocked apps and Aria's Settings window wherever they overlap the image.
  const hide = wholeBlocked ? [{ x: rect.x, y: rect.y, width: rect.width, height: rect.height, process: target.process }]
    : wins.filter((w) => !w.minimized && (core.isBlocked(w.process, list) || (own(w) && w.title === 'Aria Settings'))).map((w) => ({ ...w.bounds, process: own(w) ? 'Aria Settings' : w.process }));
  const masked = [];
  if (hide.length) {
    const bmp = out.toBitmap();
    for (const h of hide) {
      const x0 = Math.max(0, Math.floor((h.x - rect.x) / sp.ratio)), y0 = Math.max(0, Math.floor((h.y - rect.y) / sp.ratio));
      const x1 = Math.min(outW, Math.ceil((h.x + h.width - rect.x) / sp.ratio)), y1 = Math.min(outH, Math.ceil((h.y + h.height - rect.y) / sp.ratio));
      if (x1 <= x0 || y1 <= y0) continue;
      for (let y = y0; y < y1; y++) bmp.fill(0, (y * outW + x0) * 4, (y * outW + x1) * 4);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) bmp[(y * outW + x) * 4 + 3] = 255;
      masked.push(h.process);
    }
    out = nativeImage.createFromBitmap(bmp, { width: outW, height: outH });
    if (!note && masked.length) note = `Blacked out: ${[...new Set(masked)].join(', ')}.`;
  }
  const jpeg = out.toJPEG(quality);
  return {
    image: jpeg.toString('base64'), format: 'jpeg', width: outW, height: outH,
    x: Math.round(rect.x / sp.ratio), y: Math.round(rect.y / sp.ratio), // where this image sits in screenshot space
    space: { width: sp.width, height: sp.height }, scaleFactor: sp.scaleFactor,
    ...(wholeBlocked ? { blocked: true } : {}), ...(note ? { note } : {}),
  };
}

// ------------------------------------------------------------------ approval
let approvalSeq = 0;
function approve(route, a, summary, from) {
  const mode = cfg().approval;
  if (mode === 'always' || (mode === 'session' && sessionOk)) return Promise.resolve('allow');
  return new Promise((resolve) => {
    const id = ++approvalSeq;
    const timer = setTimeout(() => finish('timeout'), APPROVAL_MS);
    function finish(v) {
      if (!pending.has(id)) return;
      clearTimeout(timer); pending.delete(id);
      if (v === 'allow' && mode === 'session') sessionOk = true;
      if (approveWin && !approveWin.isDestroyed()) approveWin.hide();
      resolve(v);
    }
    pending.set(id, { resolve: finish, timer });
    showApproval({ id, summary, detail: core.preview(route, a), from, mode, endsAt: Date.now() + APPROVAL_MS });
  });
}

function bridgeWindow(opts, view) {
  const w = new BrowserWindow({
    frame: false, transparent: true, resizable: false, skipTaskbar: true, show: false, hasShadow: false,
    backgroundColor: '#00000000', title: opts.title,
    ...opts,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload-bridge.js') },
  });
  w.loadFile(path.join(__dirname, 'bridge.html'), { hash: view });
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  return w;
}

// Electron's content protection alone still let the transparent overlay into captures.
function hideFromCapture(w) {
  w.setContentProtection(true);
  try { win32().excludeFromCapture(w.getNativeWindowHandle()); } catch {}
}

let approvalData = null;
function showApproval(data) {
  approvalData = data;
  const { workArea } = screen.getPrimaryDisplay();
  const width = 404, height = data.detail ? 212 : 184;
  if (!approveWin || approveWin.isDestroyed()) {
    // Not focusable: a keystroke from the bridge can never land on Allow.
    approveWin = bridgeWindow({ width, height, focusable: false, alwaysOnTop: true, title: 'Aria approval' }, 'approve');
    approveWin.setAlwaysOnTop(true, 'screen-saver');
    hideFromCapture(approveWin); // keep the prompt out of screenshots
    approveWin.on('closed', () => { approveWin = null; for (const [, p] of pending) p.resolve('deny'); });
    approveWin.webContents.once('did-finish-load', () => { if (approveWin) { approveWin.webContents.send('aria:bridge-approval', approvalData); approveWin.showInactive(); } });
  } else {
    approveWin.webContents.send('aria:bridge-approval', data);
    approveWin.showInactive();
  }
  approveWin.setBounds({ x: workArea.x + workArea.width - width - 16, y: workArea.y + workArea.height - height - 16, width, height });
}

// ------------------------------------------------------------------ "Aria is using your computer" overlay
function showOverlay(summary) {
  const d = screen.getPrimaryDisplay();
  if (!overlayWin || overlayWin.isDestroyed()) {
    overlayWin = bridgeWindow({ ...d.bounds, focusable: false, alwaysOnTop: true, title: 'Aria activity', enableLargerThanScreen: true }, 'overlay');
    overlayWin.setAlwaysOnTop(true, 'screen-saver');
    hideFromCapture(overlayWin); // invisible in screenshots, so Aria sees the screen as it is
    overlayWin.setIgnoreMouseEvents(true);
    const ow = overlayWin;
    let inside = false;
    // Only the pill takes the mouse; everything else clicks straight through.
    overlayHit = setInterval(() => {
      if (ow.isDestroyed() || !ow.pill) return;
      const p = screen.getCursorScreenPoint(), b = ow.getBounds(), r = ow.pill;
      const over = p.x >= b.x + r.x && p.x <= b.x + r.x + r.width && p.y >= b.y + r.y && p.y <= b.y + r.y + r.height;
      if (over !== inside) { inside = over; ow.setIgnoreMouseEvents(!over); }
    }, 60);
    ow.on('closed', () => { clearInterval(overlayHit); if (overlayWin === ow) overlayWin = null; });
    ow.webContents.once('did-finish-load', () => { if (!ow.isDestroyed()) { ow.webContents.send('aria:bridge-overlay', { summary, on: true }); ow.showInactive(); } });
  } else {
    overlayWin.setBounds(d.bounds);
    overlayWin.webContents.send('aria:bridge-overlay', { summary, on: true });
    if (!overlayWin.isVisible()) overlayWin.showInactive();
  }
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(() => hideOverlay(false), OVERLAY_IDLE_MS);
}
function hideOverlay(now) {
  clearTimeout(overlayTimer);
  const ow = overlayWin;
  if (!ow || ow.isDestroyed()) return;
  if (now) { ow.destroy(); return; }
  ow.webContents.send('aria:bridge-overlay', { on: false });
  overlayTimer = setTimeout(() => { if (!ow.isDestroyed()) ow.hide(); }, 400);
}

// ------------------------------------------------------------------ onboarding
const SETUP_MESSAGE = (address) => [
  'Hi Aria! I turned on the GUI Bridge in Aria Desktop, so you can see my screen and click or type on my Windows PC. I approve each action on my side.',
  '',
  `Bridge address: ${address}`,
  'Auth: an "Authorization: Bearer <token>" header on every request. I will give you the token separately, it is not in this message.',
  '',
  'Please:',
  '1. Make sure your VM is on my Tailscale network and can reach that address.',
  '2. Call GET /health with the token and tell me what it returns.',
  '',
  'Endpoints (JSON): GET /health, POST /screenshot, /click, /move, /type, /key, /scroll, /windows, /focus.',
  'x/y are in screenshot pixels (the size /health and /screenshot report); the bridge converts them for my display scaling.',
].join('\n');

function maybeShowSetup(force) {
  const st = status();
  if (!force && (cfg().hideSetup || st.state === 'connected' || st.state === 'off')) return;
  if (setupWin && !setupWin.isDestroyed()) { setupWin.show(); setupWin.focus(); setupWin.webContents.send('aria:bridge-changed', st); return; }
  setupWin = bridgeWindow({ width: 540, height: 748, center: true, alwaysOnTop: false, title: 'Set up GUI Bridge', icon: path.join(__dirname, 'assets', 'icon.ico') }, 'setup');
  hideFromCapture(setupWin); // it can show the token
  setupWin.once('ready-to-show', () => setupWin && setupWin.show());
  setupWin.on('closed', () => { setupWin = null; });
}

async function action(name, arg) {
  switch (name) {
    case 'regenerate': regenerate(); return status();
    case 'stop': kill(); return status();
    case 'recheck': if (cfg().enabled && !running) await start(); else await detectTailscale(); changed(); return status();
    case 'download-tailscale': shell.openExternal('https://tailscale.com/download/windows'); return status();
    case 'open-tailscale': {
      const ipn = tailscale.cli && path.join(path.dirname(tailscale.cli), 'tailscale-ipn.exe');
      if (ipn && fs.existsSync(ipn)) shell.openPath(ipn); else shell.openExternal('https://login.tailscale.com/admin/machines');
      return status();
    }
    case 'copy-token': if (revealToken) clipboard.writeText(revealToken); return status();
    case 'copy-address': { const s = status(); if (s.address) clipboard.writeText(s.address); return status(); }
    case 'send-setup': {
      const s = status();
      if (!s.address) return status();
      ctx.insertIntoChat(SETUP_MESSAGE(s.address)); // goes into the message box; the user reviews and sends it
      return status();
    }
    case 'setup': maybeShowSetup(true); return status();
    case 'hide-setup': save({ hideSetup: !!arg }); changed(); return status();
    case 'open-log': {
      if (!fs.existsSync(logFile())) fs.writeFileSync(logFile(), '');
      shell.openPath(logFile());
      return status();
    }
    case 'test-shot': {
      const shot = await capture({ maxWidth: 1600 });
      audit('/screenshot', 'Test screenshot from Settings', 'local');
      return { ...status(), preview: 'data:image/jpeg;base64,' + shot.image, previewSize: `${shot.width} × ${shot.height}`, previewNote: shot.note || '' };
    }
  }
  return status();
}

async function set(patch) {
  if (!patch || typeof patch !== 'object') return status();
  const before = cfg();
  if ('enabled' in patch) return setEnabled(!!patch.enabled);
  const allowed = {};
  for (const k of ['port', 'approval', 'blocked', 'quality', 'hideSetup']) if (k in patch) allowed[k] = patch[k];
  save(allowed);
  if (cfg().approval !== before.approval) sessionOk = false;
  if (running && cfg().port !== before.port) { stop('off'); await start(); }
  changed();
  return status();
}

// ------------------------------------------------------------------ IPC + init
function init(c) {
  ctx = c;
  const fromSettings = (e) => { const w = ctx.getSettingsWin(); return w && !w.isDestroyed() && e.sender === w.webContents; };
  const fromSetup = (e) => setupWin && !setupWin.isDestroyed() && e.sender === setupWin.webContents;
  const fromApprove = (e) => approveWin && !approveWin.isDestroyed() && e.sender === approveWin.webContents;
  const fromOverlay = (e) => overlayWin && !overlayWin.isDestroyed() && e.sender === overlayWin.webContents;
  const SETUP_ACTIONS = new Set(['recheck', 'download-tailscale', 'open-tailscale', 'copy-token', 'copy-address', 'send-setup', 'hide-setup', 'stop']);

  ipcMain.handle('aria:bridge-status', (e) => (fromSettings(e) || fromSetup(e)) ? status() : null);
  ipcMain.handle('aria:bridge-set', (e, patch) => fromSettings(e) ? set(patch) : null);
  ipcMain.handle('aria:bridge-action', (e, name, arg) => {
    if (fromSettings(e)) return action(name, arg);
    if (fromSetup(e)) {
      if (name === 'close') { setupWin.close(); return null; }
      if (name === 'settings') { setupWin.close(); ctx.openSettings('bridge'); return null; }
      return SETUP_ACTIONS.has(name) ? action(name, arg) : null;
    }
    return null;
  });
  ipcMain.handle('aria:bridge-approval-data', (e) => fromApprove(e) ? approvalData : null);
  ipcMain.on('aria:bridge-answer', (e, id, allow) => {
    if (!fromApprove(e)) return;
    const p = pending.get(id);
    if (p) p.resolve(allow === true ? 'allow' : 'deny');
  });
  ipcMain.on('aria:bridge-pill', (e, r) => {
    if (!fromOverlay(e) || !r || ![r.x, r.y, r.width, r.height].every(Number.isFinite)) return;
    overlayWin.pill = r;
  });
  ipcMain.on('aria:bridge-kill', (e) => { if (fromOverlay(e) || fromApprove(e)) kill(); });

  if (cfg().enabled) start();
  else detectTailscale();
}

module.exports = { init, start, stop, kill, status, setEnabled, set, action, registerKill, isRunning: () => running, KILL_KEY, _capture: capture };
