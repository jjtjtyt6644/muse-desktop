// Appearance: Aria's restyling of the Muse page (background, glass panels,
// colours, fonts, typing animations, reply sound, day/night themes) and the
// compatibility watcher's state. Main-process side: storage, validation,
// media files and IPC. The page side lives in appearance-page.js.
const { app, ipcMain, dialog, nativeImage, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'];
const VIDEO_EXT = ['mp4', 'webm'];
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', mp4: 'video/mp4', webm: 'video/webm' };
const MAX_IMAGE = 40 * 1024 * 1024;
const MAX_VIDEO = 300 * 1024 * 1024;
const MAX_SLIDES = 12;

// Bundled fonts, offered by name. Files sit in assets/fonts.
const FONTS = {
  'Inter': [['inter-latin-400-normal', 400], ['inter-latin-500-normal', 500], ['inter-latin-600-normal', 600]],
  'Space Grotesk': [['space-grotesk-latin-500-normal', 500], ['space-grotesk-latin-600-normal', 600]],
  'Cascadia Code': [['cascadia-code-latin-400-normal', 400]],
};
const CHAT_FONTS = ['', 'Inter', 'Space Grotesk', 'Segoe UI', 'Georgia', 'system-ui'];
const CODE_FONTS = ['', 'Cascadia Code', 'Consolas'];
const STYLES = ['muse', 'fade', 'blur', 'type', 'glow'];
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
  bg: { type: 'none', gradient: 'mint', image: '', slides: [], video: '', fit: 'fill', dim: 40, blur: 0, panel: 78, panelBlur: 14, drift: false, slideSecs: 30 },
  chat: { accent: '', tint: true, font: '', codeFont: '', scale: 100, width: 0 },
  typing: { style: 'muse', speed: 3, caret: true, sound: 'off', volume: 40 },
  schedule: { on: false, day: 'mint', night: 'dusk', dayAt: '07:00', nightAt: '19:30' },
  watch: { notify: true },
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
  };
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
      && fs.existsSync(path.join(mediaDir(), `${m.id}.${m.ext}`))).map((m) => ({ id: m.id, ext: m.ext, kind: VIDEO_EXT.includes(m.ext) ? 'video' : 'image',
      name: str(m.name, 120, 'picture'), size: num(m.size, 0, MAX_VIDEO, 0), w: num(m.w, 0, 20000, 0), h: num(m.h, 0, 20000, 0) })) : [];
    state.saved = Array.isArray(saved.saved) ? saved.saved.filter((t) => t && isId(t.id)).slice(0, 40).map((t) => ({
      id: t.id, name: str(t.name, 40, 'My theme'), bg: cleanBg(t.bg), chat: cleanChat(t.chat), typing: cleanTyping(t.typing) })) : [];
    state.bg = cleanBg(saved.bg, d.bg);
    state.chat = cleanChat(saved.chat, d.chat);
    state.typing = cleanTyping(saved.typing, d.typing);
    state.schedule = cleanSchedule(saved.schedule, d.schedule);
    state.watch = { notify: saved.watch?.notify !== false };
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

