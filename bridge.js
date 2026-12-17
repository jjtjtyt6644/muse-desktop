'use strict';
// GUI Bridge: lets Aria (the Muse agent on her cloud VM) see this screen and click/type,
// over Tailscale only, with a bearer token and the user's approval.
// Off by default. Everything it does is written to userData/bridge-log.jsonl.
const { app, BrowserWindow, screen, desktopCapturer, nativeImage, ipcMain, clipboard, shell, Notification, globalShortcut } = require('electron');
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const core = require('./bridge-core');
const facts = require('./aria-facts');
const tailscaleSetup = require('./tailscale');

let W = null; // Win32 layer, loaded on first use so a koffi problem can't stop Aria from starting
function win32() { if (!W) W = require('./bridge-win32'); return W; }

const KILL_KEY = 'Control+Alt+Shift+B';
const ALLOW_KEY = 'Control+Alt+Y', DENY_KEY = 'Control+Alt+N';
const APPROVAL_MS = 30000;
const OVERLAY_IDLE_MS = 6000;
const SESSION_IDLE_MS = 2 * 60000; // a session ends after 2 quiet minutes (for the summary)
const HOLD_LIMIT_MS = 20000; // held keys are let go after this long
const ICON = path.join(__dirname, 'assets', 'icon.png');
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

let ctx = null;
let server = null, sockets = new Set();
let running = false, boundIp = null, lastError = '';
let gen = 0; // bumps on every stop; queued work from an older run is dropped
let paused = false;
const sessionKinds = new Set(); // kinds approved "once per session"
let queue = Promise.resolve(), queued = 0;
let revealToken = null; // plain token, kept in memory only for the run that created it
let lastClient = null;
let retryTimer = null;
let tailscale = { installed: false, exe: null, service: false, ip: null, state: '' };
const limiter = new core.RateLimiter({ action: 10, shot: 2 });
let spaceWidth = core.DEFAULT_MAX_WIDTH; // width of the screenshot space clients last asked for
const pending = new Map(); // approval id -> { resolve, timer }
let approveWin = null, setupWin = null, overlayWin = null, liveWin = null;
let overlayTimer = null, overlayHit = null;
let recent = []; // last few actions, for the overlay
let lastPos = null, pointerUntil = 0;
let actingUntil = 0, userActiveUntil = 0, ignoreInputUntil = 0, lastActionAt = 0;
let takeoverTimer = null, holdTimer = null;
let session = null, sessionTimer = null;
const thumbs = new Map(); // history id -> small JPEG data URL (this run only, never on disk)
let tsJob = null; // Tailscale install from Settings

const cfg = () => ctx.getSettings();
function save(patch) { ctx.saveSettings(core.cleanSettings({ ...cfg(), ...patch })); }
const userFile = (n) => path.join(app.getPath('userData'), n);
const logFile = () => userFile('bridge-log.jsonl');
const tokenFile = () => userFile('bridge-token.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const err = (status, kind, message) => Object.assign(new Error(message), { status, kind });

// ------------------------------------------------------------------ token
function tokenInfo() {
  try {
    const t = JSON.parse(fs.readFileSync(tokenFile(), 'utf8'));
    return /^[0-9a-f]{64}$/.test(t.hash) ? { hash: t.hash, created: t.created || '' } : null;
  } catch { return null; }
}
const tokenHash = () => (tokenInfo() || {}).hash || null;
function tokenExpires() {
  const t = tokenInfo(), days = cfg().tokenDays;
  if (!t || !days || !t.created) return '';
  return new Date(Date.parse(t.created) + days * 86400e3).toISOString();
}
function regenerate() {
  const token = core.newToken();
  fs.writeFileSync(tokenFile(), JSON.stringify({ hash: core.hashToken(token), created: new Date().toISOString() }));
  revealToken = token;
  save({ connectedOnce: false, tokenLastUsed: '' });
  audit('/token', 'New token created', 'ok');
  changed();
  return token;
}
let lastUsedSaved = 0;
function noteTokenUse() {
  if (Date.now() - lastUsedSaved < 60000) return;
  lastUsedSaved = Date.now();
  save({ tokenLastUsed: new Date().toISOString() });
}

// ------------------------------------------------------------------ audit log + history
let seq = 0;
// thumb: a small screenshot for the Settings history, kept in memory only (never in the log file).
function audit(endpoint, summary, result, from, extra, thumb) {
  const entry = { id: Date.now().toString(36) + '-' + (++seq), time: new Date().toISOString(), endpoint, summary, result, ...(from ? { from } : {}), ...(extra || {}) };
  if (thumb) { thumbs.set(entry.id, thumb); trimThumbs(); }
  try {
    const f = logFile();
    try { if (fs.statSync(f).size > 5 * 1048576) fs.renameSync(f, f + '.1'); } catch {}
    fs.appendFileSync(f, JSON.stringify(entry) + '\n');
  } catch {}
  const sw = ctx && ctx.getSettingsWin();
  if (sw && !sw.isDestroyed()) sw.webContents.send('aria:bridge-history-add', { ...entry, thumb: thumbs.get(entry.id) || null });
  return entry;
}
// Newest first, from the end of the log file. Thumbnails exist only for this run's screenshots.
function history(limit = 150) {
  let lines = [];
  try {
    const buf = fs.readFileSync(logFile(), 'utf8');
    lines = buf.trim().split('\n').slice(-limit);
  } catch {}
  return lines.reverse().map((l) => { try { const e = JSON.parse(l); return { ...e, thumb: thumbs.get(e.id) || null }; } catch { return null; } }).filter(Boolean);
}
function clearHistory() {
  try { fs.writeFileSync(logFile(), ''); } catch {}
  try { fs.unlinkSync(logFile() + '.1'); } catch {}
  thumbs.clear();
}

// ------------------------------------------------------------------ session summary
function countAction(kind) {
  const now = Date.now();
  if (!session) session = { start: now, last: now, n: 0, kinds: {}, denied: 0 };
  session.last = now; session.n++;
  if (kind) session.kinds[kind] = (session.kinds[kind] || 0) + 1;
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(endSession, SESSION_IDLE_MS);
}
function countDenied() { if (session) session.denied++; }
const KIND_WORDS = { look: ['look', 'looks'], pointer: ['mouse action', 'mouse actions'], keyboard: ['keyboard action', 'keyboard actions'], clipboard: ['clipboard use', 'clipboard uses'], open: ['app or link opened', 'apps or links opened'] };
function endSession() {
  clearTimeout(sessionTimer);
  const s = session; session = null;
  if (!s || !s.n) return;
  const mins = Math.max(1, Math.round((s.last - s.start) / 60000));
  const parts = Object.entries(s.kinds).map(([k, n]) => `${n} ${KIND_WORDS[k] ? KIND_WORDS[k][n === 1 ? 0 : 1] : k}`);
  const text = `Aria did ${s.n} action${s.n === 1 ? '' : 's'} in ${mins} minute${mins === 1 ? '' : 's'}${parts.length ? ': ' + parts.join(', ') : ''}${s.denied ? `. You denied ${s.denied}` : ''}.`;
  audit('/session', text, 'summary');
  if (cfg().summary) new Notification({ title: 'Aria used your PC', body: text, icon: ICON }).show();
}

// ------------------------------------------------------------------ Tailscale
async function detectTailscale() {
  const d = await tailscaleSetup.detect();
  let state = d.ip ? 'Running' : '';
  if (d.exe) {
    state = await new Promise((resolve) => execFile(d.exe, ['status', '--json', '--peers=false'], { timeout: 4000, windowsHide: true }, (e, out) => {
      try { resolve(JSON.parse(out).BackendState || ''); } catch { resolve(d.ip ? 'Running' : (e ? 'Stopped' : '')); }
    }));
  }
  tailscale = { ...d, state };
  return tailscale;
}

// ------------------------------------------------------------------ status
function state() {
  if (running) return cfg().connectedOnce ? 'connected' : 'waiting';
  if (!cfg().enabled) return 'off';
  if (!tailscale.installed) return 'no-tailscale';
  if (!tailscale.ip) return 'tailscale-off';
  return 'error';
}
// What the setup guide should show: Tailscale first, then the bridge.
function setupState() {
  if (!tailscale.installed) return 'no-tailscale';
  if (!tailscale.ip) return 'tailscale-off';
  if (running) return cfg().connectedOnce ? 'connected' : 'waiting';
  return cfg().enabled ? 'error' : 'ready';
}
function displays() {
  const prim = screen.getPrimaryDisplay();
  return screen.getAllDisplays().sort((a, b) => (a.id === prim.id ? -1 : b.id === prim.id ? 1 : a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y));
}
function spaceFor(index = 0) {
  const list = displays();
  const d = list[index];
  if (!d) throw err(400, 'bad_display', `There is no display ${index}. This PC has ${list.length}.`);
  const physical = screen.dipToScreenRect(null, d.bounds);
  return { ...core.screenSpace({ scaleFactor: d.scaleFactor, physical }, spaceWidth), display: d, index };
}
function status() {
  const s = cfg();
  const tok = tokenInfo();
  return {
    state: state(), setupState: setupState(), running, paused, enabled: s.enabled, ip: boundIp || tailscale.ip || null, port: s.port,
    address: (boundIp || tailscale.ip) ? `http://${boundIp || tailscale.ip}:${s.port}` : null,
    error: lastError, hasToken: !!tok, token: revealToken, tokenCreated: tok ? tok.created : '', tokenExpires: tokenExpires(), tokenDays: s.tokenDays, tokenLastUsed: s.tokenLastUsed,
    kinds: s.kinds, preset: core.presetOf(s.kinds), appMode: s.appMode, blocked: s.blocked, allowed: s.allowed,
    riskyAlwaysAsk: s.riskyAlwaysAsk, takeoverPause: s.takeoverPause, takeoverSecs: s.takeoverSecs, hideNotifications: s.hideNotifications,
    promptPosition: s.promptPosition, promptSound: s.promptSound, liveView: s.liveView, summary: s.summary,
    quality: s.quality, hideSetup: s.hideSetup, connectedOnce: s.connectedOnce, lastClient,
    tailscaleInstalled: tailscale.installed, tailscaleState: tailscale.state, tailscaleInstall: tsJob ? tsJob.view : null,
    displays: displays().length, killKey: 'Ctrl+Alt+Shift+B', log: logFile(),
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
  srv.requestTimeout = 90000; srv.headersTimeout = 15000; srv.maxHeadersCount = 30;
  srv.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  try {
    await new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(port, ip, resolve); });
  } catch (e) {
    lastError = e.code === 'EADDRINUSE' ? `Port ${port} is already in use on ${ip}. Pick another port.` : `Could not listen on ${ip}:${port} (${e.code || e.message}).`;
    changed();
    return status();
  }
  srv.on('error', (e) => { lastError = 'The bridge stopped: ' + (e.code || e.message); stop('error'); });
  server = srv; running = true; boundIp = ip; paused = false; sessionKinds.clear();
  audit('/bridge', `Bridge on at ${ip}:${port}`, 'on');
  registerKill();
  watchTakeover();
  changed();
  return status();
}

