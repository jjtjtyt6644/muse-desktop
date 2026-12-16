// Appearance: Aria's restyling of the Muse page (background, glass panels,
// colours, fonts, typing animations, reply sound, day/night themes) and the
// compatibility watcher's state. Main-process side: storage, validation,
// media files and IPC. The page side lives in appearance-page.js.
const { app, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'];
const VIDEO_EXT = ['mp4', 'webm', 'mov', 'm4v'];
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/mp4', m4v: 'video/mp4' };
const MAX_IMAGE = 40 * 1024 * 1024;
const MAX_VIDEO = 300 * 1024 * 1024;
const MAX_SLIDES = 12;
const MAX_RECENT = 12; // unused pictures/videos kept for the "Recent" strip
const ROTS = [0, 90, 180, 270];

// What a file really is, from its first bytes (the name can lie).
function sniff(buf) {
  const b = buf.subarray(0, 16), s = (a, z) => b.subarray(a, z).toString('latin1');
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && s(1, 4) === 'PNG') return 'png';
  if (s(0, 4) === 'GIF8') return 'gif';
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return 'webp';
  if (s(0, 2) === 'BM') return 'bmp';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  if (s(4, 8) === 'ftyp') return /^(avif|avis)$/.test(s(8, 12)) ? 'avif' : 'mp4';
  return null;
}
const sameKind = (ext, real) => real === ext || (real === 'jpg' && ext === 'jpeg') || (real === 'mp4' && ['mp4', 'mov', 'm4v'].includes(ext));

// Bundled fonts, offered by name. Files sit in assets/fonts.
const FONTS = {
  'Inter': [['inter-latin-400-normal', 400], ['inter-latin-500-normal', 500], ['inter-latin-600-normal', 600]],
  'Space Grotesk': [['space-grotesk-latin-500-normal', 500], ['space-grotesk-latin-600-normal', 600]],
  'Cascadia Code': [['cascadia-code-latin-400-normal', 400]],
};
const CHAT_FONTS = ['', 'Inter', 'Space Grotesk', 'Segoe UI', 'Georgia', 'system-ui'];
const CODE_FONTS = ['', 'Cascadia Code', 'Consolas'];
const STYLES = ['muse', 'fade', 'blur', 'type', 'glow', 'slide', 'rise', 'ink', 'word'];
const SOUNDS = ['off', 'chime', 'pop', 'bell'];
const FITS = ['fill', 'fit', 'center', 'tile'];
const BG_TYPES = ['none', 'gradient', 'image', 'slides', 'video'];
const GRADIENTS = {
  mint: ['#2f8a68', '#1d5470', '#0c1714'],
  dusk: ['#6a4aa8', '#9a3f6c', '#150f22'],
  ocean: ['#1f68a6', '#127a78', '#08121e'],
  ember: ['#a8521f', '#7a2638', '#1a0d09'],
};

const PRESETS = [
  { id: 'mint', name: 'Mint', note: 'Aria default', bg: { type: 'gradient', gradient: 'mint' }, chat: { accent: '#b8f5d0' } },
  { id: 'dusk', name: 'Dusk', note: 'Violet evening', bg: { type: 'gradient', gradient: 'dusk' }, chat: { accent: '#c9b8ff' } },
  { id: 'ocean', name: 'Ocean', note: 'Deep blue', bg: { type: 'gradient', gradient: 'ocean' }, chat: { accent: '#9fd8ff' } },
  { id: 'ember', name: 'Ember', note: 'Warm glow', bg: { type: 'gradient', gradient: 'ember' }, chat: { accent: '#ffc89a' } },
  { id: 'muse', name: 'Muse', note: 'No changes', bg: { type: 'none' }, chat: { accent: '' } },
];

const DEFAULT = () => ({
  v: 1,
  theme: 'muse',
  bg: { type: 'none', gradient: 'mint', image: '', slides: [], video: '', fit: 'fill', dim: 40, blur: 0, panel: 78, panelBlur: 14, drift: false, slideSecs: 30,
    cover: true, titlebar: false, autoDim: true, saver: true, hidden: false, quick: true },
  chat: { accent: '', tint: true, font: '', codeFont: '', scale: 100, width: 0 },
  typing: { style: 'muse', speed: 3, caret: true, sound: 'off', volume: 40 },
  schedule: { on: false, day: 'mint', night: 'dusk', dayAt: '07:00', nightAt: '19:30' },
  watch: { notify: true },
  spots: [],
  saved: [],
  media: [],
  learned: { build: '', hooks: {} },
  health: null,
});