// What the page and the settings window are told.
function publicState() {
  return {
    theme: state.theme, bg: state.bg, chat: state.chat, typing: state.typing, schedule: state.schedule, watch: state.watch,
    saved: state.saved.map((t) => ({ id: t.id, name: t.name, accent: t.chat.accent, bg: t.bg })),
    media: state.media, presets: PRESETS, gradients: GRADIENTS, learned: state.learned, health: state.health,
    fonts: { chat: CHAT_FONTS, code: CODE_FONTS },
  };
}
function targets() { return [ctx.getWin(), ctx.getQuickWin(), ctx.getSettingsWin()].filter((w) => w && !w.isDestroyed()); }
function broadcast() {
  const s = publicState();
  for (const w of targets()) w.webContents.send('aria:appearance-changed', s);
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
function imageSize(p) {
  try { const im = nativeImage.createFromPath(p); if (!im.isEmpty()) return im.getSize(); } catch {}
  return { width: 0, height: 0 };
}
function thumb(m) {
  if (m.kind !== 'image') return '';
  try {
    const im = nativeImage.createFromPath(path.join(mediaDir(), `${m.id}.${m.ext}`));
    if (im.isEmpty()) return '';
    return im.resize({ width: 640, quality: 'good' }).toDataURL();
  } catch { return ''; }
}
async function addMedia(paths) {
  fs.mkdirSync(mediaDir(), { recursive: true });
  const added = [];
  for (const p of paths) {
    const ext = path.extname(p).slice(1).toLowerCase();
    const kind = VIDEO_EXT.includes(ext) ? 'video' : IMAGE_EXT.includes(ext) ? 'image' : null;
    if (!kind) continue;
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (!st.isFile() || st.size === 0 || st.size > (kind === 'video' ? MAX_VIDEO : MAX_IMAGE)) continue;
    const id = crypto.randomBytes(8).toString('hex');
    const dest = path.join(mediaDir(), `${id}.${ext}`);
    await fs.promises.copyFile(p, dest);
    const sz = kind === 'image' ? imageSize(dest) : { width: 0, height: 0 };
    const m = { id, ext, kind, name: path.basename(p).slice(0, 120), size: st.size, w: sz.width, h: sz.height };
    state.media.push(m);
    added.push(m);
  }
  return added;
}
// Forget files nothing uses any more.
function pruneMedia() {
  const used = new Set([state.bg.image, state.bg.video, ...state.bg.slides]);
  for (const t of state.saved) [t.bg.image, t.bg.video, ...t.bg.slides].forEach((id) => used.add(id));
  state.media = state.media.filter((m) => {
    if (used.has(m.id)) return true;
    try { fs.unlinkSync(path.join(mediaDir(), `${m.id}.${m.ext}`)); } catch {}
    return false;
  });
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

  ipcMain.handle('aria:appearance-get', (e) => (any(e) ? publicState() : null));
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
    state.bg = { ...d.bg, image: state.bg.image, slides: state.bg.slides, video: state.bg.video };
    state.chat = d.chat; state.typing = d.typing; state.theme = 'muse';
    return commit();
  });
  // Pick pictures or a video. kind: 'image' | 'slides' | 'video'
  ipcMain.handle('aria:appearance-pick', async (e, kind) => {
    if (!fromSettings(e)) return publicState();
    const video = kind === 'video';
    const r = await dialog.showOpenDialog(ctx.getSettingsWin(), {
      title: video ? 'Choose a background video' : kind === 'slides' ? 'Choose pictures for the slideshow' : 'Choose a background picture',
      properties: kind === 'slides' ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: [video ? { name: 'Videos', extensions: VIDEO_EXT } : { name: 'Pictures', extensions: IMAGE_EXT }],
    });
    if (r.canceled || !r.filePaths.length) return publicState();
    const added = await addMedia(r.filePaths.slice(0, MAX_SLIDES));
    if (!added.length) return { ...publicState(), error: video ? 'That video is too large (300 MB max) or not MP4/WebM.' : 'Those files are too large (40 MB max) or not pictures.' };
    if (video) state.bg.video = added[0].id, state.bg.type = 'video';
    else if (kind === 'slides') state.bg.slides = [...state.bg.slides, ...added.map((m) => m.id)].slice(-MAX_SLIDES), state.bg.type = 'slides';
    else state.bg.image = added[0].id, state.bg.type = 'image';
    state.theme = '';
    pruneMedia();
    return commit();
  });
  ipcMain.handle('aria:appearance-remove-media', (e, id) => {
    if (!fromSettings(e)) return publicState();
    if (state.bg.image === id) state.bg.image = '';
    if (state.bg.video === id) state.bg.video = '';
    state.bg.slides = state.bg.slides.filter((s) => s !== id);
    pruneMedia();
    return commit();
  });
  ipcMain.handle('aria:appearance-thumbs', (e) => (fromSettings(e) ? Object.fromEntries(state.media.map((m) => [m.id, thumb(m)])) : {}));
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
      const map = {};
      fs.mkdirSync(mediaDir(), { recursive: true });
      for (const m of Array.isArray(t.media) ? t.media.slice(0, MAX_SLIDES + 2) : []) {
        const ext = String(m.ext || '').toLowerCase();
        if (![...IMAGE_EXT, ...VIDEO_EXT].includes(ext) || typeof m.data !== 'string') continue;
        const buf = Buffer.from(m.data, 'base64');
        if (!buf.length || buf.length > (VIDEO_EXT.includes(ext) ? MAX_VIDEO : MAX_IMAGE)) continue;
        const id = crypto.randomBytes(8).toString('hex');
        fs.writeFileSync(path.join(mediaDir(), `${id}.${ext}`), buf);
        const sz = VIDEO_EXT.includes(ext) ? { width: 0, height: 0 } : imageSize(path.join(mediaDir(), `${id}.${ext}`));
        state.media.push({ id, ext, kind: VIDEO_EXT.includes(ext) ? 'video' : 'image', name: str(m.name, 120, 'picture'), size: buf.length, w: sz.width, h: sz.height });
        map[m.id] = id;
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
  ipcMain.on('aria:appearance-recheck', (e) => {
    if (!fromSettings(e)) return;
    for (const w of [ctx.getWin(), ctx.getQuickWin()]) if (w && !w.isDestroyed()) w.webContents.send('aria:appearance-recheck');
  });

  tickSchedule(true);
  scheduleTimer = setInterval(() => tickSchedule(false), 30 * 1000);
}

module.exports = { init, publicState };