function stop(reason = 'off') {
  clearTimeout(retryTimer);
  gen++;
  sessionKinds.clear();
  paused = false;
  for (const [, p] of pending) { clearTimeout(p.timer); p.resolve('stopped'); }
  pending.clear();
  unregisterAnswerKeys();
  try { if (W) W.releaseAll(); } catch {}
  clearTimeout(holdTimer);
  clearInterval(takeoverTimer); takeoverTimer = null;
  if (approveWin && !approveWin.isDestroyed()) approveWin.destroy();
  if (liveWin && !liveWin.isDestroyed()) liveWin.destroy();
  hideOverlay(true);
  const was = running;
  running = false;
  if (server) { try { server.close(); } catch {} server = null; }
  for (const s of sockets) s.destroy();
  sockets.clear();
  boundIp = null;
  try { globalShortcut.unregister(KILL_KEY); } catch {}
  if (was) { audit('/bridge', reason === 'kill' ? 'Stopped with the kill switch' : 'Bridge off', 'off'); endSession(); }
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

// Pause: Aria stays connected but every action is refused (423) until you resume.
function setPaused(p) {
  if (!running) return status();
  paused = !!p;
  if (paused) {
    for (const [, x] of pending) { clearTimeout(x.timer); x.resolve('paused'); }
    pending.clear();
    try { if (W) W.releaseAll(); } catch {}
    audit('/bridge', 'Paused', 'paused');
    showOverlay(null, { paused: true, sticky: true });
  } else {
    audit('/bridge', 'Resumed', 'resumed');
    hideOverlay(false);
  }
  changed();
  return status();
}

async function setEnabled(on) {
  save({ enabled: !!on });
  if (!on) { stop('off'); return status(); }
  await start();
  maybeShowSetup();
  return status();
}

// ------------------------------------------------------------------ "you took over" detection
// While Aria is active, real mouse or keyboard input from you holds her actions for a few seconds.
function watchTakeover() {
  clearInterval(takeoverTimer);
  takeoverTimer = setInterval(() => {
    if (!running || !cfg().takeoverPause) return;
    const now = Date.now();
    if (now - lastActionAt > 15000) return; // only while Aria is working
    if (now < ignoreInputUntil || pending.size) { lastPos = null; return; } // you answering a prompt
    let idle, pos;
    try { idle = win32().idleMs(); pos = win32().cursor(); } catch { return; }
    // While Aria acts, her own input counts as input too. But if she isn't using the mouse and it moves, that's you.
    const moved = lastPos && Math.hypot(pos.x - lastPos.x, pos.y - lastPos.y) > 6;
    lastPos = pos;
    const you = now < actingUntil ? (moved && now >= pointerUntil) : idle < 350;
    if (you) {
      userActiveUntil = now + cfg().takeoverSecs * 1000;
      if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) overlayWin.webContents.send('aria:bridge-overlay', { on: true, waiting: true });
    }
  }, 200);
}
async function waitForUser() {
  if (!cfg().takeoverPause) return;
  const t0 = Date.now();
  while (Date.now() < userActiveUntil) {
    if (!running) throw err(503, 'bridge_stopped', 'The bridge was turned off');
    if (Date.now() - t0 > 30000) throw err(409, 'user_active', 'The user is using the PC. Try again when they stop.');
    await sleep(200);
  }
}
const markActing = (ms = 450, pointer = false) => {
  actingUntil = Math.max(actingUntil, Date.now() + ms); lastActionAt = Date.now();
  if (pointer) { pointerUntil = Math.max(pointerUntil, Date.now() + ms); lastPos = null; }
};

