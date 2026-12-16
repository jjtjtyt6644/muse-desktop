'use strict';
// Win32 calls for the GUI Bridge, through koffi (prebuilt FFI, nothing compiled at runtime).
// All coordinates here are physical screen pixels.
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const dwmapi = koffi.load('dwmapi.dll');

const RECT = koffi.struct('ARIA_RECT', { left: 'long', top: 'long', right: 'long', bottom: 'long' });
const POINT = koffi.struct('ARIA_POINT', { x: 'long', y: 'long' });
const MOUSEINPUT = koffi.struct('ARIA_MOUSEINPUT', { dx: 'long', dy: 'long', mouseData: 'uint32', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
const KEYBDINPUT = koffi.struct('ARIA_KEYBDINPUT', { wVk: 'uint16', wScan: 'uint16', dwFlags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' });
const HARDWAREINPUT = koffi.struct('ARIA_HARDWAREINPUT', { uMsg: 'uint32', wParamL: 'uint16', wParamH: 'uint16' });
const INPUT_U = koffi.union('ARIA_INPUT_U', { mi: MOUSEINPUT, ki: KEYBDINPUT, hi: HARDWAREINPUT });
const INPUT = koffi.struct('ARIA_INPUT', { type: 'uint32', u: INPUT_U });
const EnumProc = koffi.proto('bool __stdcall ARIA_EnumProc(intptr_t hwnd, intptr_t lParam)');

const SendInput = user32.func('uint32 __stdcall SendInput(uint32 n, ARIA_INPUT *inputs, int size)');
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ ARIA_POINT *p)');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)');
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(intptr_t hwnd)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(intptr_t hwnd, int cmd)');
const IsIconic = user32.func('bool __stdcall IsIconic(intptr_t hwnd)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)');
const WindowFromPoint = user32.func('intptr_t __stdcall WindowFromPoint(ARIA_POINT p)');
const GetAncestor = user32.func('intptr_t __stdcall GetAncestor(intptr_t hwnd, uint32 flags)');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32 *pid)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr_t hwnd, void *buf, int max)');
const GetWindowTextLengthW = user32.func('int __stdcall GetWindowTextLengthW(intptr_t hwnd)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr_t hwnd, _Out_ ARIA_RECT *r)');
const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(intptr_t hwnd, int index)');
const EnumWindows = user32.func('bool __stdcall EnumWindows(ARIA_EnumProc *cb, intptr_t lParam)');
const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32 a, uint32 b, bool attach)');
const MapVirtualKeyW = user32.func('uint32 __stdcall MapVirtualKeyW(uint32 code, uint32 type)');
const VkKeyScanW = user32.func('int16 __stdcall VkKeyScanW(uint16 ch)');
const GetCurrentThreadId = kernel32.func('uint32 __stdcall GetCurrentThreadId()');
const OpenProcess = kernel32.func('void * __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(void *h, uint32 flags, void *buf, _Inout_ uint32 *size)');
const LASTINPUTINFO = koffi.struct('ARIA_LASTINPUTINFO', { cbSize: 'uint32', dwTime: 'uint32' });
const GetLastInputInfo = user32.func('bool __stdcall GetLastInputInfo(_Inout_ ARIA_LASTINPUTINFO *p)');
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)');
const GetTickCount = kernel32.func('uint32 __stdcall GetTickCount()');
const SetWindowDisplayAffinity = user32.func('bool __stdcall SetWindowDisplayAffinity(intptr_t hwnd, uint32 affinity)');
const DwmGetWindowAttribute = dwmapi.func('long __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32 attr, _Out_ int *value, uint32 size)');

const INPUT_SIZE = koffi.sizeof(INPUT);
const M = { MOVE: 0x1, LEFTDOWN: 0x2, LEFTUP: 0x4, RIGHTDOWN: 0x8, RIGHTUP: 0x10, MIDDLEDOWN: 0x20, MIDDLEUP: 0x40, WHEEL: 0x800, HWHEEL: 0x1000 };
const K = { EXTENDED: 0x1, KEYUP: 0x2, UNICODE: 0x4 };