let state = DEFAULT();
let ctx = null;
let scheduleTimer = null;
let lastPeriod = '';

const dir = () => path.join(app.getPath('userData'), 'appearance');
const mediaDir = () => path.join(dir(), 'media');
const file = () => path.join(dir(), 'appearance.json');

// ---------- validation ----------
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const num = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d);
const pick = (v, list, d) => (list.includes(v) ? v : d);
const isId = (v) => typeof v === 'string' && /^[a-z0-9-]{1,40}$/.test(v);
const str = (v, max, d = '') => (typeof v === 'string' ? v.slice(0, max) : d);

function cleanBg(b = {}, base = DEFAULT().bg) {
  const media = new Set(state.media.map((m) => m.id));
  return {
    type: pick(b.type, BG_TYPES, base.type),
    gradient: pick(b.gradient, Object.keys(GRADIENTS), base.gradient),
    image: isId(b.image) && media.has(b.image) ? b.image : (b.image === '' ? '' : base.image),
    slides: Array.isArray(b.slides) ? b.slides.filter((id) => isId(id) && media.has(id)).slice(0, MAX_SLIDES) : base.slides,
    video: isId(b.video) && media.has(b.video) ? b.video : (b.video === '' ? '' : base.video),
    fit: pick(b.fit, FITS, base.fit),
    dim: num(b.dim, 0, 90, base.dim),
    blur: num(b.blur, 0, 60, base.blur),
    panel: num(b.panel, 20, 100, base.panel),
    panelBlur: num(b.panelBlur, 0, 40, base.panelBlur),
    drift: typeof b.drift === 'boolean' ? b.drift : base.drift,
    slideSecs: num(b.slideSecs, 5, 600, base.slideSecs),
    cover: typeof b.cover === 'boolean' ? b.cover : (base.cover ?? true),
    titlebar: typeof b.titlebar === 'boolean' ? b.titlebar : !!base.titlebar,
    autoDim: typeof b.autoDim === 'boolean' ? b.autoDim : (base.autoDim ?? true),
    saver: typeof b.saver === 'boolean' ? b.saver : (base.saver ?? true),
    hidden: typeof b.hidden === 'boolean' ? b.hidden : !!base.hidden,
    quick: typeof b.quick === 'boolean' ? b.quick : (base.quick ?? true),
  };
}
// Per-picture framing. x/y: the point of the picture kept in view (percent of the window).
// "Fix a spot": parts of Muse the user asked Aria to leave alone. Each is a
// description of the element (tag, classes, data attributes), never page content.
const MAX_SPOTS = 30;
const TOKEN = /^[A-Za-z0-9_:\-./\[\]%#()!,=&>+~*]{1,80}$/;
function cleanSpot(p) {
  if (!p || typeof p !== 'object') return null;
  const tag = typeof p.tag === 'string' && /^[a-z][a-z0-9-]{0,30}$/.test(p.tag) ? p.tag : '';
  const cls = Array.isArray(p.cls) ? p.cls.filter((c) => typeof c === 'string' && TOKEN.test(c)).slice(0, 8) : [];
  const data = Array.isArray(p.data) ? p.data.filter((a) => typeof a === 'string' && /^data-[a-z0-9-]{1,40}$/.test(a) && !a.startsWith('data-aria')).slice(0, 6) : [];
  const edge = ['top', 'left', ''].includes(p.edge) ? p.edge : '';
  if (!tag || (!cls.length && !data.length && !edge)) return null;
  return { id: typeof p.id === 'string' && /^[a-f0-9]{8}$/.test(p.id) ? p.id : crypto.randomBytes(4).toString('hex'),
    tag, cls, data, edge, label: str(p.label, 60, 'Part of Muse'), at: num(p.at, 0, 9e15, Date.now()) };
}
const DEFAULT_FRAME = () => ({ x: 50, y: 50, zoom: 100, rot: 0, flip: false });
function cleanFrame(f = {}) {
  const d = DEFAULT_FRAME();
  return { x: num(f.x, 0, 100, d.x), y: num(f.y, 0, 100, d.y), zoom: num(f.zoom, 50, 300, d.zoom),
    rot: ROTS.includes(f.rot) ? f.rot : 0, flip: typeof f.flip === 'boolean' ? f.flip : false };
}
function cleanMedia(m) {
  return { id: m.id, ext: m.ext, kind: VIDEO_EXT.includes(m.ext) ? 'video' : 'image', name: str(m.name, 120, 'picture'),
    size: num(m.size, 0, MAX_VIDEO, 0), w: num(m.w, 0, 20000, 0), h: num(m.h, 0, 20000, 0), anim: !!m.anim,
    frame: cleanFrame(m.frame), frameQ: m.frameQ && typeof m.frameQ === 'object' ? cleanFrame(m.frameQ) : null, used: num(m.used, 0, 1e13, 0) };
}
function cleanChat(c = {}, base = DEFAULT().chat) {
  return {
    accent: c.accent === '' || isHex(c.accent) ? c.accent : base.accent,
    tint: typeof c.tint === 'boolean' ? c.tint : base.tint,
    font: pick(c.font, CHAT_FONTS, base.font),
    codeFont: pick(c.codeFont, CODE_FONTS, base.codeFont),
    scale: num(c.scale, 85, 130, base.scale),
    width: c.width === 0 ? 0 : num(c.width, 560, 1400, base.width),
  };
}
function cleanTyping(t = {}, base = DEFAULT().typing) {
  return {
    style: pick(t.style, STYLES, base.style),
    speed: num(t.speed, 1, 5, base.speed),
    caret: typeof t.caret === 'boolean' ? t.caret : base.caret,
    sound: pick(t.sound, SOUNDS, base.sound),
    volume: num(t.volume, 0, 100, base.volume),
  };
}
function cleanSchedule(s = {}, base = DEFAULT().schedule) {
  const themes = new Set([...PRESETS.map((p) => p.id), ...state.saved.map((t) => t.id)]);
  return {
    on: typeof s.on === 'boolean' ? s.on : base.on,
    day: themes.has(s.day) ? s.day : base.day,
    night: themes.has(s.night) ? s.night : base.night,
    dayAt: isTime(s.dayAt) ? s.dayAt : base.dayAt,
    nightAt: isTime(s.nightAt) ? s.nightAt : base.nightAt,
  };
}

// ---------- storage ----------
function load() {
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf8'));
    const d = DEFAULT();
    state = d;
    state.media = Array.isArray(saved.media) ? saved.media.filter((m) => m && isId(m.id) && [...IMAGE_EXT, ...VIDEO_EXT].includes(m.ext)
      && fs.existsSync(path.join(mediaDir(), `${m.id}.${m.ext}`))).map(cleanMedia) : [];
    state.saved = Array.isArray(saved.saved) ? saved.saved.filter((t) => t && isId(t.id)).slice(0, 40).map((t) => ({
      id: t.id, name: str(t.name, 40, 'My theme'), bg: cleanBg(t.bg), chat: cleanChat(t.chat), typing: cleanTyping(t.typing) })) : [];
    state.bg = cleanBg(saved.bg, d.bg);
    state.chat = cleanChat(saved.chat, d.chat);
    state.typing = cleanTyping(saved.typing, d.typing);
    state.schedule = cleanSchedule(saved.schedule, d.schedule);
    state.watch = { notify: saved.watch?.notify !== false };
    state.spots = Array.isArray(saved.spots) ? saved.spots.map(cleanSpot).filter(Boolean).slice(-MAX_SPOTS) : [];
    state.theme = typeof saved.theme === 'string' ? saved.theme.slice(0, 40) : '';
    if (saved.learned && typeof saved.learned.build === 'string' && saved.learned.hooks && typeof saved.learned.hooks === 'object') {
      const hooks = {};
      for (const [k, v] of Object.entries(saved.learned.hooks)) if (/^[a-z]{2,20}$/i.test(k) && typeof v === 'string' && v.length < 300) hooks[k] = v;
      state.learned = { build: saved.learned.build.slice(0, 80), hooks };
    }
    state.health = saved.health && typeof saved.health === 'object' ? saved.health : null;
  } catch { state = DEFAULT(); }
}
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(file() + '.tmp', JSON.stringify(state, null, 1));
      fs.renameSync(file() + '.tmp', file());
    } catch {}
  }, 150);
}