// ------------------------------------------------------------------ HTTP
function reply(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 262144) { reject(Object.assign(new Error('Request too large (256 KB max)'), { code: 413 })); req.destroy(); } else chunks.push(c); });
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
    const wait = limiter.take(route === '/screenshot' || route === '/find' || route === '/wait' ? 'shot' : 'action');
    if (wait) { res.setHeader('Retry-After', '1'); return reply(res, 429, { error: 'rate_limited', retryAfterMs: wait, message: 'Max 10 actions and 2 screenshots per second' }); }
    const tok = tokenInfo();
    if (!core.checkAuth(req.headers.authorization, tok && tok.hash)) { audit(route, 'Missing or wrong token', 'unauthorized', from); return reply(res, 401, { error: 'unauthorized' }); }
    if (core.tokenExpired(tok.created, cfg().tokenDays)) { audit(route, 'Expired token', 'unauthorized', from); return reply(res, 401, { error: 'token_expired', message: 'This token has expired. Ask the user to make a new one in Aria Settings.' }); }
    noteTokenUse();
    const method = route === '/manifest' ? 'GET' : core.ROUTES[route];
    if (!method) return reply(res, 404, { error: 'not_found', routes: [...Object.keys(core.ROUTES), '/manifest'] });
    if (req.method !== method) return reply(res, 405, { error: 'method_not_allowed', expected: method });
    noteClient(from);
    if (route === '/health') return reply(res, 200, health());
    if (route === '/manifest') { audit(route, 'Read the manifest', 'ok', from); return reply(res, 200, { ...facts.manifest(app.getVersion()), screen: health().displays }); }
    if (paused) return reply(res, 423, { error: 'paused', message: 'The user paused the bridge. Wait for them to resume it.' });
    const args = core.validate(route, await readBody(req));
    if (queued >= 20) return reply(res, 429, { error: 'busy', message: 'Too many requests are waiting for approval' });
    // One action at a time, in order, so nothing can slip past an open approval prompt.
    const result = await enqueue(() => run(route, args, from, myGen));
    reply(res, result.code || 200, result.body);
  } catch (e) {
    const code = e.code === 413 || e.code === 400 ? e.code : (e.status || 400);
    if (!res.headersSent) reply(res, code, { error: code === 413 ? 'too_large' : e.kind || 'bad_request', message: e.message });
  }
}
function enqueue(fn) {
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
    new Notification({ title: 'Aria', body: 'Aria connected to the GUI Bridge. You will be asked before she acts.', icon: ICON }).show();
    changed();
  }
}

function health() {
  const list = displays();
  return {
    ok: true, app: 'Aria Desktop', version: app.getVersion(), bridge: running ? (paused ? 'paused' : 'on') : 'off',
    approval: cfg().kinds, userActive: Date.now() < userActiveUntil,
    displays: list.map((d, i) => { const sp = spaceFor(i); return { display: i, primary: i === 0, width: d.size.width, height: d.size.height, scaleFactor: d.scaleFactor, physicalWidth: sp.physW, physicalHeight: sp.physH, screenshot: { width: sp.width, height: sp.height } }; }),
    // Kept for older clients: the primary display.
    screen: (() => { const sp = spaceFor(0); return { width: list[0].size.width, height: list[0].size.height, scaleFactor: list[0].scaleFactor, physicalWidth: sp.physW, physicalHeight: sp.physH }; })(),
    screenshot: (() => { const sp = spaceFor(0); return { width: sp.width, height: sp.height, maxWidth: spaceWidth }; })(),
    coordinates: facts.COORDS, manifest: '/manifest',
  };
}

// ------------------------------------------------------------------ actions
const fail = (code, error, message, extra) => ({ code, body: { error, message, ...extra } });
const own = (w) => !!w && w.pid === process.pid; // Aria's own windows: Settings, prompts, the chat itself
const INPUT_ROUTES = new Set(['/click', '/scroll', '/drag', '/type', '/key', '/hold', '/focus', '/move']);
const routesOf = (route, a) => (route === '/batch' ? a.steps.map((s) => s.route) : [route]);
const kindsOf = (route, a) => [...new Set(routesOf(route, a).map((r) => core.KIND_OF[r]).filter(Boolean))];

async function run(route, a, from, myGen) {
  if (myGen !== gen || !running) return fail(503, 'bridge_stopped', 'The bridge was turned off');
  if (paused) return fail(423, 'paused', 'The user paused the bridge');
  const summary = core.describe(route, a);
  const fg = safe(() => win32().foreground());
  const risk = riskFor(route, a, fg);
  // Refuse up front when the target is already blocked, before bothering the user.
  const pre = refusal(route, a, fg);
  if (pre) { audit(route, summary, 'blocked', from); return fail(403, 'blocked_app', pre); }
  const verdict = await approve(route, a, summary, from, risk);
  if (myGen !== gen || !running) { audit(route, summary, 'denied (bridge stopped)', from); return fail(503, 'bridge_stopped', 'The bridge was turned off'); }
  if (verdict === 'paused') { audit(route, summary, 'denied (paused)', from); return fail(423, 'paused', 'The user paused the bridge'); }
  if (!verdict || !verdict.allow) {
    countDenied();
    audit(route, summary, verdict === 'timeout' ? 'denied (no answer in 30 s)' : 'denied', from);
    return fail(403, 'denied', verdict === 'timeout' ? 'Not approved within 30 seconds' : 'The user denied this action', { reason: verdict });
  }
  const how = verdict.how;
  try {
    await waitForUser();
    // Check again: windows may have moved while the prompt was open.
    const again = refusal(route, a, safe(() => win32().foreground()));
    if (again) { audit(route, summary, 'blocked', from); return fail(403, 'blocked_app', again); }
    const body = route === '/batch' ? await runBatch(a, myGen) : await act(route, a);
    for (const k of kindsOf(route, a)) countAction(k);
    const thumb = body && body.__thumb;
    if (body) delete body.__thumb;
    audit(route, summary, how, from, null, thumb);
    return { code: 200, body: { ok: true, ...body } };
  } catch (e) {
    audit(route, summary, 'error: ' + String(e.message).slice(0, 140), from);
    return fail(e.status || 500, e.kind || 'failed', e.message);
  } finally {
    markActing(300);
  }
}
const safe = (fn) => { try { return fn(); } catch { return null; } };
function trimThumbs() { while (thumbs.size > 40) thumbs.delete(thumbs.keys().next().value); }

function riskFor(route, a, fg) {
  if (!cfg().riskyAlwaysAsk) return '';
  const proc = fg && fg.process;
  if (route === '/batch') { for (const s of a.steps) { const r = core.riskOf(s.route, s.args, proc); if (r) return r; } return ''; }
  return core.riskOf(route, a, proc);
}