function send(inputs) {
  if (!inputs.length) return 0;
  const sent = SendInput(inputs.length, inputs, INPUT_SIZE);
  if (sent !== inputs.length) throw new Error('Windows refused the input (SendInput sent ' + sent + ' of ' + inputs.length + '). Security software may be blocking it.');
  return sent;
}
const mouse = (flags, data = 0) => ({ type: 0, u: { mi: { dx: 0, dy: 0, mouseData: data >>> 0, dwFlags: flags, time: 0, dwExtraInfo: 0 } } });
const key = (vk, up, extended) => ({ type: 1, u: { ki: { wVk: vk, wScan: MapVirtualKeyW(vk, 0) & 0xffff, dwFlags: (up ? K.KEYUP : 0) | (extended ? K.EXTENDED : 0), time: 0, dwExtraInfo: 0 } } });
const uni = (code, up) => ({ type: 1, u: { ki: { wVk: 0, wScan: code, dwFlags: K.UNICODE | (up ? K.KEYUP : 0), time: 0, dwExtraInfo: 0 } } });

function moveTo(x, y) {
  if (!SetCursorPos(Math.round(x), Math.round(y))) throw new Error('Could not move the mouse');
}
function cursor() { const p = {}; GetCursorPos(p); return { x: p.x, y: p.y }; }

function click(x, y, button = 'left', double = false) {
  const flags = { left: [M.LEFTDOWN, M.LEFTUP], right: [M.RIGHTDOWN, M.RIGHTUP], middle: [M.MIDDLEDOWN, M.MIDDLEUP] }[button];
  if (!flags) throw new Error('button must be left, right or middle');
  moveTo(x, y);
  const one = [mouse(flags[0]), mouse(flags[1])];
  send(double ? one.concat(one) : one);
}

const BUTTONS = { left: [M.LEFTDOWN, M.LEFTUP], right: [M.RIGHTDOWN, M.RIGHTUP], middle: [M.MIDDLEDOWN, M.MIDDLEUP] };
// Move through SendInput (absolute, whole virtual desktop) so apps that read raw mouse input see it, e.g. while dragging.
function moveSmooth(x, y) {
  const vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
  const dx = Math.round(((x - vx) * 65535) / Math.max(1, vw - 1)), dy = Math.round(((y - vy) * 65535) / Math.max(1, vh - 1));
  send([{ type: 0, u: { mi: { dx, dy, mouseData: 0, dwFlags: M.MOVE | 0x8000 | 0x4000, time: 0, dwExtraInfo: 0 } } }]); // ABSOLUTE | VIRTUALDESK
}
// Press at one point, glide to another, let go.
async function drag(from, to, button = 'left', durationMs = 300) {
  const b = BUTTONS[button];
  if (!b) throw new Error('button must be left, right or middle');
  moveTo(from.x, from.y);
  await new Promise((r) => setTimeout(r, 40));
  send([mouse(b[0])]);
  try {
    const steps = Math.max(4, Math.round(durationMs / 16));
    for (let i = 1; i <= steps; i++) {
      moveSmooth(from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
      await new Promise((r) => setTimeout(r, durationMs / steps));
    }
    moveTo(to.x, to.y);
    await new Promise((r) => setTimeout(r, 40));
  } finally { send([mouse(b[1])]); }
}

// Milliseconds since the last keyboard or mouse input of any kind (real or injected).
function idleMs() { const li = { cbSize: 8, dwTime: 0 }; GetLastInputInfo(li); return (GetTickCount() - li.dwTime) >>> 0; }

// deltaY > 0 scrolls down, like a browser wheel event. 120 = one notch.
function scroll(x, y, deltaY = 0, deltaX = 0) {
  moveTo(x, y);
  const ins = [];
  if (deltaY) ins.push(mouse(M.WHEEL, -Math.round(deltaY)));
  if (deltaX) ins.push(mouse(M.HWHEEL, Math.round(deltaX)));
  send(ins);
}

// Each character becomes its own group of key events. Characters on the current keyboard
// layout are typed as real key presses (with Shift where needed), exactly like a keyboard.
// Anything else (emoji, CJK, symbols the layout lacks) goes in as a Unicode keystroke.
const GetKeyState = user32.func('int16 __stdcall GetKeyState(int vk)');
function charGroups(text) {
  const groups = [];
  const caps = (GetKeyState(0x14) & 1) === 1;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13 && text.charCodeAt(i + 1) === 10) continue; // \r\n -> one Enter
    if (c === 10 || c === 13) { groups.push({ ins: [key(0x0d, false), key(0x0d, true)] }); continue; }
    if (c === 9) { groups.push({ ins: [key(0x09, false), key(0x09, true)] }); continue; }
    const isSurrogate = c >= 0xd800 && c <= 0xdfff;
    const r = isSurrogate ? -1 : VkKeyScanW(c);
    const vk = r & 0xff, mods = (r >> 8) & 0xff;
    if (r !== -1 && vk !== 0xff && (mods & ~1) === 0) {
      let shift = (mods & 1) === 1;
      if (caps && vk >= 0x41 && vk <= 0x5a) shift = !shift; // Caps Lock flips letters
      // Shift goes in as its own step so apps see it held before the key and released after.
      groups.push(shift ? { steps: [[key(0x10, false)], [key(vk, false), key(vk, true)], [key(0x10, true)]] } : { ins: [key(vk, false), key(vk, true)] });
    } else {
      groups.push({ ins: [uni(c, false), uni(c, true)], unicode: true });
    }
  }
  return groups;
}