// The main window is created with or without its own title bar; switching needs a restart.
let titlebarActive = false;

// What the page and the settings window are told. `chrome` describes the window the page is in.
function publicState(isMain = false, isQuick = false) {
  return {
    theme: state.theme, bg: state.bg, chat: state.chat, typing: state.typing, schedule: state.schedule, watch: state.watch, spots: state.spots,
    saved: state.saved.map((t) => ({ id: t.id, name: t.name, accent: t.chat.accent, bg: t.bg })),
    media: state.media, presets: PRESETS, gradients: GRADIENTS, learned: state.learned, health: state.health,
    fonts: { chat: CHAT_FONTS, code: CODE_FONTS },
    chrome: { titlebar: titlebarActive && isMain, titlebarActive, window: isQuick ? 'quick' : 'main' },
  };
}
function targets() { return [ctx.getWin(), ctx.getQuickWin(), ctx.getSettingsWin()].filter((w) => w && !w.isDestroyed()); }
function broadcast() {
  const main = ctx.getWin();
  const quick = ctx.getQuickWin();
  for (const w of targets()) w.webContents.send('aria:appearance-changed', publicState(w === main, w === quick));
  if (ctx.onChange) try { ctx.onChange(); } catch {}
}
function commit() { save(); broadcast(); return publicState(); }