// Why an action may not touch its target, or ''.
function refusal(route, a, fg) {
  const routes = routesOf(route, a);
  if (!routes.some((r) => INPUT_ROUTES.has(r))) return '';
  const s = cfg();
  const why = (w, where) => {
    if (own(w)) return `Aria's own windows can't be controlled through the bridge (${where}).`;
    const r = core.appRefused(w && w.process, s);
    return r ? `${r} (${where}).` : '';
  };
  const keyboard = routes.some((r) => r === '/type' || r === '/key' || r === '/hold');
  const pointer = routes.some((r) => r === '/click' || r === '/scroll' || r === '/drag');
  if ((keyboard || pointer) && fg) { const r = why(fg, 'the window in front'); if (r) return r; }
  const points = [];
  const add = (args, p) => { try { const sp = spaceFor(args.display || 0); points.push(core.toPhysical(p.x, p.y, sp)); } catch {} };
  const collect = (r, args) => {
    if (r === '/click' || r === '/scroll') add(args, args);
    if (r === '/drag') { add(args, args.from); add(args, args.to); }
  };
  if (route === '/batch') a.steps.forEach((st) => collect(st.route, st.args)); else collect(route, a);
  for (const p of points) { const r = why(safe(() => win32().windowAt(p.x, p.y)), 'the window under the pointer'); if (r) return r; }
  const focus = route === '/focus' ? [a] : route === '/batch' ? a.steps.filter((x) => x.route === '/focus').map((x) => x.args) : [];
  for (const f of focus) { const w = findWindow(f.titleContains); if (w) { const r = why(w, 'the window to focus'); if (r) return r; } }
  return '';
}
function findWindow(titleContains) {
  const q = titleContains.toLowerCase();
  return win32().listWindows().find((w) => !isBridgeWindow(w) && w.title.toLowerCase().includes(q)) || null;
}
const BRIDGE_TITLES = /^(Aria approval|Aria activity|Aria's view|Set up GUI Bridge)$/;
const isBridgeWindow = (w) => own(w) && BRIDGE_TITLES.test(w.title);

// Keep typing honest: stop if the bridge stops or pauses, you take over, or a refused app comes to the front.
function typingGuard() {
  let stoppedBy = '';
  const ok = () => {
    if (!running) { stoppedBy = 'stopped'; return false; }
    if (paused) { stoppedBy = 'paused'; return false; }
    if (cfg().takeoverPause && Date.now() < userActiveUntil) { stoppedBy = 'user'; return false; }
    const fg = safe(() => win32().foreground());
    if (own(fg)) { stoppedBy = 'Aria'; return false; }
    const r = core.appRefused(fg && fg.process, cfg());
    if (r) { stoppedBy = fg.process; return false; }
    markActing();
    return true;
  };
  const explain = (e) => {
    if (stoppedBy === 'stopped') return err(503, 'bridge_stopped', 'Stopped: the bridge was turned off');
    if (stoppedBy === 'paused') return err(423, 'paused', 'Stopped: the user paused the bridge');
    if (stoppedBy === 'user') return err(409, 'user_active', 'Stopped: the user started using the PC');
    if (stoppedBy) return err(403, 'blocked_app', `Stopped typing: ${stoppedBy} came to the front`);
    return e;
  };
  return { ok, explain };
}

async function act(route, a) {
  markActing();
  switch (route) {
    case '/click': {
      const sp = spaceFor(a.display), p = core.toPhysical(a.x, a.y, sp);
      showOverlay(core.describe(route, a), { ripple: p, display: sp.display });
      markActing(450, true); win32().click(p.x, p.y, a.button, a.double); markActing(450, true);
      return { x: a.x, y: a.y, physical: p };
    }
    case '/move': { const sp = spaceFor(a.display), p = core.toPhysical(a.x, a.y, sp); showOverlay(core.describe(route, a), { display: sp.display }); markActing(450, true); win32().moveTo(p.x, p.y); markActing(450, true); return { x: a.x, y: a.y, physical: p }; }
    case '/scroll': { const sp = spaceFor(a.display), p = core.toPhysical(a.x, a.y, sp); showOverlay(core.describe(route, a), { display: sp.display }); markActing(450, true); win32().scroll(p.x, p.y, a.deltaY, a.deltaX); markActing(450, true); return { x: a.x, y: a.y, physical: p }; }
    case '/drag': {
      const sp = spaceFor(a.display), f = core.toPhysical(a.from.x, a.from.y, sp), t = core.toPhysical(a.to.x, a.to.y, sp);
      showOverlay(core.describe(route, a), { ripple: f, display: sp.display });
      markActing(a.durationMs + 600, true);
      await win32().drag(f, t, a.button, a.durationMs);
      markActing(450, true);
      return { from: a.from, to: a.to };
    }
    case '/type': {
      showOverlay(core.describe(route, a));
      const g = typingGuard();
      try { await win32().typeText(a.text, 6, g.ok); } catch (e) { throw g.explain(e); }
      return { typed: a.text.length };
    }
    case '/key': showOverlay(core.describe(route, a)); markActing(); await win32().pressKeys(a.keys); markActing(); return { pressed: a.keys };
    case '/hold': {
      showOverlay(core.describe(route, a)); markActing();
      if (a.action === 'release-all') return { released: win32().releaseAll() };
      win32().holdKeys(a.keys, a.action === 'down');
      clearTimeout(holdTimer);
      if (win32().heldCount()) holdTimer = setTimeout(() => { try { win32().releaseAll(); } catch {} }, HOLD_LIMIT_MS);
      return { held: win32().heldCount() };
    }
    case '/windows': {
      showOverlay(core.describe(route, a));
      const s = cfg(), list = displays().map((_, i) => spaceFor(i));
      return {
        windows: win32().listWindows().filter((w) => !isBridgeWindow(w)).map((w) => {
          const cx = w.bounds.x + w.bounds.width / 2, cy = w.bounds.y + w.bounds.height / 2;
          let di = list.findIndex((sp) => cx >= sp.ox && cx < sp.ox + sp.physW && cy >= sp.oy && cy < sp.oy + sp.physH);
          if (di < 0) di = 0;
          const hidden = core.hiddenInShots(w.process, s);
          return { title: hidden ? '(blocked app)' : w.title, process: w.process, focused: !!w.focused, minimized: w.minimized,
            blocked: !!core.appRefused(w.process, s), aria: own(w), display: di, bounds: core.rectToSpace(w.bounds, list[di]) };
        }),
      };
    }
    case '/focus': {
      showOverlay(core.describe(route, a));
      const w = findWindow(a.titleContains);
      if (!w) throw err(404, 'not_found', `No open window title contains "${a.titleContains}"`);
      markActing(800, true); // focusing may nudge the pointer
      const ok = win32().focus(w.hwnd);
      return { focused: ok, title: w.title, process: w.process };
    }
    case '/screenshot': { showOverlay(core.describe(route, a)); const shot = await capture(a); return shot; }
    case '/wait': showOverlay(core.describe(route, a)); return waitScreen(a);
    case '/find': showOverlay(core.describe(route, a)); return findText(a);
    case '/clipboard': {
      showOverlay(core.describe(route, a));
      if (a.action === 'write') { clipboard.writeText(a.text); return { written: a.text.length }; }
      const text = clipboard.readText();
      if (text) return { type: 'text', text: text.slice(0, 100000), truncated: text.length > 100000 };
      const img = clipboard.readImage();
      if (!img.isEmpty()) { const s = img.getSize(); const small = s.width > 1600 ? img.resize({ width: 1600 }) : img; return { type: 'image', format: 'png', image: small.toPNG().toString('base64'), width: small.getSize().width, height: small.getSize().height }; }
      return { type: 'empty' };
    }
    case '/open': showOverlay(core.describe(route, a)); markActing(1500); return openThing(a);
  }
  throw new Error('Unknown action');
}

async function runBatch(a, myGen) {
  const results = [];
  for (let i = 0; i < a.steps.length; i++) {
    const { route, args } = a.steps[i];
    if (myGen !== gen || !running) throw err(503, 'bridge_stopped', `Stopped at step ${i + 1}: the bridge was turned off`);
    if (paused) throw err(423, 'paused', `Stopped at step ${i + 1}: the user paused the bridge`);
    try {
      await waitForUser();
      if (route === '/sleep') { await sleep(args.ms); results.push({ step: i + 1, ok: true }); continue; }
      const r = refusal(route, args, safe(() => win32().foreground()));
      if (r) throw err(403, 'blocked_app', r);
      const body = await act(route, args);
      if (body && body.__thumb) delete body.__thumb;
      results.push({ step: i + 1, ok: true, ...body });
    } catch (e) {
      results.push({ step: i + 1, ok: false, error: e.kind || 'failed', message: e.message });
      if (a.stopOnError) return { completed: i, results, stoppedAt: i + 1 };
    }
  }
  return { completed: results.filter((r) => r.ok).length, results };
}

// ------------------------------------------------------------------ open an app or link
function startApps() {
  return new Promise((resolve) => execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', 'Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress'],
    { timeout: 15000, windowsHide: true, maxBuffer: 8 * 1048576 }, (e, out) => { try { const j = JSON.parse(out); resolve(Array.isArray(j) ? j : [j]); } catch { resolve([]); } }));
}
async function openThing(a) {
  if (a.url) { await shell.openExternal(a.url); return { opened: a.url }; }
  const apps = await startApps();
  const q = a.app.toLowerCase();
  const pick = apps.find((x) => String(x.Name).toLowerCase() === q) || apps.find((x) => String(x.Name).toLowerCase().startsWith(q)) || apps.find((x) => String(x.Name).toLowerCase().includes(q));
  if (!pick) throw err(404, 'not_found', `No app called "${a.app}" in the Start menu`);
  const id = String(pick.AppID);
  if (!/^[\w.!{}\\:/ ()\-~]{1,300}$/.test(id)) throw err(400, 'bad_app', 'That app can\'t be opened this way');
  const exeName = path.basename(id).toLowerCase();
  const refused = core.appRefused(exeName.endsWith('.exe') ? path.basename(id) : '', cfg());
  if (refused) throw err(403, 'blocked_app', refused);
  spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), ['shell:AppsFolder\\' + id], { detached: true, stdio: 'ignore' }).unref();
  return { opened: pick.Name };
}