async function typeText(text, gapMs = 6, keepGoing = () => true) {
  for (const g of charGroups(text)) {
    if (!keepGoing()) throw Object.assign(new Error('Stopped: the bridge was turned off while typing'), { status: 503, kind: 'bridge_stopped' });
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    if (g.steps) { for (const st of g.steps) { send(st); await wait(Math.max(gapMs, 8)); } continue; }
    send(g.ins);
    // Unicode keystrokes are read late by some apps; give each one time to land.
    await wait(g.unicode ? Math.max(gapMs, 16) : gapMs);
  }
}

const NAMED = {
  ctrl: 0x11, control: 0x11, shift: 0x10, alt: 0x12, win: 0x5b, meta: 0x5b, cmd: 0x5b,
  enter: 0x0d, return: 0x0d, esc: 0x1b, escape: 0x1b, tab: 0x09, space: 0x20, backspace: 0x08,
  delete: 0x2e, del: 0x2e, insert: 0x2d, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, arrowup: 0x26, arrowdown: 0x28, arrowleft: 0x25, arrowright: 0x27,
  capslock: 0x14, printscreen: 0x2c, menu: 0x5d, contextmenu: 0x5d,
};
const EXTENDED = new Set([0x2e, 0x2d, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5b, 0x5d]);
const MODS = new Set([0x11, 0x10, 0x12, 0x5b]);

function vkOf(name) {
  const n = String(name).trim().toLowerCase();
  if (NAMED[n]) return NAMED[n];
  const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(n);
  if (f) return 0x6f + Number(f[1]);
  if (/^[a-z0-9]$/.test(n)) return n.toUpperCase().charCodeAt(0);
  if (n.length === 1) {
    const r = VkKeyScanW(n.charCodeAt(0));
    if (r !== -1) return r & 0xff;
  }
  throw new Error('Unknown key: ' + name);
}

// keys: ["ctrl","s"] = hold the modifiers, tap the rest.
// Each step is its own SendInput with a short pause, so apps see the modifiers held first.
async function pressKeys(keys) {
  if (!Array.isArray(keys) || !keys.length || keys.length > 6) throw new Error('keys must be a list of 1 to 6 key names');
  const vks = keys.map(vkOf);
  const mods = vks.filter((v) => MODS.has(v));
  const rest = vks.filter((v) => !MODS.has(v));
  const steps = [];
  for (const v of mods) steps.push([key(v, false, EXTENDED.has(v))]);
  for (const v of rest) steps.push([key(v, false, EXTENDED.has(v)), key(v, true, EXTENDED.has(v))]);
  for (const v of mods.slice().reverse()) steps.push([key(v, true, EXTENDED.has(v))]);
  for (const st of steps) { send(st); await new Promise((r) => setTimeout(r, 8)); }
}

// Held keys (for /hold), so they can always be let go of when the bridge stops.
const held = new Set();
function holdKeys(keys, down) {
  const vks = keys.map(vkOf);
  const order = down ? vks : vks.slice().reverse();
  send(order.map((v) => key(v, !down, EXTENDED.has(v))));
  for (const v of vks) down ? held.add(v) : held.delete(v);
}
function releaseAll() {
  if (!held.size) return 0;
  const n = held.size;
  try { send([...held].reverse().map((v) => key(v, true, EXTENDED.has(v)))); } catch {}
  held.clear();
  return n;
}