function snapshot() { return { bg: { ...state.bg, slides: [...state.bg.slides] }, chat: { ...state.chat }, typing: { ...state.typing }, theme: state.theme }; }

function applyTheme(id) {
  const p = PRESETS.find((t) => t.id === id);
  const s = state.saved.find((t) => t.id === id);
  if (p) {
    state.bg = cleanBg({ ...state.bg, ...p.bg }, state.bg);
    state.chat = cleanChat({ ...state.chat, ...p.chat }, state.chat);
  } else if (s) {
    state.bg = cleanBg(s.bg, state.bg);
    state.chat = cleanChat(s.chat, state.chat);
    state.typing = cleanTyping(s.typing, state.typing);
  } else return false;
  state.theme = id;
  return true;
}

// ---------- media ----------
// Files arrive from the Settings window already prepared there (turned upright,
// shrunk to screen size); here they're checked by content and written to disk.
async function addBytes(items) {
  fs.mkdirSync(mediaDir(), { recursive: true });
  const added = [], skipped = [];
  for (const it of items) {
    let ext = String(it && it.ext || '').toLowerCase();
    if (ext === 'jpeg') ext = 'jpg';
    const bytes = it && it.bytes ? Buffer.from(it.bytes) : null;
    const kind = VIDEO_EXT.includes(ext) ? 'video' : IMAGE_EXT.includes(ext) ? 'image' : null;
    const real = bytes && bytes.length > 16 ? sniff(bytes) : null;
    if (!kind || !real || !sameKind(ext, real)) { skipped.push(str(it && it.name, 120, 'file')); continue; }
    if (bytes.length > (kind === 'video' ? MAX_VIDEO : MAX_IMAGE)) { skipped.push(str(it.name, 120, 'file')); continue; }
    const id = crypto.randomBytes(8).toString('hex');
    await fs.promises.writeFile(path.join(mediaDir(), `${id}.${ext}`), bytes);
    const m = cleanMedia({ id, ext, name: it.name, size: bytes.length, w: it.w, h: it.h, anim: kind === 'image' && !!it.anim, used: Date.now() });
    state.media.push(m);
    added.push(m);
  }
  return { added, skipped };
}
const inUse = () => {
  const used = new Set([state.bg.image, state.bg.video, ...state.bg.slides]);
  for (const t of state.saved) [t.bg.image, t.bg.video, ...t.bg.slides].forEach((id) => used.add(id));
  used.delete('');
  return used;
};
function touch(ids) { const now = Date.now(); for (const m of state.media) if (ids.includes(m.id)) m.used = now; }
function deleteFile(m) { try { fs.unlinkSync(path.join(mediaDir(), `${m.id}.${m.ext}`)); } catch {} }
// Keep what's in use plus the most recent others (the "Recent" strip); delete the rest.
function pruneMedia() {
  const used = inUse();
  const spare = state.media.filter((m) => !used.has(m.id)).sort((a, b) => b.used - a.used);
  const keep = new Set([...used, ...spare.slice(0, MAX_RECENT).map((m) => m.id)]);
  state.media = state.media.filter((m) => { if (keep.has(m.id)) return true; deleteFile(m); return false; });
}