// ------------------------------------------------------------------ screenshots
// One display, captured at full resolution, then cropped (region or window), scaled into
// screenshot space and encoded as JPEG. Blocked apps, notifications and Aria's Settings are
// painted black. The pointer is drawn as a ring. raw: return the full-resolution image instead.
async function grab(sp) {
  // Aria's own overlay, prompts, live view and setup guide go fully transparent for the moment
  // of capture: Electron's screen capture ignores Windows' exclude-from-capture flag.
  const veiled = [overlayWin, setupWin, approveWin, liveWin].filter((w) => w && !w.isDestroyed() && w.isVisible() && w.getOpacity() > 0);
  for (const w of veiled) w.setOpacity(0);
  if (veiled.length) await sleep(90);
  let sources;
  try {
    const maxW = Math.max(...displays().map((_, i) => spaceFor(i).physW)), maxH = Math.max(...displays().map((_, i) => spaceFor(i).physH));
    sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: maxW, height: maxH } });
  } finally { for (const w of veiled) if (!w.isDestroyed()) w.setOpacity(1); }
  const src = sources.find((s) => String(s.display_id) === String(sp.display.id)) || (sp.index === 0 ? sources[0] : null);
  if (!src || src.thumbnail.isEmpty()) throw err(500, 'capture_failed', 'Windows did not return a screen image');
  let img = src.thumbnail;
  const sz = img.getSize();
  if (sz.width !== sp.physW || sz.height !== sp.physH) img = img.resize({ width: sp.physW, height: sp.physH });
  return img;
}
function blackout(bmp, w, h, rects) {
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y)), x1 = Math.min(w, Math.ceil(r.x + r.width)), y1 = Math.min(h, Math.ceil(r.y + r.height));
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y++) { bmp.fill(0, (y * w + x0) * 4, (y * w + x1) * 4); for (let x = x0; x < x1; x++) bmp[(y * w + x) * 4 + 3] = 255; }
  }
}
// A ring with a dark outline, so the pointer shows on light and dark backgrounds.
function drawPointer(bmp, w, h, cx, cy) {
  const put = (x, y, v) => { if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; bmp[i] = v[2]; bmp[i + 1] = v[1]; bmp[i + 2] = v[0]; bmp[i + 3] = 255; };
  for (let dy = -10; dy <= 10; dy++) for (let dx = -10; dx <= 10; dx++) {
    const d = Math.hypot(dx, dy);
    if (d >= 6 && d <= 8) put(cx + dx, cy + dy, [184, 245, 208]);
    else if ((d > 8 && d <= 9.5) || (d > 4.5 && d < 6)) put(cx + dx, cy + dy, [11, 14, 17]);
  }
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) put(cx + dx, cy + dy, [11, 14, 17]);
}
async function capture(a = {}, opts = {}) {
  if (a.maxWidth) spaceWidth = a.maxWidth;
  const sp = spaceFor(a.display || 0);
  const quality = a.quality || cfg().quality;
  const img = await grab(sp);
  const s = cfg();
  const wins = win32().listWindows({ includeTool: s.hideNotifications });
  let rect = { x: 0, y: 0, width: sp.physW, height: sp.physH }; // display-relative physical
  let note = '', wholeBlocked = false, target = null;
  if (a.region) rect = core.regionToPhysical(a.region, sp);
  if (a.window) {
    target = wins.find((w) => !isBridgeWindow(w) && !w.tool && w.title.toLowerCase().includes(a.window.titleContains.toLowerCase()));
    if (!target) throw err(404, 'not_found', `No open window title contains "${a.window.titleContains}"`);
    if (target.minimized) throw err(409, 'minimized', `"${target.title}" is minimised. Focus it first.`);
    rect = core.clipToScreen(target.bounds, sp);
    if (!rect) throw err(409, 'off_screen', `"${target.title}" is not on display ${sp.index}`);
    if (core.hiddenInShots(target.process, s)) { wholeBlocked = true; note = `${target.process} is on the blocked apps list, so this image is black.`; }
  }
  const scale = opts.raw ? 1 : sp.ratio;
  const outW = Math.max(1, Math.round(rect.width / scale)), outH = Math.max(1, Math.round(rect.height / scale));
  let out = img.crop(rect);
  if (!opts.raw) out = out.resize({ width: outW, height: outH, quality: 'good' });
  const bmp = out.toBitmap();
  const ow = out.getSize().width, oh = out.getSize().height;
  // What to paint black, in output pixels.
  const toOut = (b) => ({ x: (b.x - sp.ox - rect.x) / scale, y: (b.y - sp.oy - rect.y) / scale, width: b.width / scale, height: b.height / scale });
  const isNotification = (w) => /^(New notification|Notification Center|Notifications)$/i.test(w.title) || (/ShellExperienceHost\.exe$/i.test(w.process) && /notification/i.test(w.title));
  const hide = wholeBlocked ? [{ b: { x: 0, y: 0, width: ow, height: oh }, why: target.process, direct: true }]
    : wins.filter((w) => !w.minimized && (core.hiddenInShots(w.process, s) || (own(w) && w.title === 'Aria Settings') || (s.hideNotifications && isNotification(w))))
      .map((w) => ({ b: toOut(w.bounds), why: own(w) ? 'Aria Settings' : isNotification(w) ? 'notifications' : w.process }));
  const masked = [];
  if (hide.length) { blackout(bmp, ow, oh, hide.map((h) => h.b)); for (const h of hide) masked.push(h.why); }
  // The pointer, drawn where it is (unless this image is all black).
  let pointer = null;
  try {
    const c = win32().cursor();
    pointer = { ...core.pointToSpace(c, sp), onThisDisplay: c.x >= sp.ox && c.x < sp.ox + sp.physW && c.y >= sp.oy && c.y < sp.oy + sp.physH };
    const under = win32().windowAt(c.x, c.y);
    if (under) pointer.window = { title: core.hiddenInShots(under.process, s) ? '(blocked app)' : under.title, process: under.process };
    if (a.cursor !== false && !wholeBlocked && pointer.onThisDisplay) drawPointer(bmp, ow, oh, Math.round((c.x - sp.ox - rect.x) / scale), Math.round((c.y - sp.oy - rect.y) / scale));
  } catch {}
  out = nativeImage.createFromBitmap(bmp, { width: ow, height: oh });
  if (!note && masked.length) note = `Blacked out: ${[...new Set(masked)].join(', ')}.`;
  if (opts.raw) return { img: out, rect, sp };
  const jpeg = out.toJPEG(quality);
  const thumb = 'data:image/jpeg;base64,' + out.resize({ width: 240 }).toJPEG(60).toString('base64');
  pushLive(out);
  return {
    image: jpeg.toString('base64'), format: 'jpeg', width: outW, height: outH, display: sp.index,
    x: Math.round(rect.x / sp.ratio), y: Math.round(rect.y / sp.ratio), // where this image sits in screenshot space
    space: { width: sp.width, height: sp.height }, scaleFactor: sp.scaleFactor, pointer,
    ...(wholeBlocked ? { blocked: true } : {}), ...(note ? { note } : {}), __thumb: thumb,
  };
}

