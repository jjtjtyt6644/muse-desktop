'use strict';
// GUI Bridge: the pure parts (no Electron, no Win32), so they can be unit-tested.
const crypto = require('crypto');

const DEFAULT_PORT = 47800;
const DEFAULT_MAX_WIDTH = 1600;
const APPROVAL_MODES = ['ask', 'session', 'always'];
// What kind of permission each action needs. Each kind has its own approval mode.
const KINDS = ['look', 'pointer', 'keyboard', 'clipboard', 'open'];
const KIND_OF = {
  '/screenshot': 'look', '/windows': 'look', '/wait': 'look', '/find': 'look',
  '/click': 'pointer', '/move': 'pointer', '/scroll': 'pointer', '/drag': 'pointer', '/focus': 'pointer',
  '/type': 'keyboard', '/key': 'keyboard', '/hold': 'keyboard',
  '/clipboard': 'clipboard', '/open': 'open',
};
const PRESETS = {
  supervised: { look: 'ask', pointer: 'ask', keyboard: 'ask', clipboard: 'ask', open: 'ask' },
  together: { look: 'always', pointer: 'session', keyboard: 'ask', clipboard: 'ask', open: 'ask' },
  handsoff: { look: 'always', pointer: 'always', keyboard: 'always', clipboard: 'always', open: 'always' },
};
const DEFAULT_BLOCKED = ['1Password.exe', 'Bitwarden.exe', 'KeePass.exe', 'KeePassXC.exe'];
const DEFAULTS = {
  enabled: false, port: DEFAULT_PORT, approval: 'ask', kinds: { ...PRESETS.supervised },
  appMode: 'block', blocked: DEFAULT_BLOCKED, allowed: [], quality: 70,
  connectedOnce: false, hideSetup: false,
  riskyAlwaysAsk: true, takeoverPause: true, takeoverSecs: 4, hideNotifications: true,
  tokenDays: 0, tokenLastUsed: '', promptPosition: 'corner', promptSound: true,
  liveView: false, summary: true,
};

// ---------------------------------------------------------------- settings
const EXE = /^[\w .()+-]{1,80}\.exe$/i;
const exeList = (v) => [...new Set(v.filter((b) => typeof b === 'string' && EXE.test(b.trim())).map((b) => b.trim()))].slice(0, 50);
function cleanSettings(raw) {
  const s = { ...DEFAULTS, kinds: { ...DEFAULTS.kinds }, blocked: DEFAULTS.blocked.slice(), allowed: [] };
  if (!raw || typeof raw !== 'object') return s;
  const bool = (k) => { if (typeof raw[k] === 'boolean') s[k] = raw[k]; };
  ['enabled', 'connectedOnce', 'hideSetup', 'riskyAlwaysAsk', 'takeoverPause', 'hideNotifications', 'promptSound', 'liveView', 'summary'].forEach(bool);
  if (Number.isInteger(raw.port) && raw.port >= 1024 && raw.port <= 65535) s.port = raw.port;
  if (APPROVAL_MODES.includes(raw.approval)) s.approval = raw.approval;
  // Older settings had one mode for everything: carry it over to every kind.
  if (raw.kinds && typeof raw.kinds === 'object') { for (const k of KINDS) if (APPROVAL_MODES.includes(raw.kinds[k])) s.kinds[k] = raw.kinds[k]; }
  else if (APPROVAL_MODES.includes(raw.approval)) for (const k of KINDS) s.kinds[k] = raw.approval;
  if (['block', 'allow'].includes(raw.appMode)) s.appMode = raw.appMode;
  if (Array.isArray(raw.blocked)) s.blocked = exeList(raw.blocked);
  if (Array.isArray(raw.allowed)) s.allowed = exeList(raw.allowed);
  if (Number.isInteger(raw.quality) && raw.quality >= 30 && raw.quality <= 95) s.quality = raw.quality;
  if (Number.isInteger(raw.takeoverSecs) && raw.takeoverSecs >= 2 && raw.takeoverSecs <= 30) s.takeoverSecs = raw.takeoverSecs;
  if ([0, 7, 30].includes(raw.tokenDays)) s.tokenDays = raw.tokenDays;
  if (typeof raw.tokenLastUsed === 'string' && raw.tokenLastUsed.length <= 40) s.tokenLastUsed = raw.tokenLastUsed;
  if (['corner', 'center'].includes(raw.promptPosition)) s.promptPosition = raw.promptPosition;
  return s;
}
const isBlocked = (proc, blocked) => !!proc && blocked.some((b) => b.toLowerCase() === String(proc).toLowerCase());
// Which preset the current kinds match, or 'custom'.
function presetOf(kinds) {
  for (const [name, p] of Object.entries(PRESETS)) if (KINDS.every((k) => p[k] === kinds[k])) return name;
  return 'custom';
}
// Block mode: listed apps are off limits. Allow mode: only listed apps may be controlled.
function appRefused(proc, s) {
  if (!proc) return '';
  if (s.appMode === 'allow') return isBlocked(proc, s.allowed) ? '' : `${proc} is not on your allowed apps list`;
  return isBlocked(proc, s.blocked) ? `${proc} is on your blocked apps list` : '';
}
// In screenshots, allow mode hides nothing extra (Aria needs to see the screen to find allowed apps);
// block mode blacks out the blocked apps.
const hiddenInShots = (proc, s) => isBlocked(proc, s.blocked);