function title(hwnd) {
  const n = GetWindowTextLengthW(hwnd);
  if (n <= 0) return '';
  const buf = Buffer.alloc((n + 1) * 2);
  const got = GetWindowTextW(hwnd, buf, n + 1);
  return buf.toString('utf16le', 0, got * 2);
}
function pidOf(hwnd) { const p = [0]; GetWindowThreadProcessId(hwnd, p); return p[0]; }
const exeCache = new Map();
function processName(pid) {
  if (!pid) return '';
  if (exeCache.has(pid)) return exeCache.get(pid);
  let name = '';
  const h = OpenProcess(0x1000, false, pid);
  if (h) {
    try {
      const buf = Buffer.alloc(2048); const size = [1024];
      if (QueryFullProcessImageNameW(h, 0, buf, size)) name = buf.toString('utf16le', 0, size[0] * 2).split('\\').pop();
    } finally { CloseHandle(h); }
  }
  if (exeCache.size > 500) exeCache.clear();
  exeCache.set(pid, name);
  return name;
}
function rectOf(hwnd) { const r = {}; GetWindowRect(hwnd, r); return { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }; }
function cloaked(hwnd) { const v = [0]; return DwmGetWindowAttribute(hwnd, 14, v, 4) === 0 && v[0] !== 0; }
const topLevel = (hwnd) => (hwnd ? GetAncestor(hwnd, 2) || hwnd : 0); // GA_ROOT

function info(hwnd) {
  const pid = pidOf(hwnd);
  return { hwnd: Number(hwnd), title: title(hwnd), process: processName(pid), pid, bounds: rectOf(hwnd), minimized: IsIconic(hwnd) };
}

function foreground() { const h = GetForegroundWindow(); return h ? info(h) : null; }
function windowAt(x, y) { const h = topLevel(WindowFromPoint({ x: Math.round(x), y: Math.round(y) })); return h ? info(h) : null; }

// Visible, uncloaked, titled top-level windows, front to back (EnumWindows is z-ordered).
function listWindows(opts = {}) {
  const fg = GetForegroundWindow();
  const out = [];
  const cb = koffi.register((hwnd) => {
    try {
      if (!IsWindowVisible(hwnd) || cloaked(hwnd)) return true;
      const ex = Number(GetWindowLongPtrW(hwnd, -20));
      const tool = (ex & 0x80) !== 0; // WS_EX_TOOLWINDOW
      if (tool && !opts.includeTool) return true;
      const t = title(hwnd);
      if (!t) return true;
      const w = info(hwnd);
      if (!w.minimized && (w.bounds.width <= 0 || w.bounds.height <= 0)) return true;
      w.focused = hwnd === fg;
      if (tool) w.tool = true;
      out.push(w);
    } catch { /* window went away mid-enumeration */ }
    return true;
  }, koffi.pointer(EnumProc));
  try { EnumWindows(cb, 0); } finally { koffi.unregister(cb); }
  return out;
}

function focus(hwnd) {
  if (IsIconic(hwnd)) ShowWindow(hwnd, 9); // SW_RESTORE
  if (SetForegroundWindow(hwnd)) return true;
  // Windows only lets the foreground app hand over focus; borrow the current foreground thread's input state.
  const fgThread = GetWindowThreadProcessId(GetForegroundWindow(), [0]);
  const me = GetCurrentThreadId();
  AttachThreadInput(me, fgThread, true);
  try {
    send([key(0x12, false), key(0x12, true)]); // a lone Alt tap unlocks SetForegroundWindow
    BringWindowToTop(hwnd);
    return SetForegroundWindow(hwnd);
  } finally { AttachThreadInput(me, fgThread, false); }
}

// Keep a window out of screenshots and screen recordings (WDA_EXCLUDEFROMCAPTURE, Windows 10 2004+).
function excludeFromCapture(handleBuffer) {
  const hwnd = Number(handleBuffer.readBigUInt64LE(0));
  return SetWindowDisplayAffinity(hwnd, 0x11);
}

module.exports = { excludeFromCapture, drag, moveSmooth, idleMs, holdKeys, releaseAll, heldCount: () => held.size, moveTo, cursor, click, scroll, typeText, pressKeys, vkOf, foreground, windowAt, listWindows, focus, info, INPUT_SIZE };