// ------------------------------------------------------------------ wait for the screen
async function signature(a) {
  const sp = spaceFor(a.display || 0);
  const img = await grab(sp);
  const rect = a.region ? core.regionToPhysical(a.region, sp) : { x: 0, y: 0, width: sp.physW, height: sp.physH };
  const small = img.crop(rect).resize({ width: 64, height: 36, quality: 'good' }).toBitmap();
  const g = new Float32Array(64 * 36);
  for (let i = 0; i < g.length; i++) g[i] = small[i * 4] * 0.11 + small[i * 4 + 1] * 0.59 + small[i * 4 + 2] * 0.3;
  return g;
}
function diff(a, b) { let sum = 0, max = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); sum += d; if (d > max) max = d; } return { mean: sum / a.length, max }; }
async function waitScreen(a) {
  const t0 = Date.now();
  const first = await signature(a);
  let prev = first, stableSince = Date.now();
  while (Date.now() - t0 < a.timeoutMs) {
    if (!running || paused) throw err(running ? 423 : 503, running ? 'paused' : 'bridge_stopped', 'Stopped waiting');
    await sleep(250);
    const cur = await signature(a);
    if (a.until === 'change') {
      const d = diff(first, cur);
      if (d.mean > 1.5 || d.max > 40) return { changed: true, waitedMs: Date.now() - t0 };
    } else {
      const d = diff(prev, cur);
      if (d.mean > 0.6 || d.max > 20) stableSince = Date.now();
      else if (Date.now() - stableSince >= 700) return { stable: true, waitedMs: Date.now() - t0 };
    }
    prev = cur;
  }
  return a.until === 'change' ? { changed: false, timedOut: true, waitedMs: Date.now() - t0 } : { stable: false, timedOut: true, waitedMs: Date.now() - t0 };
}

// ------------------------------------------------------------------ find text (Windows' own OCR, on this PC)
const OCR_PS1 = `param([string]$Path)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($engine -eq $null) { '{"error":"no_ocr_language"}'; exit 0 }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$lines = foreach ($l in $result.Lines) { [pscustomobject]@{ text = $l.Text; words = @($l.Words | ForEach-Object { [pscustomobject]@{ t = $_.Text; x = $_.BoundingRect.X; y = $_.BoundingRect.Y; w = $_.BoundingRect.Width; h = $_.BoundingRect.Height } }) } }
$stream.Dispose()
@{ lines = @($lines) } | ConvertTo-Json -Depth 5 -Compress
`;
let ocrScript = null;
function ocr(png) {
  if (!ocrScript) { ocrScript = path.join(os.tmpdir(), 'aria-bridge-ocr.ps1'); fs.writeFileSync(ocrScript, OCR_PS1, 'utf8'); }
  const file = path.join(os.tmpdir(), `aria-ocr-${crypto.randomBytes(6).toString('hex')}.png`);
  fs.writeFileSync(file, png);
  return new Promise((resolve, reject) => execFile(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ocrScript, '-Path', file],
    { timeout: 30000, windowsHide: true, maxBuffer: 16 * 1048576 }, (e, out) => {
      try { fs.unlinkSync(file); } catch {}
      if (e) return reject(err(500, 'ocr_failed', 'Windows text recognition failed'));
      try { const j = JSON.parse(out); if (j.error) return reject(err(500, 'ocr_unavailable', 'No text recognition language is installed in Windows')); resolve(j.lines || []); }
      catch { reject(err(500, 'ocr_failed', 'Windows text recognition returned nothing readable')); }
    }));
}
async function findText(a) {
  const { img, rect, sp } = await capture({ display: a.display, region: a.region, cursor: false }, { raw: true });
  const lines = await ocr(img.toPNG());
  // Image pixels are physical pixels inside rect; convert to screenshot pixels.
  const box = (x, y, w, h) => {
    const bx = Math.round((rect.x + x) / sp.ratio), by = Math.round((rect.y + y) / sp.ratio), bw = Math.round(w / sp.ratio), bh = Math.round(h / sp.ratio);
    return { x: bx, y: by, width: bw, height: bh, center: { x: Math.round(bx + bw / 2), y: Math.round(by + bh / 2) } };
  };
  const span = (ws) => { const x0 = Math.min(...ws.map((w) => w.x)), y0 = Math.min(...ws.map((w) => w.y)); return box(x0, y0, Math.max(...ws.map((w) => w.x + w.w)) - x0, Math.max(...ws.map((w) => w.y + w.h)) - y0); };
  if (!a.text) return { display: sp.index, lines: lines.slice(0, 300).map((l) => ({ text: l.text, ...span(l.words || []) })) };
  const q = a.text.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = [];
  for (const l of lines) {
    const ws = l.words || [];
    for (let i = 0; i + q.length <= ws.length; i++) {
      const ok = q.every((t, j) => (j === q.length - 1 || j === 0 ? ws[i + j].t.toLowerCase().includes(t) : ws[i + j].t.toLowerCase() === t));
      if (ok) matches.push({ text: ws.slice(i, i + q.length).map((w) => w.t).join(' '), line: l.text, ...span(ws.slice(i, i + q.length)) });
    }
  }
  return { display: sp.index, query: a.text, found: matches.length, matches: matches.slice(0, 50) };
}

