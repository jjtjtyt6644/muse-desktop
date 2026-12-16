'use strict';
// GUI Bridge: the pure parts (no Electron, no Win32), so they can be unit-tested.
const crypto = require('crypto');

const DEFAULT_PORT = 47800;
const DEFAULT_MAX_WIDTH = 1600;
const APPROVAL_MODES = ['ask', 'session', 'always'];
const DEFAULT_BLOCKED = ['1Password.exe', 'Bitwarden.exe', 'KeePass.exe', 'KeePassXC.exe'];
const DEFAULTS = { enabled: false, port: DEFAULT_PORT, approval: 'ask', blocked: DEFAULT_BLOCKED, quality: 70, connectedOnce: false, hideSetup: false };

// ---------------------------------------------------------------- settings
const EXE = /^[\w .()+-]{1,80}\.exe$/i;
function cleanSettings(raw) {
  const s = { ...DEFAULTS, blocked: DEFAULTS.blocked.slice() };
  if (!raw || typeof raw !== 'object') return s;
  if (typeof raw.enabled === 'boolean') s.enabled = raw.enabled;
  if (Number.isInteger(raw.port) && raw.port >= 1024 && raw.port <= 65535) s.port = raw.port;
  if (APPROVAL_MODES.includes(raw.approval)) s.approval = raw.approval;
  if (Array.isArray(raw.blocked)) s.blocked = [...new Set(raw.blocked.filter((b) => typeof b === 'string' && EXE.test(b.trim())).map((b) => b.trim()))].slice(0, 50);
  if (Number.isInteger(raw.quality) && raw.quality >= 30 && raw.quality <= 95) s.quality = raw.quality;
  if (typeof raw.connectedOnce === 'boolean') s.connectedOnce = raw.connectedOnce;
  if (typeof raw.hideSetup === 'boolean') s.hideSetup = raw.hideSetup;
  return s;
}
const isBlocked = (proc, blocked) => !!proc && blocked.some((b) => b.toLowerCase() === String(proc).toLowerCase());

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
// Clients work in "screenshot pixels": the full primary screen, scaled so it is at
// most maxWidth wide. The bridge turns those into physical screen pixels:
//   physical = screenshot * (physicalWidth / spaceWidth)
// where physicalWidth = display width in DIPs * Windows scale factor (100%, 125%, 150%...).
function screenSpace(display, maxWidth = DEFAULT_MAX_WIDTH) {
  const sf = display.scaleFactor || 1;
  const physW = Math.round(display.size.width * sf), physH = Math.round(display.size.height * sf);
  const width = Math.max(1, Math.min(Math.round(maxWidth), physW));
  const ratio = physW / width; // physical pixels per screenshot pixel
  return { width, height: Math.round(physH / ratio), ratio, physW, physH, scaleFactor: sf };
}
function toPhysical(x, y, space) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('x and y must be numbers');
  if (x < 0 || y < 0 || x > space.width || y > space.height) throw new Error(`(${x}, ${y}) is outside the screen (${space.width}x${space.height} screenshot pixels)`);
  return {
    x: Math.min(space.physW - 1, Math.round(x * space.ratio)),
    y: Math.min(space.physH - 1, Math.round(y * space.ratio)),
  };
}
function rectToSpace(r, space) {
  return { x: Math.round(r.x / space.ratio), y: Math.round(r.y / space.ratio), width: Math.round(r.width / space.ratio), height: Math.round(r.height / space.ratio) };
}
// A region in screenshot pixels -> physical rect, clipped to the screen.
function regionToPhysical(r, space) {
  const x0 = Math.max(0, Math.round(r.x * space.ratio)), y0 = Math.max(0, Math.round(r.y * space.ratio));
  const x1 = Math.min(space.physW, Math.round((r.x + r.w) * space.ratio)), y1 = Math.min(space.physH, Math.round((r.y + r.h) * space.ratio));
  if (x1 - x0 < 1 || y1 - y0 < 1) throw new Error('The region is empty or off screen');
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}
function clipToScreen(r, space) {
  const x0 = Math.max(0, r.x), y0 = Math.max(0, r.y);
  const x1 = Math.min(space.physW, r.x + r.width), y1 = Math.min(space.physH, r.y + r.height);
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

// ---------------------------------------------------------------- requests
const ROUTES = {
  '/health': 'GET', '/screenshot': 'POST', '/click': 'POST', '/move': 'POST', '/type': 'POST',
  '/key': 'POST', '/scroll': 'POST', '/windows': 'POST', '/focus': 'POST',
};
const num = (v, name) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${name} must be a number`); return v; };
function validate(route, b) {
  b = b && typeof b === 'object' ? b : {};
  switch (route) {
    case '/click': {
      const button = b.button == null ? 'left' : b.button;
      if (!['left', 'right', 'middle'].includes(button)) throw new Error('button must be left, right or middle');
      return { x: num(b.x, 'x'), y: num(b.y, 'y'), button, double: !!b.double };
    }
    case '/move': return { x: num(b.x, 'x'), y: num(b.y, 'y') };
    case '/scroll': return { x: num(b.x, 'x'), y: num(b.y, 'y'), deltaY: b.deltaY == null ? 0 : num(b.deltaY, 'deltaY'), deltaX: b.deltaX == null ? 0 : num(b.deltaX, 'deltaX') };
    case '/type':
      if (typeof b.text !== 'string' || !b.text.length) throw new Error('text must be a non-empty string');
      if (b.text.length > 5000) throw new Error('text is limited to 5000 characters per request');
      return { text: b.text };
    case '/key':
      if (!Array.isArray(b.keys) || !b.keys.length || b.keys.length > 6 || !b.keys.every((k) => typeof k === 'string' && k.length <= 20)) throw new Error('keys must be a list of 1 to 6 key names, like ["ctrl","s"]');
      return { keys: b.keys.map((k) => k.trim().toLowerCase()) };
    case '/focus':
      if (typeof b.titleContains !== 'string' || !b.titleContains.trim() || b.titleContains.length > 200) throw new Error('titleContains must be a non-empty string');
      return { titleContains: b.titleContains.trim() };
    case '/screenshot': {
      const o = {};
      if (b.quality != null) { o.quality = Math.round(num(b.quality, 'quality')); if (o.quality < 30 || o.quality > 95) throw new Error('quality must be 30 to 95'); }
      if (b.maxWidth != null) { o.maxWidth = Math.round(num(b.maxWidth, 'maxWidth')); if (o.maxWidth < 320 || o.maxWidth > 3840) throw new Error('maxWidth must be 320 to 3840'); }
      if (b.region != null) {
        const r = b.region;
        o.region = { x: num(r.x, 'region.x'), y: num(r.y, 'region.y'), w: num(r.w, 'region.w'), h: num(r.h, 'region.h') };
        if (o.region.w <= 0 || o.region.h <= 0) throw new Error('region.w and region.h must be positive');
      }
      if (b.window != null) {
        if (typeof b.window !== 'object' || typeof b.window.titleContains !== 'string' || !b.window.titleContains.trim()) throw new Error('window must be { "titleContains": "..." }');
        o.window = { titleContains: b.window.titleContains.trim().slice(0, 200) };
      }
      if (o.region && o.window) throw new Error('Pass region or window, not both');
      return o;
    }
    default: return {};
  }
}

const KEY_LABEL = { ctrl: 'Ctrl', control: 'Ctrl', shift: 'Shift', alt: 'Alt', win: 'Win', meta: 'Win', esc: 'Esc', escape: 'Esc', enter: 'Enter', tab: 'Tab', space: 'Space' };
const keyLabel = (k) => KEY_LABEL[k] || (k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1));
// Plain words for the approval prompt and the audit log. Typed text is never included.
function describe(route, a) {
  switch (route) {
    case '/click': return `${a.double ? 'Double-click' : a.button === 'left' ? 'Click' : a.button === 'right' ? 'Right-click' : 'Middle-click'} at ${Math.round(a.x)}, ${Math.round(a.y)}`;
    case '/move': return `Move the mouse to ${Math.round(a.x)}, ${Math.round(a.y)}`;
    case '/scroll': return `Scroll ${(a.deltaY || 0) >= 0 ? 'down' : 'up'} at ${Math.round(a.x)}, ${Math.round(a.y)}`;
    case '/type': return `Type ${a.text.length} character${a.text.length === 1 ? '' : 's'}`;
    case '/key': return `Press ${a.keys.map(keyLabel).join('+')}`;
    case '/focus': return `Bring "${a.titleContains.slice(0, 60)}" to the front`;
    case '/windows': return 'List your open windows';
    case '/screenshot': return a.window ? `Take a screenshot of "${a.window.titleContains.slice(0, 60)}"` : a.region ? 'Take a screenshot of part of the screen' : 'Take a screenshot of your screen';
    case '/health': return 'Check the bridge status';
    default: return route;
  }
}
// The approval prompt may show what will be typed; the audit log never does.
function preview(route, a) {
  if (route === '/type') { const t = a.text.replace(/\s+/g, ' '); return t.length > 80 ? t.slice(0, 80) + '…' : t; }
  return '';
}

module.exports = {
  DEFAULTS, DEFAULT_PORT, DEFAULT_MAX_WIDTH, APPROVAL_MODES, cleanSettings, isBlocked,
  newToken, hashToken, checkAuth, isTailscaleIp, findTailscaleIp,
  screenSpace, toPhysical, rectToSpace, regionToPhysical, clipToScreen, RateLimiter,
  ROUTES, validate, describe, preview,
};