// ---------- schedule ----------
function period(now = new Date()) {
  const mins = now.getHours() * 60 + now.getMinutes();
  const t = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  const d = t(state.schedule.dayAt), n = t(state.schedule.nightAt);
  const isDay = d <= n ? (mins >= d && mins < n) : !(mins >= n && mins < d);
  return isDay ? 'day' : 'night';
}
function tickSchedule(force) {
  if (!state.schedule.on) { lastPeriod = ''; return; }
  const p = period();
  if (!force && p === lastPeriod) return;
  lastPeriod = p;
  if (applyTheme(p === 'day' ? state.schedule.day : state.schedule.night)) commit();
}

// ---------- fonts for the page ----------
let fontCache = null;
function fontFaces() {
  if (fontCache) return fontCache;
  const out = [];
  for (const [family, files] of Object.entries(FONTS)) {
    for (const [name, weight] of files) {
      try { out.push({ family, weight, data: fs.readFileSync(path.join(__dirname, 'assets', 'fonts', name + '.woff2')).toString('base64') }); } catch {}
    }
  }
  return (fontCache = out);
}

// ---------- IPC ----------
function init(context) {
  ctx = context;
  load();
  const fromPage = (e) => [ctx.getWin(), ctx.getQuickWin()].some((w) => w && !w.isDestroyed() && e.sender === w.webContents);
  const fromSettings = (e) => { const w = ctx.getSettingsWin(); return !!(w && !w.isDestroyed() && e.sender === w.webContents); };
  const any = (e) => fromPage(e) || fromSettings(e);

  const isMain = (e) => { const w = ctx.getWin(); return !!(w && !w.isDestroyed() && e.sender === w.webContents); };
  const isQuick = (e) => { const w = ctx.getQuickWin(); return !!(w && !w.isDestroyed() && e.sender === w.webContents); };
  ipcMain.handle('aria:appearance-get', (e) => (any(e) ? publicState(isMain(e), isQuick(e)) : null));
  ipcMain.handle('aria:appearance-set', (e, patch) => {
    if (!fromSettings(e) || !patch || typeof patch !== 'object') return publicState();
    if (patch.bg) state.bg = cleanBg({ ...state.bg, ...patch.bg }, state.bg);
    if (patch.chat) state.chat = cleanChat({ ...state.chat, ...patch.chat }, state.chat);
    if (patch.typing) state.typing = cleanTyping({ ...state.typing, ...patch.typing }, state.typing);
    if (patch.schedule) { state.schedule = cleanSchedule({ ...state.schedule, ...patch.schedule }, state.schedule); lastPeriod = ''; tickSchedule(true); }
    if (patch.watch && typeof patch.watch.notify === 'boolean') state.watch.notify = patch.watch.notify;
    if (patch.bg || patch.chat || patch.typing) state.theme = '';
    return commit();
  });
  ipcMain.handle('aria:appearance-theme', (e, id) => { if (fromSettings(e) && typeof id === 'string') applyTheme(id); return commit(); });
  ipcMain.handle('aria:appearance-save-theme', (e, name) => {
    if (!fromSettings(e)) return publicState();
    const id = 'my-' + crypto.randomBytes(4).toString('hex');
    const n = str(name, 40).trim() || `My theme ${state.saved.length + 1}`;
    state.saved.push({ id, name: n, bg: { ...state.bg, slides: [...state.bg.slides] }, chat: { ...state.chat }, typing: { ...state.typing } });
    state.theme = id;
    return { ...commit(), savedId: id };
  });
  ipcMain.handle('aria:appearance-delete-theme', (e, id) => {
    if (!fromSettings(e)) return publicState();
    state.saved = state.saved.filter((t) => t.id !== id);
    if (state.theme === id) state.theme = '';
    pruneMedia();
    return commit();
  });
  ipcMain.handle('aria:appearance-snapshot', (e) => (fromSettings(e) ? snapshot() : null));
  ipcMain.handle('aria:appearance-restore', (e, snap) => {
    if (!fromSettings(e) || !snap) return publicState();
    state.bg = cleanBg(snap.bg, state.bg); state.chat = cleanChat(snap.chat, state.chat); state.typing = cleanTyping(snap.typing, state.typing);
    state.theme = typeof snap.theme === 'string' ? snap.theme.slice(0, 40) : '';
    return commit();
  });
  ipcMain.handle('aria:appearance-reset', (e) => {
    if (!fromSettings(e)) return publicState();
    const d = DEFAULT();
    state.bg = { ...d.bg, image: state.bg.image, slides: state.bg.slides, video: state.bg.video, titlebar: state.bg.titlebar };
    state.chat = d.chat; state.typing = d.typing; state.theme = 'muse';
    return commit();
  });
  // New pictures/videos from Settings (file picker, drag and drop or paste).
  // mode: 'replace' sets them as the background, 'slides' adds them to the slideshow.
  ipcMain.handle('aria:appearance-add', async (e, items, mode) => {
    if (!fromSettings(e) || !Array.isArray(items)) return publicState();
    const { added, skipped } = await addBytes(items.slice(0, MAX_SLIDES));
    const err = skipped.length ? `${skipped.length === 1 ? `“${skipped[0]}” was` : `${skipped.length} files were`} skipped: not a picture or video Aria can show, or too large (40 MB pictures, 300 MB videos).` : '';
    if (!added.length) return { ...publicState(), error: err || 'Nothing to add.' };
    const vids = added.filter((m) => m.kind === 'video'), pics = added.filter((m) => m.kind === 'image');
    if (mode === 'slides' && pics.length) {
      state.bg.slides = [...state.bg.slides, ...pics.map((m) => m.id)].slice(-MAX_SLIDES); state.bg.type = 'slides';
    } else if (vids.length && !pics.length) {
      state.bg.video = vids[0].id; state.bg.type = 'video';
    } else if (pics.length > 1) {
      state.bg.slides = pics.map((m) => m.id); state.bg.type = 'slides';
    } else {
      state.bg.image = pics[0].id; state.bg.type = 'image';
    }
    state.bg.hidden = false;
    state.theme = '';
    pruneMedia();
    return { ...commit(), error: err || undefined, added: added.map((m) => m.id) };
  });
  // Show a recent picture/video again.
  ipcMain.handle('aria:appearance-use', (e, id) => {
    if (!fromSettings(e)) return publicState();
    const m = state.media.find((x) => x.id === id);
    if (!m) return publicState();
    if (m.kind === 'video') { state.bg.video = id; state.bg.type = 'video'; }
    else if (state.bg.type === 'slides') { if (!state.bg.slides.includes(id)) state.bg.slides = [...state.bg.slides, id].slice(-MAX_SLIDES); }
    else { state.bg.image = id; state.bg.type = 'image'; }
    state.bg.hidden = false; state.theme = '';
    touch([id]);
    pruneMedia();
    return commit();
  });
  // Take a picture/video off the background (it stays under Recent).
  ipcMain.handle('aria:appearance-remove-media', (e, id) => {
    if (!fromSettings(e)) return publicState();
    if (state.bg.image === id) state.bg.image = '';
    if (state.bg.video === id) state.bg.video = '';
    state.bg.slides = state.bg.slides.filter((s) => s !== id);
    touch([id]);
    pruneMedia();
    return commit();
  });
  // Delete a recent picture/video for good (only when nothing uses it).
  ipcMain.handle('aria:appearance-forget', (e, id) => {
    if (!fromSettings(e) || inUse().has(id)) return publicState();
    const m = state.media.find((x) => x.id === id);
    if (m) { deleteFile(m); state.media = state.media.filter((x) => x !== m); }
    return commit();
  });
  // Framing for one picture/video: position, zoom, rotation, flip.
  // which: 'main' (Aria's window) or 'quick' (Quick chat, its own shape and framing).
  ipcMain.handle('aria:appearance-frame', (e, id, frame, which) => {
    if (!fromSettings(e)) return publicState();
    const m = state.media.find((x) => x.id === id);
    if (m && frame && typeof frame === 'object') {
      if (which === 'quick') m.frameQ = cleanFrame({ ...(m.frameQ || m.frame), ...frame });
      else m.frame = cleanFrame({ ...m.frame, ...frame });
    }
    return commit();
  });
  // Aria's window size, so the framing preview has the same shape.
  ipcMain.handle('aria:appearance-window', (e, which) => {
    if (!fromSettings(e)) return null;
    const w = which === 'quick' ? ctx.getQuickWin() : ctx.getWin();
    const [cw, ch] = w && !w.isDestroyed() ? w.getContentSize() : which === 'quick' ? [440, 600] : [1280, 860];
    return { w: cw, h: ch };
  });
  // Raw bytes of one media file, for blob: URLs in the page or the preview.
  ipcMain.handle('aria:appearance-media', async (e, id) => {
    if (!any(e)) return null;
    const m = state.media.find((x) => x.id === id);
    if (!m) return null;
    try { return { mime: MIME[m.ext], bytes: await fs.promises.readFile(path.join(mediaDir(), `${m.id}.${m.ext}`)) }; } catch { return null; }
  });
  ipcMain.handle('aria:appearance-fonts', (e) => (any(e) ? fontFaces() : []));

  // Share themes as a file.
  ipcMain.handle('aria:appearance-export', async (e) => {
    if (!fromSettings(e)) return { ok: false };
    const r = await dialog.showSaveDialog(ctx.getSettingsWin(), { title: 'Export theme', defaultPath: 'my-aria-theme.ariatheme', filters: [{ name: 'Aria theme', extensions: ['ariatheme'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    const ids = [state.bg.image, state.bg.video, ...state.bg.slides].filter(Boolean);
    let total = 0;
    const media = [];
    for (const id of new Set(ids)) {
      const m = state.media.find((x) => x.id === id);
      if (!m) continue;
      total += m.size;
      if (total > 60 * 1024 * 1024) break;
      media.push({ ...m, data: fs.readFileSync(path.join(mediaDir(), `${m.id}.${m.ext}`)).toString('base64') });
    }
    fs.writeFileSync(r.filePath, JSON.stringify({ kind: 'aria-theme', v: 1, bg: state.bg, chat: state.chat, typing: state.typing, media }));
    return { ok: true, name: path.basename(r.filePath) };
  });
  ipcMain.handle('aria:appearance-import', async (e) => {
    if (!fromSettings(e)) return publicState();
    const r = await dialog.showOpenDialog(ctx.getSettingsWin(), { title: 'Import theme', properties: ['openFile'], filters: [{ name: 'Aria theme', extensions: ['ariatheme', 'json'] }] });
    if (r.canceled || !r.filePaths.length) return publicState();
    try {
      const st = fs.statSync(r.filePaths[0]);
      if (st.size > 90 * 1024 * 1024) throw new Error('size');
      const t = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      if (t.kind !== 'aria-theme') throw new Error('kind');
      const map = Object.create(null);
      fs.mkdirSync(mediaDir(), { recursive: true });
      for (const m of Array.isArray(t.media) ? t.media.slice(0, MAX_SLIDES + 2) : []) {
        const ext = String(m && m.ext || '').toLowerCase();
        if (![...IMAGE_EXT, ...VIDEO_EXT].includes(ext) || typeof m.data !== 'string') continue;
        const buf = Buffer.from(m.data, 'base64');
        if (buf.length < 17 || buf.length > (VIDEO_EXT.includes(ext) ? MAX_VIDEO : MAX_IMAGE) || !sameKind(ext === 'jpeg' ? 'jpg' : ext, sniff(buf))) continue;
        const id = crypto.randomBytes(8).toString('hex');
        fs.writeFileSync(path.join(mediaDir(), `${id}.${ext}`), buf);
        state.media.push(cleanMedia({ ...m, id, ext, size: buf.length, used: Date.now() }));
        if (typeof m.id === 'string') map[m.id] = id;
      }
      const bg = { ...t.bg, image: map[t.bg?.image] || '', video: map[t.bg?.video] || '', slides: (t.bg?.slides || []).map((x) => map[x]).filter(Boolean) };
      const name = str(path.basename(r.filePaths[0]).replace(/\.(ariatheme|json)$/i, ''), 40, 'Imported');
      const id = 'my-' + crypto.randomBytes(4).toString('hex');
      state.saved.push({ id, name, bg: cleanBg(bg), chat: cleanChat(t.chat), typing: cleanTyping(t.typing) });
      applyTheme(id);
      return { ...commit(), imported: name };
    } catch { return { ...publicState(), error: 'That file isn’t an Aria theme.' }; }
  });

  // Watcher reports from the page.
  ipcMain.on('aria:appearance-health', (e, h) => {
    if (!fromPage(e) || !h || typeof h !== 'object') return;
    const clean = (o) => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => /^[a-zA-Z]{2,20}$/.test(k) && ['ok', 'adapted', 'paused', 'idle'].includes(v)).slice(0, 20));
    state.health = { build: str(h.build, 80), checkedAt: Date.now(), hooks: clean(h.hooks), features: clean(h.features), relearned: num(h.relearned, 0, 50, 0) };
    if (h.learned && typeof h.learned === 'object') {
      const hooks = {};
      for (const [k, v] of Object.entries(h.learned)) if (/^[a-zA-Z]{2,20}$/.test(k) && typeof v === 'string' && v.length < 300) hooks[k] = v;
      state.learned = { build: str(h.build, 80), hooks };
    }
    save();
    const s = ctx.getSettingsWin();
    if (s && !s.isDestroyed()) s.webContents.send('aria:appearance-health', state.health);
  });
  ipcMain.on('aria:appearance-toggle-hidden', (e) => { if (fromPage(e)) { state.bg.hidden = !state.bg.hidden; commit(); } });
  // Fix a spot: Settings asks, the Muse window lets the user click the part, the page reports it.
  ipcMain.on('aria:appearance-spot-start', (e) => {
    if (!fromSettings(e)) return;
    const w = ctx.getWin();
    if (!w || w.isDestroyed()) return;
    if (w.isMinimized()) w.restore();
    w.show(); w.focus();
    w.webContents.send('aria:appearance-pick');
  });
  ipcMain.on('aria:appearance-spot-add', (e, p) => {
    if (!fromPage(e)) return;
    const spot = cleanSpot({ ...p, id: undefined, at: Date.now() });
    if (!spot) return;
    const same = (a) => a.tag === spot.tag && a.edge === spot.edge && a.cls.join(' ') === spot.cls.join(' ') && a.data.join(' ') === spot.data.join(' ');
    state.spots = [...state.spots.filter((a) => !same(a)), spot].slice(-MAX_SPOTS);
    commit();
    const s = ctx.getSettingsWin();
    if (s && !s.isDestroyed()) s.webContents.send('aria:appearance-spot-added', spot.label);
  });
  ipcMain.handle('aria:appearance-spot-remove', (e, id) => {
    if (!fromSettings(e)) return publicState();
    state.spots = id === '*' ? [] : state.spots.filter((a) => a.id !== id);
    return commit();
  });
  ipcMain.on('aria:appearance-recheck', (e) => {
    if (!fromSettings(e)) return;
    for (const w of [ctx.getWin(), ctx.getQuickWin()]) if (w && !w.isDestroyed()) w.webContents.send('aria:appearance-recheck');
  });

  tickSchedule(true);
  scheduleTimer = setInterval(() => tickSchedule(false), 30 * 1000);
}

// For main.js: the title-bar mode is read when the main window is created.
function titlebarWanted() { return !!state.bg.titlebar; }
function setTitlebarActive(on) { titlebarActive = !!on; }
function isHidden() { return !!state.bg.hidden; }
function setHidden(on) { state.bg.hidden = !!on; commit(); }

module.exports = { init, publicState, titlebarWanted, setTitlebarActive, isHidden, setHidden };