// ------------------------------------------------------------------ approval
let approvalSeq = 0;
function approve(route, a, summary, from, risk) {
  const s = cfg();
  const kinds = kindsOf(route, a);
  const mode = risk ? 'ask' : core.modeFor(s.kinds, routesOf(route, a));
  if (mode === 'always') return Promise.resolve(verdictAllow('allowed (no prompt)'));
  if (mode === 'session' && kinds.every((k) => sessionKinds.has(k))) return Promise.resolve(verdictAllow('allowed (approved earlier this session)'));
  try { if (W) W.releaseAll(); } catch {} // never leave keys held while you're being asked
  return new Promise((resolve) => {
    const id = ++approvalSeq;
    const timer = setTimeout(() => finish('timeout'), APPROVAL_MS);
    function finish(v) {
      if (!pending.has(id)) return;
      clearTimeout(timer); pending.delete(id);
      ignoreInputUntil = Date.now() + 1500; // your click on the prompt isn't "taking over"
      unregisterAnswerKeys();
      if (v === 'allow' && mode === 'session') kinds.forEach((k) => sessionKinds.add(k));
      if (approveWin && !approveWin.isDestroyed()) approveWin.hide();
      resolve(v === 'allow' ? verdictAllow(risk ? 'approved (risky)' : 'approved') : v);
    }
    pending.set(id, { resolve: finish, timer });
    registerAnswerKeys(id);
    showApproval({ id, summary, detail: core.preview(route, a), from, mode, risk, kinds, endsAt: Date.now() + APPROVAL_MS, sound: s.promptSound });
  });
}
// An "allow" verdict that also says how it was allowed, for the log. Anything else is a reason string.
const verdictAllow = (how) => ({ allow: true, how });

// While a prompt is open: Ctrl+Alt+Y allows, Ctrl+Alt+N denies. The bridge refuses to press these.
function registerAnswerKeys(id) {
  const answer = (allow) => { const p = pending.get(id); if (p) p.resolve(allow ? 'allow' : 'deny'); };
  try { globalShortcut.register(ALLOW_KEY, () => answer(true)); } catch {}
  try { globalShortcut.register(DENY_KEY, () => answer(false)); } catch {}
}
function unregisterAnswerKeys() { try { globalShortcut.unregister(ALLOW_KEY); globalShortcut.unregister(DENY_KEY); } catch {} }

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
  const width = 420, height = 196 + (data.detail ? 34 : 0) + (data.risk ? 40 : 0);
  if (!approveWin || approveWin.isDestroyed()) {
    // Not focusable: a keystroke from the bridge can never land on Allow.
    approveWin = bridgeWindow({ width, height, focusable: false, alwaysOnTop: true, title: 'Aria approval' }, 'approve');
    approveWin.setAlwaysOnTop(true, 'screen-saver');
    hideFromCapture(approveWin);
    approveWin.on('closed', () => { approveWin = null; for (const [, p] of pending) p.resolve('deny'); });
    approveWin.webContents.once('did-finish-load', () => { if (approveWin) { approveWin.webContents.send('aria:bridge-approval', approvalData); approveWin.showInactive(); } });
  } else {
    approveWin.webContents.send('aria:bridge-approval', data);
    approveWin.showInactive();
  }
  const center = cfg().promptPosition === 'center';
  approveWin.setBounds({
    x: center ? Math.round(workArea.x + (workArea.width - width) / 2) : workArea.x + workArea.width - width - 16,
    y: center ? Math.round(workArea.y + (workArea.height - height) / 2) : workArea.y + workArea.height - height - 16, width, height,
  });
}

// ------------------------------------------------------------------ "Aria is using your computer" overlay
// Shown on the display Aria is acting on. ripple: a physical point to mark a click.
function showOverlay(summary, o = {}) {
  const d = o.display || screen.getPrimaryDisplay();
  if (summary) { recent.unshift(summary); recent = recent.slice(0, 3); }
  const ripple = o.ripple ? (() => { const p = screen.screenToDipPoint(o.ripple); return { x: p.x - d.bounds.x, y: p.y - d.bounds.y }; })() : null;
  const payload = { on: true, recent, paused, ripple, waiting: false };
  if (!overlayWin || overlayWin.isDestroyed()) {
    overlayWin = bridgeWindow({ ...d.bounds, focusable: false, alwaysOnTop: true, title: 'Aria activity', enableLargerThanScreen: true }, 'overlay');
    overlayWin.setAlwaysOnTop(true, 'screen-saver');
    hideFromCapture(overlayWin);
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
    ow.webContents.once('did-finish-load', () => { if (!ow.isDestroyed()) { ow.webContents.send('aria:bridge-overlay', payload); ow.showInactive(); } });
  } else {
    if (JSON.stringify(overlayWin.getBounds()) !== JSON.stringify(d.bounds)) overlayWin.setBounds(d.bounds);
    overlayWin.webContents.send('aria:bridge-overlay', payload);
    if (!overlayWin.isVisible()) overlayWin.showInactive();
  }
  clearTimeout(overlayTimer);
  if (!o.sticky && !paused) overlayTimer = setTimeout(() => hideOverlay(false), OVERLAY_IDLE_MS);
}
function hideOverlay(now) {
  clearTimeout(overlayTimer);
  const ow = overlayWin;
  if (!ow || ow.isDestroyed()) return;
  if (now) { ow.destroy(); return; }
  if (paused) return;
  ow.webContents.send('aria:bridge-overlay', { on: false });
  overlayTimer = setTimeout(() => { if (!ow.isDestroyed()) ow.hide(); }, 400);
}

// ------------------------------------------------------------------ live "Aria's view"
let liveData = null;
function pushLive(img) {
  if (!cfg().liveView || !running) return;
  liveData = { image: 'data:image/jpeg;base64,' + img.resize({ width: 480 }).toJPEG(70).toString('base64'), at: Date.now() };
  if (!liveWin || liveWin.isDestroyed()) {
    const { workArea } = screen.getPrimaryDisplay();
    liveWin = bridgeWindow({ width: 340, height: 230, x: workArea.x + 16, y: workArea.y + workArea.height - 246, focusable: false, alwaysOnTop: true, title: "Aria's view", movable: true }, 'live');
    liveWin.setAlwaysOnTop(true, 'floating');
    hideFromCapture(liveWin);
    liveWin.on('closed', () => { liveWin = null; });
    liveWin.webContents.once('did-finish-load', () => { if (liveWin) { liveWin.webContents.send('aria:bridge-live', liveData); liveWin.showInactive(); } });
  } else {
    liveWin.webContents.send('aria:bridge-live', liveData);
    if (!liveWin.isVisible()) liveWin.showInactive();
  }
}