// ---------------------------------------------------------------- token
// The token is shown once; only its SHA-256 is stored, compared in constant time.
const newToken = () => crypto.randomBytes(32).toString('base64url');
const hashToken = (t) => crypto.createHash('sha256').update(String(t), 'utf8').digest('hex');
function checkAuth(header, storedHash) {
  if (!storedHash || typeof header !== 'string') return false;
  const m = /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header.trim());
  if (!m) return false;
  const a = Buffer.from(hashToken(m[1]), 'hex'), b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function tokenExpired(created, days, now = Date.now()) {
  if (!days || !created) return false;
  const t = Date.parse(created);
  return Number.isFinite(t) && now - t > days * 86400e3;
}

// ---------------------------------------------------------------- network
// Tailscale hands out addresses from 100.64.0.0/10 (CGNAT range).
function isTailscaleIp(ip) {
  const m = /^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(String(ip || ''));
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 100 && b >= 64 && b <= 127;
}
function findTailscaleIp(ifaces) {
  let fallback = null;
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const a of list || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && isTailscaleIp(a.address)) {
        if (/tailscale/i.test(name)) return a.address;
        fallback = fallback || a.address;
      }
    }
  }
  return fallback;
}

// ---------------------------------------------------------------- coordinates
// Clients work in "screenshot pixels": one display, scaled so it is at most maxWidth wide.
// The bridge turns those into physical screen pixels:
//   physical = origin + screenshot * (physicalWidth / spaceWidth)
// where physicalWidth = display width in DIPs * Windows scale factor (100%, 125%, 150%...)
// and origin is where that display sits on the virtual desktop (0,0 for the primary).
function screenSpace(display, maxWidth = DEFAULT_MAX_WIDTH) {
  const sf = display.scaleFactor || 1;
  const ph = display.physical;
  const physW = ph ? ph.width : Math.round(display.size.width * sf), physH = ph ? ph.height : Math.round(display.size.height * sf);
  const width = Math.max(1, Math.min(Math.round(maxWidth), physW));
  const ratio = physW / width; // physical pixels per screenshot pixel
  return { width, height: Math.round(physH / ratio), ratio, physW, physH, scaleFactor: sf, ox: ph ? ph.x : 0, oy: ph ? ph.y : 0 };
}
function toPhysical(x, y, space) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('x and y must be numbers');
  if (x < 0 || y < 0 || x > space.width || y > space.height) throw new Error(`(${x}, ${y}) is outside the screen (${space.width}x${space.height} screenshot pixels)`);
  return {
    x: space.ox + Math.min(space.physW - 1, Math.round(x * space.ratio)),
    y: space.oy + Math.min(space.physH - 1, Math.round(y * space.ratio)),
  };
}
// Physical rect (virtual desktop) -> screenshot pixels on this display.
function rectToSpace(r, space) {
  return { x: Math.round((r.x - space.ox) / space.ratio), y: Math.round((r.y - space.oy) / space.ratio), width: Math.round(r.width / space.ratio), height: Math.round(r.height / space.ratio) };
}
const pointToSpace = (p, space) => ({ x: Math.round((p.x - space.ox) / space.ratio), y: Math.round((p.y - space.oy) / space.ratio) });
// A region in screenshot pixels -> physical rect relative to the display, clipped to it.
function regionToPhysical(r, space) {
  const x0 = Math.max(0, Math.round(r.x * space.ratio)), y0 = Math.max(0, Math.round(r.y * space.ratio));
  const x1 = Math.min(space.physW, Math.round((r.x + r.w) * space.ratio)), y1 = Math.min(space.physH, Math.round((r.y + r.h) * space.ratio));
  if (x1 - x0 < 1 || y1 - y0 < 1) throw new Error('The region is empty or off screen');
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
// A physical (virtual desktop) rect -> display-relative rect clipped to the display, or null.
function clipToScreen(r, space) {
  const x0 = Math.max(0, r.x - space.ox), y0 = Math.max(0, r.y - space.oy);
  const x1 = Math.min(space.physW, r.x - space.ox + r.width), y1 = Math.min(space.physH, r.y - space.oy + r.height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

// ---------------------------------------------------------------- rate limits
class RateLimiter {
  constructor(limits) { this.limits = limits; this.hits = {}; }
  // Returns 0 if allowed, or how many ms until the next slot frees up.
  take(bucket, now = Date.now()) {
    const max = this.limits[bucket];
    const list = (this.hits[bucket] = (this.hits[bucket] || []).filter((t) => now - t < 1000));
    if (list.length >= max) return 1000 - (now - list[0]);
    list.push(now);
    return 0;
  }
}

// ---------------------------------------------------------------- risky actions
// These always get a prompt (unless the user turns that off), even in "Don't ask" mode.
const TERMINALS = ['WindowsTerminal.exe', 'cmd.exe', 'powershell.exe', 'pwsh.exe', 'conhost.exe', 'OpenConsole.exe', 'wsl.exe', 'bash.exe', 'mintty.exe', 'Taskmgr.exe', 'regedit.exe', 'mmc.exe'];
const isTerminal = (proc) => isBlocked(proc, TERMINALS);
const COMMANDY = /(^|[\s;&|`])(powershell|pwsh|cmd(\.exe)?\s+\/[ck]|iex|invoke-expression|invoke-webrequest|start-process|set-executionpolicy|remove-item|rm\s+-[rf]+|rmdir\s+\/s|del\s+\/[fsq]|format\s+[a-z]:|reg\s+(add|delete)|bcdedit|diskpart|shutdown|net\s+(user|localgroup)|schtasks|wmic|certutil|bitsadmin|mshta|rundll32|regsvr32|curl\s[^\n]*\|\s*(sh|bash|iex)|sudo\s)/i;
// Returns a plain-words reason, or '' when nothing looks risky.
function riskOf(route, a, fgProcess) {
  if (route === '/type') {
    if (isTerminal(fgProcess)) return `Typing into ${fgProcess}`;
    if (COMMANDY.test(a.text)) return 'The text looks like a system command';
  }
  if (route === '/key' || route === '/hold') {
    const k = a.keys;
    const has = (n) => k.includes(n);
    if (has('win') || has('meta') || has('cmd')) return 'Uses the Windows key';
    if (has('alt') && has('f4')) return 'Closes the window in front';
    if (has('ctrl') && has('shift') && (has('esc') || has('escape'))) return 'Opens Task Manager';
    if (has('ctrl') && has('alt') && (has('del') || has('delete'))) return 'Ctrl+Alt+Del';
    if ((has('enter') || has('return')) && isTerminal(fgProcess)) return `Presses Enter in ${fgProcess}`;
  }
  if (route === '/open') {
    const what = String(a.app || a.url || '');
    if (/\b(cmd|command\s*prompt|powershell|pwsh|terminal|regedit|registry|task\s*manager|taskmgr|control\s*panel|mmc|diskpart)\b/i.test(what)) return 'Opens a system tool';
  }
  return '';
}
// Combos the bridge may never press: they answer the approval prompt.
const RESERVED_COMBOS = [['ctrl', 'alt', 'y'], ['ctrl', 'alt', 'n'], ['ctrl', 'alt', 'shift', 'b']];
function reservedCombo(keys) {
  const set = new Set(keys.map((k) => (k === 'control' ? 'ctrl' : k)));
  return RESERVED_COMBOS.some((c) => c.every((k) => set.has(k)));
}

// ---------------------------------------------------------------- requests
const ROUTES = {
  '/health': 'GET', '/screenshot': 'POST', '/click': 'POST', '/move': 'POST', '/type': 'POST',
  '/key': 'POST', '/scroll': 'POST', '/windows': 'POST', '/focus': 'POST',
  '/batch': 'POST', '/wait': 'POST', '/find': 'POST', '/drag': 'POST', '/hold': 'POST',
  '/clipboard': 'POST', '/open': 'POST',
};
const BATCHABLE = ['/click', '/move', '/scroll', '/type', '/key', '/focus', '/drag', '/hold', '/screenshot', '/sleep'];
const num = (v, name) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${name} must be a number`); return v; };
const displayOf = (b) => { if (b.display == null) return 0; const d = num(b.display, 'display'); if (!Number.isInteger(d) || d < 0 || d > 8) throw new Error('display must be 0 (primary) to 8'); return d; };
const keysOf = (b) => {
  if (!Array.isArray(b.keys) || !b.keys.length || b.keys.length > 6 || !b.keys.every((k) => typeof k === 'string' && k.length <= 20)) throw new Error('keys must be a list of 1 to 6 key names, like ["ctrl","s"]');
  const keys = b.keys.map((k) => k.trim().toLowerCase());
  if (reservedCombo(keys)) throw new Error('That key combination is reserved for the user (it answers approval prompts or stops the bridge)');
  return keys;
};
const regionOf = (r) => {
  const o = { x: num(r.x, 'region.x'), y: num(r.y, 'region.y'), w: num(r.w, 'region.w'), h: num(r.h, 'region.h') };
  if (o.w <= 0 || o.h <= 0) throw new Error('region.w and region.h must be positive');
  return o;
};
function validate(route, b) {
  b = b && typeof b === 'object' ? b : {};
  switch (route) {
    case '/click': {
      const button = b.button == null ? 'left' : b.button;
      if (!['left', 'right', 'middle'].includes(button)) throw new Error('button must be left, right or middle');
      return { x: num(b.x, 'x'), y: num(b.y, 'y'), button, double: !!b.double, display: displayOf(b) };
    }
    case '/move': return { x: num(b.x, 'x'), y: num(b.y, 'y'), display: displayOf(b) };
    case '/scroll': return { x: num(b.x, 'x'), y: num(b.y, 'y'), deltaY: b.deltaY == null ? 0 : num(b.deltaY, 'deltaY'), deltaX: b.deltaX == null ? 0 : num(b.deltaX, 'deltaX'), display: displayOf(b) };
    case '/drag': {
      if (!b.from || !b.to) throw new Error('drag needs from: {x, y} and to: {x, y}');
      const button = b.button == null ? 'left' : b.button;
      if (!['left', 'right', 'middle'].includes(button)) throw new Error('button must be left, right or middle');
      const ms = b.durationMs == null ? 300 : num(b.durationMs, 'durationMs');
      if (ms < 0 || ms > 5000) throw new Error('durationMs must be 0 to 5000');
      return { from: { x: num(b.from.x, 'from.x'), y: num(b.from.y, 'from.y') }, to: { x: num(b.to.x, 'to.x'), y: num(b.to.y, 'to.y') }, button, durationMs: ms, display: displayOf(b) };
    }
    case '/type':
      if (typeof b.text !== 'string' || !b.text.length) throw new Error('text must be a non-empty string');
      if (b.text.length > 5000) throw new Error('text is limited to 5000 characters per request');
      return { text: b.text };
    case '/key': return { keys: keysOf(b) };
    case '/hold': {
      if (!['down', 'up', 'release-all'].includes(b.action)) throw new Error('action must be down, up or release-all');
      return b.action === 'release-all' ? { action: 'release-all', keys: [] } : { action: b.action, keys: keysOf(b) };
    }
    case '/focus':
      if (typeof b.titleContains !== 'string' || !b.titleContains.trim() || b.titleContains.length > 200) throw new Error('titleContains must be a non-empty string');
      return { titleContains: b.titleContains.trim() };
    case '/screenshot': {
      const o = { display: displayOf(b), cursor: b.cursor !== false };
      if (b.quality != null) { o.quality = Math.round(num(b.quality, 'quality')); if (o.quality < 30 || o.quality > 95) throw new Error('quality must be 30 to 95'); }
      if (b.maxWidth != null) { o.maxWidth = Math.round(num(b.maxWidth, 'maxWidth')); if (o.maxWidth < 320 || o.maxWidth > 3840) throw new Error('maxWidth must be 320 to 3840'); }
      if (b.region != null) o.region = regionOf(b.region);
      if (b.window != null) {
        if (typeof b.window !== 'object' || typeof b.window.titleContains !== 'string' || !b.window.titleContains.trim()) throw new Error('window must be { "titleContains": "..." }');
        o.window = { titleContains: b.window.titleContains.trim().slice(0, 200) };
      }
      if (o.region && o.window) throw new Error('Pass region or window, not both');
      return o;
    }
    case '/wait': {
      const until = b.until == null ? 'change' : b.until;
      if (!['change', 'stable'].includes(until)) throw new Error('until must be "change" or "stable"');
      const timeoutMs = b.timeoutMs == null ? 5000 : num(b.timeoutMs, 'timeoutMs');
      if (timeoutMs < 200 || timeoutMs > 15000) throw new Error('timeoutMs must be 200 to 15000');
      const o = { until, timeoutMs, display: displayOf(b) };
      if (b.region != null) o.region = regionOf(b.region);
      return o;
    }
    case '/find': {
      if (b.text != null && (typeof b.text !== 'string' || !b.text.trim() || b.text.length > 200)) throw new Error('text must be a non-empty string (or leave it out to get all text)');
      const o = { text: b.text == null ? null : b.text.trim(), display: displayOf(b) };
      if (b.region != null) o.region = regionOf(b.region);
      return o;
    }
    case '/clipboard':
      if (b.action === 'read') return { action: 'read' };
      if (b.action === 'write') {
        if (typeof b.text !== 'string' || b.text.length > 100000) throw new Error('write needs text (up to 100000 characters)');
        return { action: 'write', text: b.text };
      }
      throw new Error('action must be "read" or "write"');
    case '/open': {
      const keys = ['app', 'url'].filter((k) => b[k] != null);
      if (keys.length !== 1) throw new Error('Pass exactly one of app or url');
      if (b.url != null) {
        let u; try { u = new URL(String(b.url)); } catch { throw new Error('url is not a valid address'); }
        if (!['http:', 'https:', 'mailto:'].includes(u.protocol)) throw new Error('Only http, https and mailto links can be opened');
        return { url: u.href };
      }
      if (typeof b.app !== 'string' || !/^[\w .+'&()-]{2,80}$/.test(b.app.trim())) throw new Error('app must be an app name, like "Notepad"');
      return { app: b.app.trim() };
    }
    case '/batch': {
      if (!Array.isArray(b.steps) || !b.steps.length || b.steps.length > 20) throw new Error('steps must be a list of 1 to 20 steps');
      const steps = b.steps.map((st, i) => {
        if (!st || typeof st !== 'object' || typeof st.action !== 'string') throw new Error(`step ${i + 1} needs an action, like "click"`);
        const r = '/' + st.action.replace(/^\//, '');
        if (!BATCHABLE.includes(r)) throw new Error(`step ${i + 1}: "${st.action}" can't be used in a batch`);
        if (r === '/sleep') { const ms = num(st.ms, `step ${i + 1} ms`); if (ms < 0 || ms > 5000) throw new Error(`step ${i + 1}: sleep ms must be 0 to 5000`); return { route: r, args: { ms } }; }
        try { return { route: r, args: validate(r, st) }; } catch (e) { throw new Error(`step ${i + 1}: ${e.message}`); }
      });
      return { steps, stopOnError: b.stopOnError !== false };
    }
    default: return {};
  }
}

const KEY_LABEL = { ctrl: 'Ctrl', control: 'Ctrl', shift: 'Shift', alt: 'Alt', win: 'Win', meta: 'Win', esc: 'Esc', escape: 'Esc', enter: 'Enter', tab: 'Tab', space: 'Space' };
const keyLabel = (k) => KEY_LABEL[k] || (k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1));
const on = (a) => (a.display ? ` on screen ${a.display + 1}` : '');
// Plain words for the approval prompt and the audit log. Typed and clipboard text is never included.
function describe(route, a) {
  switch (route) {
    case '/click': return `${a.double ? 'Double-click' : a.button === 'left' ? 'Click' : a.button === 'right' ? 'Right-click' : 'Middle-click'} at ${Math.round(a.x)}, ${Math.round(a.y)}${on(a)}`;
    case '/move': return `Move the mouse to ${Math.round(a.x)}, ${Math.round(a.y)}${on(a)}`;
    case '/scroll': return `Scroll ${(a.deltaY || 0) >= 0 ? 'down' : 'up'} at ${Math.round(a.x)}, ${Math.round(a.y)}${on(a)}`;
    case '/drag': return `Drag from ${Math.round(a.from.x)}, ${Math.round(a.from.y)} to ${Math.round(a.to.x)}, ${Math.round(a.to.y)}${on(a)}`;
    case '/type': return `Type ${a.text.length} character${a.text.length === 1 ? '' : 's'}`;
    case '/key': return `Press ${a.keys.map(keyLabel).join('+')}`;
    case '/hold': return a.action === 'release-all' ? 'Let go of all held keys' : `${a.action === 'down' ? 'Hold down' : 'Let go of'} ${a.keys.map(keyLabel).join('+')}`;
    case '/focus': return `Bring "${a.titleContains.slice(0, 60)}" to the front`;
    case '/windows': return 'List your open windows';
    case '/screenshot': return (a.window ? `Take a screenshot of "${a.window.titleContains.slice(0, 60)}"` : a.region ? 'Take a screenshot of part of the screen' : 'Take a screenshot of your screen') + on(a);
    case '/wait': return `Watch the screen until it ${a.until === 'change' ? 'changes' : 'settles'}${on(a)}`;
    case '/find': return (a.text ? `Find "${a.text.slice(0, 60)}" on the screen` : 'Read the text on the screen') + on(a);
    case '/clipboard': return a.action === 'read' ? 'Read your clipboard' : `Put ${a.text.length} character${a.text.length === 1 ? '' : 's'} on your clipboard`;
    case '/open': return a.url ? `Open ${a.url.slice(0, 80)}` : `Open ${a.app}`;
    case '/sleep': return `Wait ${Math.round(a.ms)} ms`;
    case '/batch': return `Do ${a.steps.length} steps: ` + a.steps.map((s) => describe(s.route, s.args)).join(', then ');
    case '/health': return 'Check the bridge status';
    default: return route;
  }
}
// The approval prompt may show what will be typed; the audit log never does.
function preview(route, a) {
  if (route === '/type' || (route === '/clipboard' && a.action === 'write')) { const t = a.text.replace(/\s+/g, ' '); return t.length > 80 ? t.slice(0, 80) + '…' : t; }
  if (route === '/batch') { const t = a.steps.find((s) => s.route === '/type'); return t ? preview('/type', t.args) : ''; }
  return '';
}
// The strictest approval mode among the kinds a request needs.
const ORDER = { ask: 0, session: 1, always: 2 };
function modeFor(kinds, routes) {
  let mode = 'always';
  for (const r of routes) { const k = KIND_OF[r]; if (k && ORDER[kinds[k]] < ORDER[mode]) mode = kinds[k]; }
  return mode;
}

module.exports = {
  DEFAULTS, DEFAULT_PORT, DEFAULT_MAX_WIDTH, APPROVAL_MODES, KINDS, KIND_OF, PRESETS, cleanSettings, isBlocked, presetOf, appRefused, hiddenInShots,
  newToken, hashToken, checkAuth, tokenExpired, isTailscaleIp, findTailscaleIp,
  screenSpace, toPhysical, rectToSpace, pointToSpace, regionToPhysical, clipToScreen, RateLimiter,
  TERMINALS, isTerminal, riskOf, reservedCombo, ROUTES, validate, describe, preview, modeFor,
};