// ------------------------------------------------------------------ onboarding / setup guide
const SETUP_MESSAGE = (address) => [
  'Hi Aria! I turned on the GUI Bridge in Aria Desktop, so you can see my screen and click or type on my Windows PC. I approve each action on my side.',
  '',
  `Bridge address: ${address}`,
  'Auth: an "Authorization: Bearer <token>" header on every request. I will give you the token separately, it is not in this message.',
  '',
  'Please:',
  '1. Make sure your VM is on my Tailscale network and can reach that address.',
  '2. Call GET /health with the token, then GET /manifest, and tell me what /health returns.',
  '',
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
// First launch after the installer put Tailscale on this PC: guide the user through signing in.
async function onboardAfterInstall() {
  await detectTailscale();
  if (tailscale.installed && !tailscale.ip) maybeShowSetup(true);
}

// ------------------------------------------------------------------ connection test
// Asks the bridge itself over the Tailscale address. No token is sent, so a working bridge answers 401.
function selfTest() {
  return new Promise((resolve) => {
    if (!running) return resolve({ ok: false, message: 'The bridge is off, so there is nothing to test.' });
    const t0 = Date.now();
    const req = http.get({ host: boundIp, port: cfg().port, path: '/health', timeout: 4000 }, (res) => {
      res.resume();
      const ms = Date.now() - t0;
      if (res.statusCode === 401) resolve({ ok: true, message: `Reachable at ${boundIp}:${cfg().port} in ${ms} ms, and it refuses requests without the token.` });
      else resolve({ ok: false, message: `The bridge answered with HTTP ${res.statusCode}, which is unexpected.` });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve({ ok: false, message: e.message === 'timeout' ? 'No answer within 4 seconds. Is a firewall blocking the port?' : `Could not connect (${e.code || e.message}).` }));
  });
}

// ------------------------------------------------------------------ install Tailscale from Settings
function installTailscaleFromSettings() {
  if (tsJob) return status();
  const ac = new AbortController();
  tsJob = { ac, view: { phase: 'download', got: 0, total: 0 } };
  changed();
  tailscaleSetup.install({ signal: ac.signal, onStep: (d) => { if (tsJob) { tsJob.view = d; changed(); } } }).then(async (r) => {
    tsJob = null;
    await detectTailscale();
    audit('/tailscale', 'Install Tailscale from Settings', r.result);
    const sw = ctx.getSettingsWin();
    if (sw && !sw.isDestroyed()) sw.webContents.send('aria:bridge-ts-result', r);
    if (r.result === 'installed') maybeShowSetup(true);
    changed();
  });
  return status();
}

async function action(name, arg) {
  switch (name) {
    case 'regenerate': regenerate(); return status();
    case 'stop': kill(); return status();
    case 'pause': return setPaused(true);
    case 'resume': return setPaused(false);
    case 'recheck': if (cfg().enabled && !running) await start(); else await detectTailscale(); changed(); return status();
    case 'download-tailscale': shell.openExternal('https://tailscale.com/download/windows'); return status();
    case 'install-tailscale': return installTailscaleFromSettings();
    case 'cancel-tailscale': if (tsJob) tsJob.ac.abort(); return status();
    case 'open-tailscale': {
      const ipn = tailscale.exe && path.join(path.dirname(tailscale.exe), 'tailscale-ipn.exe');
      if (ipn && fs.existsSync(ipn)) shell.openPath(ipn); else shell.openExternal('https://login.tailscale.com/admin/machines');
      return status();
    }
    case 'turn-on': return setEnabled(true);
    case 'copy-token': if (revealToken) clipboard.writeText(revealToken); return status();
    case 'copy-address': { const s = status(); if (s.address) clipboard.writeText(s.address); return status(); }
    case 'send-setup': {
      const s = status();
      if (!s.address) return status();
      ctx.insertIntoChat(SETUP_MESSAGE(s.address)); // goes into the message box; the user reviews and sends it
      return status();
    }
    case 'teach': ctx.insertIntoChat(facts.setupMessage(app.getVersion(), status().address, true)); return status();
    case 'setup': maybeShowSetup(true); return status();
    case 'hide-setup': save({ hideSetup: !!arg }); changed(); return status();
    case 'open-log': {
      if (!fs.existsSync(logFile())) fs.writeFileSync(logFile(), '');
      shell.openPath(logFile());
      return status();
    }
    case 'history': return { ...status(), history: history() };
    case 'clear-history': clearHistory(); audit('/history', 'Activity history cleared', 'ok'); return { ...status(), history: history() };
    case 'self-test': return { ...status(), test: await selfTest() };
    case 'test-shot': {
      const shot = await capture({ maxWidth: 1600 });
      audit('/screenshot', 'Test screenshot from Settings', 'local', null, null, shot.__thumb);
      return { ...status(), preview: 'data:image/jpeg;base64,' + shot.image, previewSize: `${shot.width} × ${shot.height}`, previewNote: shot.note || '' };
    }
  }
  return status();
}

const SETTABLE = ['port', 'kinds', 'appMode', 'blocked', 'allowed', 'quality', 'hideSetup', 'riskyAlwaysAsk', 'takeoverPause', 'takeoverSecs', 'hideNotifications', 'tokenDays', 'promptPosition', 'promptSound', 'liveView', 'summary'];
async function set(patch) {
  if (!patch || typeof patch !== 'object') return status();
  const before = cfg();
  if ('enabled' in patch) return setEnabled(!!patch.enabled);
  const allowed = {};
  for (const k of SETTABLE) if (k in patch) allowed[k] = patch[k];
  if (typeof patch.preset === 'string' && core.PRESETS[patch.preset]) allowed.kinds = { ...core.PRESETS[patch.preset] };
  if (allowed.kinds) allowed.kinds = { ...before.kinds, ...allowed.kinds };
  save(allowed);
  if (JSON.stringify(cfg().kinds) !== JSON.stringify(before.kinds)) sessionKinds.clear();
  if (!cfg().liveView && liveWin && !liveWin.isDestroyed()) liveWin.destroy();
  if (cfg().port !== before.port) {
    if (running) { stop('off'); await start(); }
    else if (cfg().enabled) await start(); // e.g. the old port was taken
  }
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
  const fromLive = (e) => liveWin && !liveWin.isDestroyed() && e.sender === liveWin.webContents;
  const SETUP_ACTIONS = new Set(['recheck', 'download-tailscale', 'install-tailscale', 'cancel-tailscale', 'open-tailscale', 'copy-token', 'copy-address', 'send-setup', 'hide-setup', 'stop', 'turn-on']);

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
  ipcMain.on('aria:bridge-pause', (e, p) => { if (fromOverlay(e)) setPaused(!!p); });
  ipcMain.on('aria:bridge-live-close', (e) => { if (fromLive(e)) { save({ liveView: false }); liveWin.destroy(); changed(); } });
  ipcMain.handle('aria:bridge-live-data', (e) => (fromLive(e) ? liveData : null));

  if (cfg().enabled) start();
  else detectTailscale().then(() => changed());
}

// Working right now, or asked something lately: Aria's page must stay loaded.
const isBusy = () => pending.size > 0 || queued > 0 || Date.now() - lastActionAt < 120000;
// Hidden helper windows are closed after a minute of quiet; they reopen when needed.
setInterval(() => {
  if (isBusy()) return;
  if (approveWin && !approveWin.isDestroyed() && !approveWin.isVisible()) approveWin.destroy();
  if (overlayWin && !overlayWin.isDestroyed() && !overlayWin.isVisible() && !paused) overlayWin.destroy();
}, 60000).unref();

module.exports = {
  init, isBusy, start, stop, kill, status, setEnabled, set, action, setPaused, registerKill, onboardAfterInstall,
  isRunning: () => running, isPaused: () => paused, KILL_KEY, detectTailscale: () => detectTailscale(),
};
