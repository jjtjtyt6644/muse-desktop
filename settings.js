// Aria Settings window logic. Talks to the main process only through the
// window.aria bridge from preload-settings.js.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const api = window.aria;
const look = api.look;

const ACCENTS = [
  ['#b8f5d0', 'Mint'], ['#8ecbff', 'Sky'], ['#c4a8ff', 'Lavender'],
  ['#f7a8c4', 'Rose'], ['#ffd479', 'Amber'], ['#ff9f7a', 'Coral'],
];
const CHAT_ACCENTS = [
  ['#b8f5d0', 'Mint'], ['#9fd8ff', 'Sky'], ['#c9b8ff', 'Lavender'],
  ['#ffb3c7', 'Rose'], ['#ffc89a', 'Peach'], ['#e6e6e6', 'Silver'],
];
const KEYS = [
  [['Ctrl', 'Shift', 'A'], 'Show or hide Aria'],
  [['Alt', 'Space'], 'Quick chat over any app'],
  [['Ctrl', 'Shift', 'S'], 'Screenshot to clipboard and open Aria'],
  [['Ctrl', 'Shift', 'Q'], 'Paste clipboard into the message box'],
  [['Ctrl', 'Shift', 'M'], 'Mini always-on-top panel'],
  [['Ctrl', 'Shift', 'P'], 'Toggle always on top'],
  [['Ctrl', 'Shift', 'T'], 'Inspector'],
  [['Ctrl', 'Shift', 'K'], 'Command palette'],
  [['Ctrl', ','], 'This settings window (in Aria)'],
  [['Ctrl', '+ / − / 0'], 'Zoom in, out, reset'],
  [['Ctrl', 'F'], 'Find in page'],
  [['Ctrl', '/'], 'Shortcut list (in Aria)'],
  [['Ctrl', 'Alt', 'Shift', 'B'], 'Stop the GUI Bridge (works even with shortcuts off)'],
];
const STYLES = [['muse', 'Muse default'], ['fade', 'Fade up'], ['blur', 'Soft focus'], ['slide', 'Slide in'], ['rise', 'Rise'],
  ['ink', 'Ink'], ['glow', 'Glow'], ['word', 'Word by word'], ['type', 'Typewriter']];
const SPEEDS = ['Slowest', 'Slow', 'Normal', 'Fast', 'Fastest'];
const DUR = [700, 520, 380, 260, 170];
const TYPE_RATE = [28, 42, 62, 90, 135];
const FONT_STACK = {
  'Inter': '"Inter", "Segoe UI", system-ui, sans-serif', 'Space Grotesk': '"Space Grotesk", "Inter", system-ui, sans-serif',
  'Segoe UI': '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif', 'Georgia': 'Georgia, "Times New Roman", serif', 'system-ui': 'system-ui, sans-serif',
};
const FEATURES = [
  ['background', 'Background', 'Page layers made see-through'],
  ['bubbles', 'Chat bubbles', 'Glass panels and your message colour'],
  ['replyText', 'Reply text', 'Needed for typing animations'],
  ['messageBox', 'Message box', 'Glass and accent'],
  ['chatColumn', 'Chat column', 'Chat width'],
];
const CHIP = { ok: 'Matched', adapted: 'Re-learned', paused: 'Paused', idle: 'Not on screen' };
const ICON = {
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>',
  wait: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>',
  film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>',
};
const ZOOM_STEPS = [-3, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3];
const zoomPct = (lvl) => Math.round(Math.pow(1.2, lvl) * 100) + '%';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const FRAME0 = { x: 50, y: 50, zoom: 100, rot: 0, flip: false };

let current = {};
let L = null; // appearance state
let toastTimer = null;
let win = { w: 1280, h: 860 }; // Aria's main window, for preview shapes
let qwin = { w: 440, h: 600 }; // Quick chat
let frameWin = 'main'; // which window's framing the Position card edits
const editFrame = (m) => (m && (frameWin === 'quick' ? (m.frameQ || m.frame) : m.frame)) || FRAME0;

// ------------------------------------------------------------------ toast
function toast(text, undo, ms) {
  const t = $('#toast');
  $('#toast-text').textContent = text;
  t.querySelector('button')?.remove();
  if (undo) {
    const b = document.createElement('button');
    b.textContent = 'Undo';
    b.addEventListener('click', () => { t.classList.remove('show'); undo(); });
    t.appendChild(b);
  }
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms || (undo ? 6000 : 1800));
}

// ------------------------------------------------------------------ general settings
function apply(s) {
  current = s;
  document.documentElement.style.setProperty('--accent', s.accent || '#b8f5d0');
  $('#app').classList.toggle('rm', !!s.reduceMotion);
  $('#ver').textContent = 'v' + s.version;
  $('#about-ver').textContent = 'Version ' + s.version;
  $$('input[data-key]').forEach((cb) => { cb.checked = !!s[cb.dataset.key]; });
  $$('select[data-sel]').forEach((el) => { if (s[el.dataset.sel] != null) el.value = String(s[el.dataset.sel]); });
  const un = $('#uninstall-row'); if (un) un.hidden = s.installKind !== 'installed';
  $('#zoom').textContent = zoomPct(s.zoomLevel || 0);
  $$('#swatches .swatch').forEach((b) => b.classList.toggle('on', b.dataset.c === s.accent));
  const named = ACCENTS.find(([c]) => c === s.accent);
  $('#accent-name').textContent = named ? named[1] : s.accent;
  if (L) preview();
}
async function set(key, value, label) {
  apply(await api.setSetting(key, value));
  toast(label || 'Saved');
}

// ------------------------------------------------------------------ navigation
function movePill() {
  const on = $('.nav.on');
  if (on) $('#pill').style.transform = `translateY(${on.offsetTop}px)`;
}
let memTimer = null;
async function showMemory() {
  let m = null;
  try { m = await api.memory(); } catch {}
  if (!m) return;
  $('#mem-total').textContent = `${m.total} MB`;
  $('#mem-parts').textContent = `Muse page ${m.page} MB · graphics ${m.graphics} MB · Aria ${m.app} MB · other ${m.other} MB`;
}
function show(target) {
  const [sec, tab] = String(target || 'general').split('/');
  const btn = $$('.nav').find((b) => b.dataset.sec === sec);
  if (!btn) return;
  $$('.nav').forEach((b) => b.classList.toggle('on', b === btn));
  $$('section').forEach((s) => s.classList.toggle('on', s.dataset.sec === sec));
  document.body.dataset.sec = sec;
  if (sec === 'bridge') bridgeTab(tab || $('#b-tabs button.on')?.dataset.bt || 'overview');
  $('#content').scrollTop = 0;
  movePill();
  clearInterval(memTimer);
  if (sec === 'about') { showMemory(); memTimer = setInterval(showMemory, 3000); }
  if (sec === 'appearance') { showTab(tab === 'compat' || tab === 'schedule' ? 'more' : tab || $('.tab.on')?.dataset.tab || 'theme'); preview(); }
}
function showTab(id) {
  if (!$(`.tab[data-tab="${id}"]`)) id = 'theme';
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === id));
  $$('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === id));
  const top = $('.look-top');
  if ($('#content').scrollTop > top.offsetTop) $('#content').scrollTop = top.offsetTop;
  if (id === 'bg') renderFramer();
}

// ------------------------------------------------------------------ appearance: helpers
const getPath = (obj, p) => p.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
function patchFor(p, v) { const [a, b] = p.split('.'); return { [a]: { [b]: v } }; }
let sendTimer = null, pendingPatch = null;
function merge(a, b) { const o = { ...a }; for (const k of Object.keys(b)) o[k] = { ...(o[k] || {}), ...b[k] }; return o; }
async function save(patch, label, now) {
  // Local first so the previews react at once, then the main process.
  for (const [sec, vals] of Object.entries(patch)) L[sec] = { ...L[sec], ...vals };
  if (patch.bg || patch.chat || patch.typing) L.theme = '';
  preview(); renderThemes(); renderFramer();
  pendingPatch = pendingPatch ? merge(pendingPatch, patch) : patch;
  clearTimeout(sendTimer);
  const go = async () => { const p = pendingPatch; pendingPatch = null; if (!p) return; await look.set(p); if (label) toast(label); };
  if (now) await go(); else sendTimer = setTimeout(go, 140);
}
function fmt(p, v) {
  if (p === 'bg.dim' || p === 'bg.panel' || p === 'chat.scale' || p === 'typing.volume') return v + '%';
  if (p === 'chat.width') return v ? v + ' px' : 'Muse';
  if (p === 'typing.speed') return SPEEDS[v - 1];
  return v + ' px';
}
function fill(r) { r.style.setProperty('--fill', ((r.value - r.min) / (r.max - r.min) * 100) + '%'); }
function gradientCss(name) {
  const g = (L.gradients || {})[name] || ['#2f8a68', '#1d5470', '#0c1714'];
  return `radial-gradient(120% 90% at 18% 20%, ${g[0]} 0%, transparent 62%), radial-gradient(110% 90% at 88% 85%, ${g[1]} 0%, transparent 60%), ${g[2]}`;
}
const mediaById = (id) => (L.media || []).find((m) => m.id === id);
const themeName = (id) => (L.presets.find((p) => p.id === id) || L.saved.find((t) => t.id === id) || {}).name || id;
const bgOn = () => L.bg.type !== 'none' && !(L.bg.type === 'image' && !L.bg.image) && !(L.bg.type === 'slides' && !L.bg.slides.length) && !(L.bg.type === 'video' && !L.bg.video);
function lum(h) { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

// Pictures and videos as blob: URLs (thumbnails, previews). Videos load only when shown.
const urls = new Map(); // id -> url
const loading = new Map();
function mediaUrl(id) {
  if (urls.has(id)) return Promise.resolve(urls.get(id));
  if (loading.has(id)) return loading.get(id);
  const p = look.media(id).then((r) => {
    loading.delete(id);
    if (!r) return '';
    const u = URL.createObjectURL(new Blob([r.bytes], { type: r.mime }));
    urls.set(id, u);
    return u;
  });
  loading.set(id, p);
  return p;
}
function dropUrls() {
  const keep = new Set((L.media || []).map((m) => m.id));
  for (const [id, u] of urls) if (!keep.has(id)) { URL.revokeObjectURL(u); urls.delete(id); dims.delete(id); }
}
// Real (upright) size of each picture, measured once.
const dims = new Map();
async function dimsOf(m) {
  if (!m) return { w: 0, h: 0 };
  if (dims.has(m.id)) return dims.get(m.id);
  let d = { w: m.w, h: m.h };
  if (m.kind === 'image') {
    try { const r = await fetch(await mediaUrl(m.id)); const bm = await createImageBitmap(await r.blob()); d = { w: bm.width, h: bm.height }; bm.close(); } catch {}
  }
  dims.set(m.id, d);
  return d;
}

// ------------------------------------------------------------------ framing maths (same as the Muse page)
function frameLayout(bw, bh, iw, ih, fit, fr) {
  const turned = fr.rot % 180 !== 0;
  const pw = turned ? bh : bw, ph = turned ? bw : bh;
  iw = iw || pw; ih = ih || ph;
  const z = fr.zoom / 100;
  const s = fit === 'fit' ? Math.min(pw / iw, ph / ih) * z : fit === 'fill' ? Math.max(pw / iw, ph / ih) * z : z;
  const w = iw * s, h = ih * s;
  let u = fr.x, v = fr.y;
  if (fr.rot === 90) [u, v] = [v, 100 - u];
  else if (fr.rot === 180) [u, v] = [100 - u, 100 - v];
  else if (fr.rot === 270) [u, v] = [100 - v, u];
  if (fr.flip) u = 100 - u;
  return { pw, ph, w, h, s, turned, left: (pw - w) * u / 100, top: (ph - h) * v / 100,
    transform: `translate(-50%, -50%) rotate(${fr.rot}deg)${fr.flip ? ' scaleX(-1)' : ''}` };
}
// Draw one picture/video/gradient into a stage that stands for a window of `scale` × the real size.
function paint(stage, pic, video, opts) {
  const { bw, bh, m, url, d, gradient, scale } = opts;
  const fr = opts.fr || (m && m.frame) || FRAME0;
  const fit = gradient ? 'fill' : L.bg.fit;
  // "Actual size" and "Tile" are in screen pixels, so they shrink with the preview.
  const iw = (d.w || 0) * (fit === 'center' || fit === 'tile' ? scale : 1), ih = (d.h || 0) * (fit === 'center' || fit === 'tile' ? scale : 1);
  const Lay = frameLayout(bw, bh, gradient ? 0 : iw, gradient ? 0 : ih, fit, gradient ? FRAME0 : fr);
  pic.style.width = Lay.pw + 'px'; pic.style.height = Lay.ph + 'px'; pic.style.transform = Lay.transform;
  if (video && m && m.kind === 'video') {
    pic.style.background = '';
    video.hidden = false;
    Object.assign(video.style, { width: Lay.w + 'px', height: Lay.h + 'px', left: Lay.left + 'px', top: Lay.top + 'px' });
    return Lay;
  }
  if (video) { video.hidden = true; if (video.getAttribute('src')) { video.removeAttribute('src'); video.load(); } }
  if (gradient) { pic.style.background = gradient; return Lay; }
  pic.style.background = '';
  pic.style.backgroundImage = url ? `url("${url}")` : '';
  pic.style.backgroundSize = `${Lay.w}px ${Lay.h}px`;
  pic.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
  pic.style.backgroundPosition = `${Lay.left}px ${Lay.top}px`;
  return Lay;
}
function setVideo(video, url) { if (video.dataset.src !== url) { video.dataset.src = url; video.src = url; video.play().catch(() => {}); } }

// Average brightness, for "Keep text readable" (same rule as the Muse page).
const lumCache = new Map();
async function pictureBrightness(id) {
  if (lumCache.has(id)) return lumCache.get(id);
  let v = 0;
  try {
    const r = await fetch(await mediaUrl(id)); const bm = await createImageBitmap(await r.blob());
    const c = new OffscreenCanvas(24, 24), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bm, 0, 0, 24, 24); bm.close();
    const px = g.getImageData(0, 0, 24, 24).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) {
      const [rr, gg, bb] = [px[i], px[i + 1], px[i + 2]].map((x) => { x /= 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      sum += 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
    }
    v = sum / (px.length / 4);
  } catch {}
  lumCache.set(id, v);
  return v;
}
function effectiveDim(l) {
  const d = L.bg.dim;
  if (!L.bg.autoDim || !(l > 0.22)) return d;
  return Math.max(d, Math.min(75, Math.round((1 - 0.22 / l) * 100)));
}
// The picture the framing tools act on.
let frameSel = '';
function framedId() {
  const bg = L.bg;
  if (bg.type === 'image') return bg.image;
  if (bg.type === 'video') return bg.video;
  if (bg.type === 'slides') { if (!bg.slides.includes(frameSel)) frameSel = bg.slides[0] || ''; return frameSel; }
  return '';
}

// ------------------------------------------------------------------ appearance: preview
let pvToken = 0;
async function preview() {
  if (!L) return;
  const token = ++pvToken;
  const { bg, chat } = L;
  const pv = $('#pv'), stage = $('#pv-stage'), pic = $('#pv-pic'), video = $('#pv-video'), dimEl = $('#pv-dim');
  const on = bgOn() && !bg.hidden;
  const W = pv.offsetWidth || 900, k = W / (win.w || 1280);
  const bh = Math.round((win.h || 860) * k);
  const blur = on ? bg.blur * k : 0, pad = Math.ceil(blur * 2);
  stage.style.height = (bh + pad * 2) + 'px';
  stage.style.left = stage.style.right = `-${pad}px`;
  stage.style.filter = blur ? `blur(${blur.toFixed(1)}px)` : '';
  stage.classList.toggle('drift', on && bg.drift && !current.reduceMotion);
  let l = 0;
  const box = { bw: W + pad * 2, bh: bh + pad * 2, scale: k };
  if (!on) { paint(stage, pic, video, { ...box, gradient: 'transparent', d: {} }); }
  else if (bg.type === 'gradient') paint(stage, pic, video, { ...box, gradient: gradientCss(bg.gradient), d: {} });
  else {
    const id = bg.type === 'image' ? bg.image : bg.type === 'video' ? bg.video : (framedId() || bg.slides[0]);
    const m = mediaById(id);
    const url = id ? await mediaUrl(id) : '';
    const d = await dimsOf(m);
    if (token !== pvToken) return;
    if (m && m.kind === 'video') { setVideo(video, url); paint(stage, pic, video, { ...box, m, d: { w: video.videoWidth, h: video.videoHeight } }); video.onloadeddata = () => preview(); }
    else { paint(stage, pic, video, { ...box, m, url, d }); if (m) l = await pictureBrightness(m.id); }
  }
  if (token !== pvToken) return;
  const dimNow = on ? effectiveDim(l) : 0;
  dimEl.style.opacity = String(dimNow / 100);
  $('#dim-note').textContent = on && dimNow > bg.dim ? `Raised to ${dimNow}% for this picture to keep text readable` : 'Darken the background behind text';
  pv.classList.toggle('pv-glass', on);
  const al = on ? bg.panel / 100 : 1;
  pv.style.setProperty('--pv-panel', on ? `rgba(31,31,32,${al})` : '#1f1f20');
  pv.style.setProperty('--pv-panel2', on ? `rgba(31,31,32,${al})` : 'rgba(56,56,56,.8)');
  pv.style.setProperty('--pv-pblur', (bg.panelBlur * k).toFixed(1) + 'px');
  $('.pv-rail').style.background = on ? (bg.cover ? `rgba(31,31,32,${(al * 0.42).toFixed(2)})` : `rgba(31,31,32,${al})`) : '#181819';
  const accent = chat.accent || '#4b93ff';
  pv.style.setProperty('--pv-accent', accent);
  const user = $('#pv-user');
  if (chat.accent && chat.tint) { user.style.background = chat.accent; user.style.color = lum(chat.accent) > 0.45 ? '#0b1510' : '#fff'; }
  else { user.style.background = ''; user.style.color = ''; }
  const col = $('#pv-col');
  col.style.fontFamily = chat.font ? FONT_STACK[chat.font] : '';
  col.style.setProperty('--pv-scale', String(chat.scale / 100));
  col.style.setProperty('--pv-width', chat.width ? Math.max(34, Math.min(96, 62 * chat.width / 768)) + '%' : '62%');
  if (!demoTimer) playDemo();
}

// Plays a reply into an element the way Aria animates it in Muse.
const REPLY = 'Start slow: coffee by the window, |a short walk| before noon, then a long lunch with no screens. Leave the evening open.';
// Typing cursor in the preview: sits right after the last visible letter, glides
// along as words appear and blinks once it has caught up (same as in Muse).
const cursors = new Map(); // element -> { cur, t0, end, x, y, movedAt }
let cursorRaf = 0;
function stopCursor(el) { const c = cursors.get(el); if (c) { c.cur.remove(); cursors.delete(el); } }
function startCursor(el, t0, lag) {
  stopCursor(el);
  const cur = document.createElement('i');
  cur.className = 'pv-cursor';
  el.style.position = 'relative';
  el.appendChild(cur);
  cursors.set(el, { cur, t0, lag });
  if (!cursorRaf) cursorRaf = requestAnimationFrame(cursorLoop);
}
function cursorLoop() {
  cursorRaf = 0;
  const now = performance.now();
  for (const [el, c] of cursors) {
    if (!c.cur.isConnected) { cursors.delete(el); continue; }
    const at = now - c.t0;
    let next = null, prev = null;
    for (const sp of el.querySelectorAll('.aw')) { if (+sp.dataset.t + c.lag <= at) prev = sp; else { next = sp; break; } }
    const lift = (n) => parseFloat(getComputedStyle(n).top) || 0;
    let r = null, x, y;
    if (next) { r = next.getClientRects()[0]; if (r) { x = r.left - 3; y = r.top - lift(next); } }
    else if (prev) { const rs = prev.getClientRects(); r = rs[rs.length - 1]; if (r) { x = r.right - (/\s$/.test(prev.textContent) ? Math.min(r.width, 4) : 0); y = r.top - lift(prev); } }
    if (!r) { c.cur.style.opacity = '0'; continue; }
    const box = el.getBoundingClientRect(), h = Math.round(r.height * 0.78);
    const cx = Math.round(x - box.left + 1), cy = Math.round(y - box.top + (r.height - h) / 2);
    if (cx !== c.x || cy !== c.y) {
      c.cur.style.transition = c.y == null || Math.abs(cy - c.y) > 2 || current.reduceMotion ? 'none' : 'transform .11s var(--ease)';
      c.cur.style.transform = `translate(${cx}px, ${cy}px)`;
      c.cur.style.height = h + 'px';
      c.x = cx; c.y = cy; c.movedAt = now;
    }
    c.cur.style.opacity = '1';
    c.cur.classList.toggle('idle', now - (c.movedAt || 0) > 450);
  }
  if (cursors.size) cursorRaf = requestAnimationFrame(cursorLoop);
}
function animateInto(el, text, style, speed, caret, linkify) {
  el.className = el.className.replace(/\bfx-\w+/g, '').trim() + ' fx-' + style;
  el.style.setProperty('--pv-dur', DUR[speed - 1] + 'ms');
  el.textContent = '';
  const parts = text.split('|');
  const plain = parts.join('');
  const linkStart = linkify ? parts[0].length : -1, linkEnd = linkify ? linkStart + parts[1].length : -1;
  const units = style === 'type' ? [...plain] : plain.match(/\S+\s*/g) || [];
  let t = 0, pos = 0, last = null, chunk = 0, link = null;
  const t0 = performance.now();
  const stagger = Math.min(45, DUR[speed - 1] / 6);
  for (const u of units) {
    const sp = document.createElement('span');
    sp.className = 'aw';
    sp.textContent = u;
    if (style === 'type') t += (/\s/.test(u) ? 0.4 : 1) * 1000 / TYPE_RATE[speed - 1];
    else if (style === 'word') t += 1000 / (TYPE_RATE[speed - 1] / 5.5);
    else { if (chunk % 3 === 0) t += 140; else t += stagger; chunk++; } // Muse sends a few words at a time
    sp.style.animationDelay = Math.round(t) + 'ms';
    sp.dataset.t = String(t);
    if (pos >= linkStart && pos < linkEnd) { if (!link) { link = document.createElement('a'); el.appendChild(link); } link.appendChild(sp); }
    else { link = null; el.appendChild(sp); }
    pos += u.length;
    last = sp;
  }
  if (caret && last && style !== 'muse') startCursor(el, t0, style === 'type' || style === 'word' ? 0 : DUR[speed - 1] * ({ glow: 0.5, ink: 0.4, rise: 0.6 }[style] || 0.45));
  else stopCursor(el);
  return t + DUR[speed - 1] * ({ glow: 2.4, ink: 2.2, rise: 1.4 }[style] || 1);
}
let demoTimer = null, demoKey = '';
function playDemo() {
  clearTimeout(demoTimer);
  const style = current.reduceMotion ? 'muse' : L.typing.style;
  demoKey = style + L.typing.speed + L.typing.caret;
  const total = animateInto($('#pv-agent'), REPLY, style, L.typing.speed, L.typing.caret, true);
  demoTimer = setTimeout(playDemo, total + 2600);
}
let cardTimer = null;
function playCards() {
  clearTimeout(cardTimer);
  $$('.style').forEach((b) => animateInto($('.demo', b), 'Hello there, how are you', b.dataset.s, 3, false, false));
  cardTimer = setTimeout(playCards, 3400);
}

// ------------------------------------------------------------------ framing card
let fToken = 0;
async function renderFramer() {
  if (!L) return;
  const card = $('#frame-card');
  const id = framedId(), m = mediaById(id);
  card.hidden = !m;
  if (!m) return;
  const token = ++fToken;
  // Same shape as the window being framed (Aria's main window or Quick chat).
  const W = frameWin === 'quick' ? qwin : win;
  const ratio = (W.h || 860) / (W.w || 1280);
  const bh = Math.round(Math.min(300, Math.max(190, 300 * ratio))), bw = Math.round(Math.min(340, bh / ratio));
  const box = $('#fbox');
  box.style.width = bw + 'px'; box.style.height = bh + 'px';
  const k = bw / (W.w || 1280);
  const stage = $('#fstage'), blur = L.bg.blur * k, pad = Math.ceil(blur * 2);
  stage.style.inset = `-${pad}px`;
  stage.style.filter = blur ? `blur(${blur.toFixed(1)}px)` : '';
  const url = await mediaUrl(id);
  const d = await dimsOf(m);
  if (token !== fToken) return;
  const vid = $('#fvid');
  let Lay;
  if (m.kind === 'video') { setVideo(vid, url); Lay = paint(stage, $('#fpic'), vid, { bw: bw + pad * 2, bh: bh + pad * 2, m, fr: editFrame(m), d: { w: vid.videoWidth, h: vid.videoHeight }, scale: k }); vid.onloadeddata = () => renderFramer(); }
  else Lay = paint(stage, $('#fpic'), vid, { bw: bw + pad * 2, bh: bh + pad * 2, m, fr: editFrame(m), url, d, scale: k });
  framerLayout = { Lay, bw, bh };
  const fr = editFrame(m);
  $$('#frame-win button').forEach((b) => b.classList.toggle('on', b.dataset.v === frameWin));
  $('#frame-win').hidden = L.bg.quick === false;
  $('#frame-for').textContent = L.bg.type === 'slides' ? `Slide ${L.bg.slides.indexOf(id) + 1} of ${L.bg.slides.length}` : '';
  const z = $('#f-zoom'), zn = $('#f-zoom-n');
  if (document.activeElement !== z) z.value = String(fr.zoom);
  if (document.activeElement !== zn) zn.value = String(fr.zoom);
  fill(z);
  $('#f-flip').classList.toggle('on', !!fr.flip);
  $$('#anchors button').forEach((b) => b.classList.toggle('on', +b.dataset.x === fr.x && +b.dataset.y === fr.y));
  $$('#bg-fit button').forEach((b) => b.classList.toggle('on', b.dataset.v === L.bg.fit));
}
let framerLayout = null, frameSend = null, framePending = {};
// Change the framing of the picture in view: local first, saved shortly after.
function setFrame(patch, label) {
  const id = framedId(), m = mediaById(id);
  if (!m) return;
  const which = frameWin;
  if (which === 'quick') m.frameQ = { ...editFrame(m), ...patch }; else m.frame = { ...(m.frame || FRAME0), ...patch };
  framePending = { ...framePending, ...patch };
  preview(); renderFramer();
  clearTimeout(frameSend);
  frameSend = setTimeout(async () => { const p = framePending; framePending = {}; await look.frame(id, p, which); if (label) toast(label); }, 160);
}

// ------------------------------------------------------------------ appearance: render
function renderThemes() {
  const card = (t, preset) => {
    const bg = t.bg || {};
    let sw = '#181819';
    if (bg.type === 'gradient') sw = gradientCss(bg.gradient);
    else if (bg.type === 'image' && urls.has(bg.image)) sw = `url("${urls.get(bg.image)}") center / cover`;
    else if (bg.type === 'slides' && urls.has((bg.slides || [])[0])) sw = `url("${urls.get(bg.slides[0])}") center / cover`;
    const accent = (preset ? t.chat.accent : t.accent) || '';
    return `<button class="theme${L.theme === t.id ? ' on' : ''}" data-id="${esc(t.id)}" aria-pressed="${L.theme === t.id}">
      <div class="sw2${t.id === 'muse' ? ' blank' : ''}" style="background:${esc(sw)}">${accent ? `<i style="background:${esc(accent)}"></i>` : ''}</div>
      <span class="n">${esc(t.name)}<small>${esc(preset ? t.note : 'Saved theme')}</small></span>
      ${preset ? '' : `<span class="del" role="button" tabindex="0" data-del="${esc(t.id)}" aria-label="Delete ${esc(t.name)}">${ICON.x}</span>`}</button>`;
  };
  const html = L.presets.map((p) => card(p, true)).join('') + L.saved.map((t) => card(t, false)).join('');
  if ($('#themes').innerHTML !== html) $('#themes').innerHTML = html;
  const opts = [...L.presets, ...L.saved].map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  for (const id of ['#sched-day', '#sched-night']) { const s = $(id); if (s.innerHTML !== opts) s.innerHTML = opts; }
}
function metaLine(m) {
  const d = dims.get(m.id) || { w: m.w, h: m.h };
  return `${d.w ? `${d.w} × ${d.h} · ` : ''}${mb(m.size)}${m.kind === 'video' ? ' · plays muted, on a loop' : ''}`;
}
function dropZone(kind) {
  const what = kind === 'video' ? 'a video' : kind === 'slides' ? 'pictures for a slideshow' : 'a picture or GIF';
  return `<div class="drop">${ICON.upload}<b>Drop ${what} here</b>
    <span>${kind === 'video' ? 'MP4, WebM or MOV, up to 300 MB. Plays muted on a loop' : 'Or paste one with Ctrl+V. PNG, JPG, GIF, WebP, AVIF, BMP or SVG, up to 40 MB'}</span>
    <button class="btn primary" data-browse="${kind}">Choose ${kind === 'video' ? 'video' : kind === 'slides' ? 'pictures' : 'file'}…</button></div>`;
}
async function renderMedia() {
  const { bg } = L;
  const media = $('#bg-media');
  const isMedia = ['image', 'slides', 'video'].includes(bg.type);
  $('#bg-gradient').hidden = bg.type !== 'gradient';
  $$('#bg-type button').forEach((b) => b.classList.toggle('on', b.dataset.v === bg.type));
  $$('#grads .grad').forEach((b) => { b.style.background = gradientCss(b.dataset.g); b.classList.toggle('on', b.dataset.g === bg.gradient); });
  $('#bg-slidesecs').value = String(bg.slideSecs);
  $('#slide-row').hidden = bg.type !== 'slides';
  $('#look-card').hidden = bg.type === 'none';
  let html = '';
  if (bg.type === 'image' || bg.type === 'video') {
    const m = mediaById(bg.type === 'image' ? bg.image : bg.video);
    if (!m) html = dropZone(bg.type);
    else {
      if (m.kind === 'image') { await mediaUrl(m.id); await dimsOf(m); }
      const th = m.kind === 'video' ? `<div class="th">${ICON.film}</div>` : `<div class="th" style="background-image:url('${urls.get(m.id) || ''}')"></div>`;
      html = `<div class="media">${th}<div class="txt"><b>${esc(m.name)}${m.anim ? '<span class="tag">GIF</span>' : ''}</b><span class="mono">${metaLine(m)}</span></div>
        <button class="btn" data-browse="${bg.type}">Change…</button><button class="btn quiet" data-remove="${m.id}">Remove</button></div>`;
    }
  } else if (bg.type === 'slides') {
    if (!bg.slides.length) html = dropZone('slides');
    else {
      await Promise.all(bg.slides.map((id) => mediaUrl(id)));
      const sel = framedId();
      html = `<div class="slides">${bg.slides.map((id, i) => `<div class="slide${id === sel ? ' sel' : ''}" role="button" tabindex="0" data-slide="${id}" aria-label="Slide ${i + 1}, select to frame it" style="background-image:url('${urls.get(id) || ''}')"><button class="x" data-remove="${id}" aria-label="Remove slide ${i + 1}">${ICON.x}</button></div>`).join('')}
        ${bg.slides.length < 12 ? '<button class="slide add" data-browse="slides">Add pictures…</button>' : ''}</div>`;
    }
  }
  if (!isMedia) html = '';
  if (media.dataset.html !== html) { media.innerHTML = html; media.dataset.html = html; }
  // Recent: earlier pictures and videos, one click to bring back.
  const used = new Set([bg.image, bg.video, ...bg.slides]);
  const recent = isMedia ? (L.media || []).filter((m) => !used.has(m.id) && (bg.type === 'video' ? m.kind === 'video' : m.kind === 'image')).sort((a, b) => b.used - a.used) : [];
  await Promise.all(recent.filter((m) => m.kind === 'image').map((m) => mediaUrl(m.id)));
  const rhtml = recent.length ? `<div class="recent"><h3>Recent</h3><div class="row">${recent.map((m) => `<div class="slide" role="button" tabindex="0" data-use="${m.id}" title="${esc(m.name)}" aria-label="Use ${esc(m.name)}"
      style="${m.kind === 'image' ? `background-image:url('${urls.get(m.id) || ''}')` : ''}">${m.kind === 'video' ? `<span class="film">${ICON.film}</span>` : ''}<button class="x" data-forget="${m.id}" aria-label="Delete ${esc(m.name)}">${ICON.x}</button></div>`).join('')}</div></div>` : '';
  const rec = $('#bg-recent');
  if (rec.dataset.html !== rhtml) { rec.innerHTML = rhtml; rec.dataset.html = rhtml; }
  renderFramer();
}
function renderLook() {
  if (!L) return;
  renderThemes(); // fills the schedule pickers, so it must run before their values are set
  const active = document.activeElement;
  $$('input[data-look]').forEach((r) => {
    const v = getPath(L, r.dataset.look);
    if (r.dataset.look === 'chat.width') { if (r !== active) r.value = String(v || 768); }
    else if (r !== active) r.value = String(v);
    fill(r);
  });
  $$('[data-val]').forEach((s) => { s.textContent = fmt(s.dataset.val, getPath(L, s.dataset.val)); });
  $$('input[data-num]').forEach((n) => { if (n !== active) n.value = String(getPath(L, n.dataset.num)); });
  $$('input[data-lookbool]').forEach((c) => { c.checked = !!getPath(L, c.dataset.lookbool); });
  $$('select[data-lookpick]').forEach((s) => { const v = getPath(L, s.dataset.lookpick); if (s !== active) s.value = String(v); });
  $$('input[data-looktime]').forEach((t) => { if (t !== active) t.value = getPath(L, t.dataset.looktime); });
  // Chat accent
  $$('#chat-swatches .swatch[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c === L.chat.accent));
  const named = CHAT_ACCENTS.find(([c]) => c === L.chat.accent);
  $('#chat-swatches .custom').classList.toggle('on', !!L.chat.accent && !named);
  $('#chat-accent-name').textContent = !L.chat.accent ? 'Muse default' : named ? named[1] : L.chat.accent.toUpperCase();
  $('#accent-from-bg').hidden = !(['image', 'slides'].includes(L.bg.type) && bgOn());
  $$('#width-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === (L.chat.width ? 'custom' : 'muse')));
  $('#width-slider').style.visibility = L.chat.width ? 'visible' : 'hidden';
  $$('.style').forEach((b) => b.classList.toggle('on', b.dataset.s === L.typing.style));
  // Title bar: takes effect when Aria restarts.
  const pending = !!L.bg.titlebar !== !!(L.chrome && L.chrome.titlebarActive);
  $('#tb-restart').hidden = !pending;
  $('#tb-note').textContent = pending ? (L.bg.titlebar ? 'Restart Aria to move the background under the title bar' : 'Restart Aria to bring the normal title bar back')
    : 'The background fills Aria’s title bar as well';
  // Schedule
  $$('[data-sched]').forEach((r) => r.classList.toggle('off', !L.schedule.on));
  if (L.schedule.on) {
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    const t = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
    const d = t(L.schedule.dayAt), n = t(L.schedule.nightAt);
    const day = d <= n ? (mins >= d && mins < n) : !(mins >= n && mins < d);
    $('#sched-now').textContent = day ? `Now: ${themeName(L.schedule.day)}. ${themeName(L.schedule.night)} from ${L.schedule.nightAt}`
      : `Now: ${themeName(L.schedule.night)}. ${themeName(L.schedule.day)} from ${L.schedule.dayAt}`;
  } else $('#sched-now').textContent = 'Switch looks automatically at set times';
  renderMedia().then(() => renderThemes());
  renderHealth(L.health);
  renderSpots();
  preview();
}
function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 50) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
function renderSpots() {
  const spots = (L && L.spots) || [];
  const html = spots.length ? spots.slice().reverse().map((p) => `<div class="spot"><div class="txt"><b>${esc(p.label)}</b><span>left in Muse’s style · ${ago(p.at)}</span></div>
      <button class="btn quiet" data-unfix="${esc(p.id)}">Undo</button></div>`).join('')
    + (spots.length > 1 ? '<div class="spots-foot"><button class="btn quiet" data-unfix="*">Undo all</button></div>' : '') : '';
  const box = $('#spots');
  if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
}
function renderHealth(h) {
  const ic = $('#h-ic'), rows = $('#h-rows');
  if (!h || !h.features) {
    ic.className = 'ic idle'; ic.innerHTML = ICON.wait;
    $('#h-title').textContent = 'Waiting for Muse';
    $('#h-sub').textContent = 'Open a chat in Aria and the check runs by itself.';
    rows.innerHTML = FEATURES.map(([, n, d]) => `<div class="item"><div class="txt"><b>${n}</b><span class="d">${d}</span></div><span class="chip idle">Not checked</span></div>`).join('');
    $('#compat-dot').hidden = true;
    return;
  }
  const vals = FEATURES.map(([k]) => h.features[k] || 'idle');
  const paused = vals.filter((v) => v === 'paused').length;
  const adapted = vals.filter((v) => v === 'adapted').length;
  const kind = paused ? 'paused' : adapted ? 'adapted' : 'ok';
  ic.className = 'ic ' + kind;
  ic.innerHTML = paused ? ICON.warn : ICON.check;
  $('#h-title').textContent = paused ? `Aria paused ${paused} style${paused > 1 ? 's' : ''} it couldn’t match` : adapted ? `Working with the latest Muse (${adapted} part${adapted > 1 ? 's' : ''} re-learned)` : 'Working with the latest Muse';
  $('#h-sub').innerHTML = `Muse build <span class="mono">${esc(((h.build || '').match(/commit=([0-9a-z]+)/i) || [, h.build || 'unknown'])[1].slice(0, 7))}</span> · checked ${ago(h.checkedAt || Date.now())}`;
  rows.innerHTML = FEATURES.map(([k, n, d], i) => `<div class="item"><div class="txt"><b>${n}</b><span class="d">${d}</span></div><span class="chip ${vals[i]}">${CHIP[vals[i]]}</span></div>`).join('');
  $('#compat-dot').hidden = !paused;
}

// ------------------------------------------------------------------ adding pictures and videos
const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/bmp': 'bmp',
  'image/svg+xml': 'svg', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v' };
const VIDEO = ['mp4', 'webm', 'mov', 'm4v'];
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));
// Photo rotation stored by phones and cameras (EXIF), 1 = upright.
function exifOrientation(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < b.length) {
    if (b[i] !== 0xff) return 1;
    const marker = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (marker === 0xe1 && ascii(b, i + 4, 4) === 'Exif') {
      const t = i + 10, le = ascii(b, t, 2) === 'II';
      const u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
      const ifd = t + u32(t + 4), n = u16(ifd);
      for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (u16(e) === 0x0112) return u16(e + 8) || 1; }
      return 1;
    }
    if (marker === 0xda) return 1;
    i += 2 + len;
  }
  return 1;
}
function isAnimated(ext, b) {
  if (ext === 'gif') { let n = 0; for (let i = 0; i + 2 < b.length && n < 2; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 0x04) n++; return n > 1; }
  if (ext === 'png') { const s = ascii(b, 0, Math.min(b.length, 4096)); const a = s.indexOf('acTL'), d = s.indexOf('IDAT'); return a > 0 && (d < 0 || a < d); }
  if (ext === 'webp') return ascii(b, 0, Math.min(b.length, 64)).includes('ANIM');
  return false;
}
// Ready a file for Aria: photos turned upright, very large pictures shrunk to
// screen size (the original file is never changed), SVGs drawn as pictures.
async function prepareFile(file) {
  let name = file.name || 'Pasted picture';
  let ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1]?.toLowerCase() || MIME_EXT[file.type] || '';
  if (ext === 'jpeg') ext = 'jpg';
  if (ext === 'heic' || ext === 'heif') throw new Error('HEIC photos can’t be shown yet. Save it as JPG first');
  if (VIDEO.includes(ext)) {
    if (file.size > 300 * 1048576) throw new Error(`“${name}” is over 300 MB`);
    return { name, ext, bytes: new Uint8Array(await file.arrayBuffer()), w: 0, h: 0 };
  }
  if (!['png', 'jpg', 'gif', 'webp', 'avif', 'bmp', 'svg'].includes(ext)) throw new Error(`“${name}” isn’t a picture or video Aria can show`);
  if (file.size > 40 * 1048576) throw new Error(`“${name}” is over 40 MB`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isAnimated(ext, bytes)) {
    const bm = await createImageBitmap(file); const r = { name, ext, bytes, w: bm.width, h: bm.height, anim: true }; bm.close(); return r;
  }
  // No bigger than this screen (at least 1920), so it costs no more memory than it shows.
  const cap = Math.min(3840, Math.max(1920, Math.round(Math.max(screen.width, screen.height) * (devicePixelRatio || 1))));
  let src, w, h;
  if (ext === 'svg') {
    const u = URL.createObjectURL(file), img = new Image();
    img.src = u;
    try { await img.decode(); } finally { URL.revokeObjectURL(u); }
    const iw = img.naturalWidth || 1920, ih = img.naturalHeight || 1080, k = cap / Math.max(iw, ih);
    src = img; w = Math.round(iw * k); h = Math.round(ih * k);
  } else {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    w = src.width; h = src.height;
  }
  const turned = ext === 'jpg' && exifOrientation(bytes) > 1;
  const big = Math.max(w, h) > cap;
  const heavy = ext !== 'jpg' && bytes.length > 1048576; // large PNGs and the like become WebP
  if (!big && !turned && !heavy && ext !== 'bmp' && ext !== 'svg') { src.close?.(); return { name, ext, bytes, w, h }; }
  const k = big && ext !== 'svg' ? cap / Math.max(w, h) : 1;
  const cw = Math.round(w * k), ch = Math.round(h * k);
  const c = new OffscreenCanvas(cw, ch), g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, cw, ch);
  src.close?.();
  const outExt = ext === 'jpg' ? 'jpg' : 'webp';
  const blob = await c.convertToBlob({ type: outExt === 'jpg' ? 'image/jpeg' : 'image/webp', quality: 0.9 });
  name = name.replace(/\.[a-z0-9]+$/i, '') + '.' + outExt;
  return { name, ext: outExt, bytes: new Uint8Array(await blob.arrayBuffer()), w: cw, h: ch };
}
let adding = false;
async function addFiles(files, mode) {
  files = [...files].filter(Boolean);
  if (!files.length || adding) return;
  adding = true;
  showTab('bg');
  toast(files.length > 1 ? `Adding ${files.length} files…` : 'Adding…', null, 20000);
  const items = [], errors = [];
  for (const f of files.slice(0, 12)) { try { items.push(await prepareFile(f)); } catch (e) { errors.push(e.message); } }
  adding = false;
  if (!items.length) { toast(errors[0] || 'Nothing to add', null, 4000); return; }
  const snap = await look.snapshot();
  const r = await look.add(items, mode);
  await setLook(r);
  if (r.error || errors.length) toast(errors[0] || r.error, null, 5000);
  else toast(items.length > 1 ? `${items.length} pictures added` : 'Background updated', async () => setLook(await look.restore(snap), 'Restored'));
}
function browse(kind) {
  const input = $('#file');
  input.accept = kind === 'video' ? 'video/mp4,video/webm,video/quicktime,.mov,.m4v' : kind === 'slides' ? 'image/*,.svg' : 'image/*,.svg,video/mp4,video/webm,video/quicktime,.mov,.m4v';
  input.multiple = kind === 'slides';
  input.dataset.mode = kind === 'slides' ? 'slides' : 'replace';
  input.value = '';
  input.click();
}

// A soft accent taken from the picture: its most common vivid colour, lightened to read well.
async function accentFromPicture() {
  const id = L.bg.type === 'image' ? L.bg.image : framedId();
  if (!id) return '';
  const r = await fetch(await mediaUrl(id)); const bm = await createImageBitmap(await r.blob());
  const c = new OffscreenCanvas(48, 48), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bm, 0, 0, 48, 48); bm.close();
  const px = g.getImageData(0, 0, 48, 48).data, buckets = Array.from({ length: 24 }, () => ({ w: 0, s: 0 }));
  for (let i = 0; i < px.length; i += 4) {
    const rr = px[i] / 255, gg = px[i + 1] / 255, bb = px[i + 2] / 255, mx = Math.max(rr, gg, bb), mn = Math.min(rr, gg, bb), l = (mx + mn) / 2, d = mx - mn;
    if (d < 0.08 || l < 0.12 || l > 0.92) continue;
    const s = d / (1 - Math.abs(2 * l - 1));
    let hh = mx === rr ? ((gg - bb) / d) % 6 : mx === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4;
    hh = (hh * 60 + 360) % 360;
    const bk = buckets[Math.floor(hh / 15)]; bk.w += s; bk.s += s * s; bk.h = (bk.h || 0) + hh * s;
  }
  const best = buckets.reduce((a, b) => (b.w > a.w ? b : a));
  if (!best.w) return '#e6e6e6';
  const hue = best.h / best.w, sat = Math.min(0.75, Math.max(0.45, best.s / best.w));
  // hsl(hue, sat, 78%) as hex
  const l = 0.78, a = sat * Math.min(l, 1 - l), f = (n) => { const k = (n + hue / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return '#' + [f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ sound (same synth as in Muse)
let audio = null;
function playSound(kind, volume) {
  if (!kind || kind === 'off') return;
  audio = audio || new AudioContext();
  const t = audio.currentTime, out = audio.createGain();
  out.gain.value = (volume / 100) * 0.5;
  out.connect(audio.destination);
  const tone = (freq, start, len, peak, to) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.setValueAtTime(freq, t + start);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + start + len * 0.6);
    g.gain.setValueAtTime(0.0001, t + start);
    g.gain.exponentialRampToValueAtTime(peak, t + start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + start + len);
    o.connect(g); g.connect(out); o.start(t + start); o.stop(t + start + len + 0.05);
  };
  if (kind === 'chime') { tone(880, 0, 0.9, 0.5); tone(1318.5, 0.09, 1.1, 0.4); }
  if (kind === 'pop') tone(620, 0, 0.16, 0.7, 180);
  if (kind === 'bell') { tone(660, 0, 2.2, 0.5); tone(1320, 0, 1.4, 0.18); tone(1980, 0, 0.9, 0.08); }
}

// ------------------------------------------------------------------ appearance: wiring
async function setLook(s, label) {
  if (!s) return;
  L = s;
  dropUrls();
  renderLook();
  if (s.error) toast(s.error, null, 5000);
  else if (label) toast(label);
}
function buildLook() {
  $('#grads').innerHTML = ['mint', 'dusk', 'ocean', 'ember'].map((g) => `<button class="grad" data-g="${g}" aria-label="${g[0].toUpperCase() + g.slice(1)}"></button>`).join('');
  $('#chat-swatches').innerHTML = `<button class="swatch none" data-c="" aria-label="Muse default"></button>`
    + CHAT_ACCENTS.map(([c, n]) => `<button class="swatch" data-c="${c}" style="background:${c}" aria-label="${n}"></button>`).join('')
    + `<label class="swatch custom" aria-label="Pick your own colour"><input type="color" id="chat-custom" value="#b8f5d0"></label>`;
  $('#styles').innerHTML = STYLES.map(([id, n]) => `<button class="style" data-s="${id}"><b>${n}</b><div class="demo"></div></button>`).join('');
  $('#anchors').innerHTML = [0, 50, 100].flatMap((y) => [0, 50, 100].map((x) => `<button data-x="${x}" data-y="${y}" aria-label="Keep the ${y === 0 ? 'top' : y === 50 ? 'middle' : 'bottom'} ${x === 0 ? 'left' : x === 50 ? 'centre' : 'right'} in view"></button>`)).join('');

  $$('#grads .grad').forEach((b) => b.addEventListener('click', () => save({ bg: { type: 'gradient', gradient: b.dataset.g } }, 'Background updated')));
  $$('#chat-swatches .swatch[data-c]').forEach((b) => b.addEventListener('click', () => save({ chat: { accent: b.dataset.c } }, 'Chat accent updated')));
  $('#chat-custom').addEventListener('input', (e) => save({ chat: { accent: e.target.value.toLowerCase() } }));
  $('#chat-custom').addEventListener('change', (e) => save({ chat: { accent: e.target.value.toLowerCase() } }, 'Chat accent updated', true));
  $('#accent-from-bg').addEventListener('click', async () => {
    const before = L.chat.accent;
    const c = await accentFromPicture();
    if (c) { await save({ chat: { accent: c } }, '', true); renderLook(); toast(`Accent set to ${c.toUpperCase()}`, () => save({ chat: { accent: before } }, 'Restored', true).then(renderLook)); }
  });
  $$('.style').forEach((b) => b.addEventListener('click', () => save({ typing: { style: b.dataset.s } }, `${b.querySelector('b').textContent} on`).then(playDemo)));

  // Sliders: live while dragging, saved when let go.
  $$('input[data-look]').forEach((r) => {
    r.addEventListener('input', () => {
      fill(r);
      const v = Number(r.value);
      const out = $(`[data-val="${r.dataset.look}"]`); if (out) out.textContent = fmt(r.dataset.look, v);
      const num = $(`[data-num="${r.dataset.look}"]`); if (num) num.value = String(v);
      save(patchFor(r.dataset.look, v));
    });
    r.addEventListener('change', () => save(patchFor(r.dataset.look, Number(r.value)), 'Saved', true).then(() => { if (r.dataset.look.startsWith('typing')) playDemo(); }));
  });
  $$('input[data-num]').forEach((n) => n.addEventListener('change', () => {
    const v = Math.max(Number(n.min), Math.min(Number(n.max), Math.round(Number(n.value) || 0)));
    n.value = String(v);
    const r = $(`input[data-look="${n.dataset.num}"]`); if (r) { r.value = String(v); fill(r); }
    save(patchFor(n.dataset.num, v), 'Saved', true);
  }));
  $$('input[data-lookbool]').forEach((c) => c.addEventListener('change', () => save(patchFor(c.dataset.lookbool, c.checked), 'Saved', true).then(() => { renderLook(); if (c.dataset.lookbool === 'typing.caret') playDemo(); })));
  $$('select[data-lookpick]').forEach((s) => s.addEventListener('change', () => save(patchFor(s.dataset.lookpick, s.value), 'Saved', true)));
  $$('input[data-looktime]').forEach((t) => t.addEventListener('change', () => { if (/^\d\d:\d\d$/.test(t.value)) save(patchFor(t.dataset.looktime, t.value), 'Saved', true); }));
  $('#bg-slidesecs').addEventListener('change', (e) => save({ bg: { slideSecs: Number(e.target.value) } }, 'Saved', true));
  $('#width-mode').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v; if (!v) return;
    save({ chat: { width: v === 'muse' ? 0 : (L.chat.width || 768) } }, 'Saved', true);
    renderLook();
  });
  $('#tb-restart').addEventListener('click', () => api.action('relaunch'));

  // Background source. Picking a type with nothing in it shows its drop zone.
  $('#bg-type').addEventListener('click', async (e) => {
    const v = e.target.closest('button')?.dataset.v; if (!v) return;
    const empty = (v === 'image' && !L.bg.image) || (v === 'slides' && !L.bg.slides.length) || (v === 'video' && !L.bg.video);
    await save({ bg: { type: v, hidden: false } }, empty || v === L.bg.type ? '' : 'Background updated', true);
    renderLook();
  });
  $('#bg-fit').addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.v; if (v) save({ bg: { fit: v } }, 'Saved', true); });
  const pane = $('.pane[data-pane="bg"]');
  pane.addEventListener('click', async (e) => {
    const br = e.target.closest('[data-browse]'); if (br) { browse(br.dataset.browse); return; }
    const forget = e.target.closest('[data-forget]');
    if (forget) { e.stopPropagation(); await setLook(await look.forget(forget.dataset.forget), 'Deleted from Recent'); return; }
    const rem = e.target.closest('[data-remove]');
    if (rem) { e.stopPropagation(); const snap = await look.snapshot(); await setLook(await look.removeMedia(rem.dataset.remove)); toast('Removed. It’s under Recent', async () => setLook(await look.restore(snap), 'Restored')); return; }
    const use = e.target.closest('[data-use]');
    if (use) { await setLook(await look.use(use.dataset.use), 'Background updated'); return; }
    const sl = e.target.closest('[data-slide]');
    if (sl) { frameSel = sl.dataset.slide; renderMedia(); preview(); }
  });
  pane.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-use],[data-slide]')) { e.preventDefault(); e.target.click(); } });
  $('#file').addEventListener('change', (e) => addFiles(e.target.files, e.target.dataset.mode));

  // Drag and drop anywhere on the Appearance page; paste with Ctrl+V.
  const sec = $('section[data-sec="appearance"]');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragover', (e) => e.preventDefault()); // never open a dropped file as a page
  addEventListener('drop', (e) => e.preventDefault());
  sec.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    if (depth++ === 0) { showTab('bg'); $('#drop-veil-text').textContent = L.bg.type === 'slides' ? 'Drop to add to the slideshow' : 'Drop to use as background'; $('#bg-card').classList.add('dragging'); }
  });
  sec.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('#bg-card').classList.remove('dragging'); } });
  sec.addEventListener('drop', (e) => {
    depth = 0; $('#bg-card').classList.remove('dragging');
    if (!hasFiles(e)) return;
    addFiles(e.dataTransfer.files, L.bg.type === 'slides' ? 'slides' : 'replace');
  });
  addEventListener('paste', (e) => {
    if (!sec.classList.contains('on') || e.target.matches?.('input[type=text], input[type=number], textarea')) return;
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files, L.bg.type === 'slides' ? 'slides' : 'replace');
  });

  // Framing: drag the picture, scroll to zoom, buttons for turn/mirror/anchors.
  const box = $('#fbox');
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    const m = mediaById(framedId()); if (!m || !framerLayout) return;
    box.setPointerCapture(e.pointerId); box.classList.add('grab');
    drag = { x: e.clientX, y: e.clientY, fr: { ...editFrame(m) } };
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { Lay, bw, bh } = framerLayout;
    // How far the picture can travel on screen in each direction (it's turned when rot is 90/270).
    const sw = Lay.turned ? Lay.h : Lay.w, sh = Lay.turned ? Lay.w : Lay.h;
    const spanX = bw - sw, spanY = bh - sh;
    const nx = Math.abs(spanX) < 1 ? drag.fr.x : drag.fr.x + (e.clientX - drag.x) * 100 / spanX;
    const ny = Math.abs(spanY) < 1 ? drag.fr.y : drag.fr.y + (e.clientY - drag.y) * 100 / spanY;
    setFrame({ x: Math.round(Math.max(0, Math.min(100, nx))), y: Math.round(Math.max(0, Math.min(100, ny))) });
  });
  const endDrag = () => { if (drag) { drag = null; box.classList.remove('grab'); toast('Position saved'); } };
  box.addEventListener('pointerup', endDrag);
  box.addEventListener('pointercancel', endDrag);
  box.addEventListener('wheel', (e) => {
    const m = mediaById(framedId()); if (!m) return;
    e.preventDefault();
    const z = Math.max(50, Math.min(300, editFrame(m).zoom + (e.deltaY < 0 ? 5 : -5)));
    setFrame({ zoom: z });
  }, { passive: false });
  $('#f-zoom').addEventListener('input', (e) => { fill(e.target); $('#f-zoom-n').value = e.target.value; setFrame({ zoom: Number(e.target.value) }); });
  $('#f-zoom-n').addEventListener('change', (e) => { const v = Math.max(50, Math.min(300, Math.round(Number(e.target.value) || 100))); e.target.value = String(v); setFrame({ zoom: v }, 'Saved'); });
  const turn = (d) => { const m = mediaById(framedId()); if (m) setFrame({ rot: ((editFrame(m).rot + d) % 360 + 360) % 360 }, 'Turned'); };
  $('#f-left').addEventListener('click', () => turn(-90));
  $('#f-right').addEventListener('click', () => turn(90));
  $('#f-flip').addEventListener('click', () => { const m = mediaById(framedId()); if (m) setFrame({ flip: !editFrame(m).flip }, 'Mirrored'); });
  $('#anchors').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setFrame({ x: +b.dataset.x, y: +b.dataset.y }, 'Saved'); });
  $('#frame-reset').addEventListener('click', () => setFrame({ ...FRAME0 }, 'Position and size reset'));
  $('#frame-win').addEventListener('click', async (e) => {
    const v = e.target.closest('button')?.dataset.v; if (!v || v === frameWin) return;
    frameWin = v;
    if (v === 'quick') { const q = await look.windowSize('quick'); if (q) qwin = q; }
    renderFramer();
  });

  // Themes
  $('#themes').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'Delete?'; setTimeout(() => { $('#themes').innerHTML = ''; renderThemes(); }, 3000); return; }
      setLook(await look.deleteTheme(del.dataset.del), 'Theme deleted');
      return;
    }
    const card = e.target.closest('.theme');
    if (!card) return;
    const snap = await look.snapshot();
    await setLook(await look.theme(card.dataset.id));
    toast(`${themeName(card.dataset.id)} applied`, async () => setLook(await look.restore(snap), 'Restored'));
  });
  $('#themes').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-del]')) { e.preventDefault(); e.target.click(); } });
  const closeName = () => { $('#namebar').hidden = true; };
  $('#t-save').addEventListener('click', () => { $('#namebar').hidden = false; $('#t-name').value = `My theme ${L.saved.length + 1}`; $('#t-name').focus(); $('#t-name').select(); });
  $('#t-name-cancel').addEventListener('click', closeName);
  const doSave = async () => { const n = $('#t-name').value.trim() || 'My theme'; const r = await look.saveTheme(n); closeName(); setLook(r, `Saved “${n}”`); };
  $('#t-name-ok').addEventListener('click', doSave);
  $('#t-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); if (e.key === 'Escape') closeName(); });
  $('#t-export').addEventListener('click', async () => { const r = await look.exportTheme(); if (r.ok) toast(`Exported ${r.name}`); });
  $('#t-import').addEventListener('click', async () => { const r = await look.importTheme(); setLook(r, r.imported ? `Imported “${r.imported}”` : ''); });
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.goto)));
  $('#look-reset').addEventListener('click', async () => {
    const snap = await look.snapshot();
    await setLook(await look.reset());
    toast('Appearance reset', async () => setLook(await look.restore(snap), 'Restored'));
  });
  $('#play-sound').addEventListener('click', () => playSound(L.typing.sound === 'off' ? 'chime' : L.typing.sound, L.typing.volume || 40));
  $('#h-check').addEventListener('click', () => { look.recheck(); $('#h-check').classList.add('busy'); setTimeout(() => $('#h-check').classList.remove('busy'), 1200); toast('Checking Muse…'); });
  $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $('.tabs').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = $$('.tab'), i = tabs.indexOf($('.tab.on')) + (e.key === 'ArrowRight' ? 1 : -1);
    const next = tabs[(i + tabs.length) % tabs.length]; showTab(next.dataset.tab); next.focus();
  });

  look.onChange((s) => {
    // Don't let an echo of our own change undo a drag in progress.
    if (drag) return;
    setLook(s);
  });
  look.onHealth((h) => { if (L) { L.health = h; renderHealth(h); } });
  // Fix a spot: Aria switches to Muse, the user clicks the part that looks wrong.
  document.addEventListener('click', (e) => { if (e.target.closest('[data-fixspot]')) { look.recheck(); look.fixSpot(); } });
  $('#spots').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-unfix]'); if (!b) return;
    await setLook(await look.unfixSpot(b.dataset.unfix), b.dataset.unfix === '*' ? 'All spots restyled again' : 'Aria styles that part again');
  });
  look.onSpotAdded((label) => toast(`${label} fixed. Undo it under More`, null, 4000));
  setInterval(() => L && renderHealth(L.health), 30000);
  let rt = null;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => L && preview(), 120); });
  addEventListener('focus', async () => { const w = await look.windowSize(); if (w && (w.w !== win.w || w.h !== win.h)) { win = w; preview(); renderFramer(); } });
}

// ------------------------------------------------------------------ build
function build() {
  $$('.nav').forEach((b) => b.addEventListener('click', () => show(b.dataset.sec)));
  $('#nav').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const navs = $$('.nav');
    const i = navs.indexOf($('.nav.on')) + (e.key === 'ArrowDown' ? 1 : -1);
    const next = navs[(i + navs.length) % navs.length];
    show(next.dataset.sec); next.focus(); e.preventDefault();
  });
  $$('input[data-key]').forEach((cb) => cb.addEventListener('change', () => set(cb.dataset.key, cb.checked)));
  $$('select[data-sel]').forEach((el) => el.addEventListener('change', () => {
    const v = /^\d+$/.test(el.value) ? Number(el.value) : el.value;
    set(el.dataset.sel, v, 'Saved');
  }));
  $('#swatches').innerHTML = ACCENTS.map(([c, n]) => `<button class="swatch" data-c="${c}" aria-label="${n}" style="background:${c}"></button>`).join('');
  $$('#swatches .swatch').forEach((b) => b.addEventListener('click', () => set('accent', b.dataset.c, 'Panel accent updated')));
  const stepZoom = (dir) => {
    const lvl = current.zoomLevel || 0;
    const i = ZOOM_STEPS.findIndex((z) => z >= lvl);
    const next = ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, (i < 0 ? ZOOM_STEPS.length - 1 : i) + dir))];
    if (next !== lvl) set('zoomLevel', next, 'Zoom ' + zoomPct(next));
  };
  $('#zoom-in').addEventListener('click', () => stepZoom(1));
  $('#zoom-out').addEventListener('click', () => stepZoom(-1));
  $('#keys').innerHTML = KEYS.map(([k, d]) => `<div class="item"><div class="txt"><b style="font-weight:500">${d}</b></div><span>${k.map((x) => `<kbd>${x}</kbd>`).join('')}</span></div>`).join('');
  $$('[data-act]').forEach((b) => b.addEventListener('click', () => api.action(b.dataset.act)));

  $('#check').addEventListener('click', async (e) => {
    const btn = e.currentTarget, msg = $('#upd-msg');
    btn.classList.add('busy'); btn.textContent = 'Checking…';
    let r = null;
    try { r = await api.checkUpdates(); } catch {}
    btn.classList.remove('busy'); btn.textContent = 'Check for updates';
    if (!r) r = { error: true };
    if (r.newer) {
      msg.innerHTML = `<span class="new">v${esc(String(r.latest).replace(/[^0-9a-z.-]/gi, ''))} is available.</span>`;
      api.action('open-updater');
    } else msg.innerHTML = r.error ? '<span class="bad">Couldn’t reach GitHub. Are you offline?</span>' : '<span class="ok">You’re on the latest version.</span>';
  });
  let armed = false;
  $('#reset').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!armed) { armed = true; btn.textContent = 'Click again to reset'; setTimeout(() => { armed = false; btn.textContent = 'Reset settings'; }, 3000); return; }
    armed = false; btn.textContent = 'Reset settings';
    apply(await api.action('reset'));
    toast('Settings reset');
  });
  api.onChange(apply);
  api.onSection(show);
  addEventListener('resize', movePill);
  buildLook();
  buildBridge();
}

// ------------------------------------------------------------------ GUI Bridge
const bridgeApi = api.bridge;
let B = null;
const B_STATE = {
  off: ['', 'Off', 'Aria can\'t see or control this PC.'],
  'no-tailscale': ['bad', 'Needs Tailscale', 'Tailscale isn\'t installed. The bridge only listens on your private Tailscale address.'],
  'tailscale-off': ['warn', 'Waiting for Tailscale', 'Tailscale is installed but not signed in. Open it and sign in; the bridge starts by itself.'],
  waiting: ['warn', 'Waiting for Aria', 'The bridge is on. Give Aria the address and token to connect.'],
  connected: ['good', 'On · Aria connected', 'Aria can ask to see your screen and act on it.'],
  paused: ['warn', 'Paused', 'Aria stays connected, but every action is refused until you resume.'],
  error: ['bad', 'Couldn\'t start', ''],
};
const B_ACTS = {
  'no-tailscale': [['install-tailscale', 'Install Tailscale', 'primary'], ['download-tailscale', 'Get it from tailscale.com'], ['recheck', 'I\'ve installed it']],
  'tailscale-off': [['open-tailscale', 'Open Tailscale', 'primary'], ['recheck', 'Check again']],
  waiting: [['send-setup', 'Send setup message to Aria', 'primary'], ['setup', 'Setup guide'], ['pause', 'Pause']],
  connected: [['pause', 'Pause']],
  paused: [['resume', 'Resume', 'primary']],
  error: [['recheck', 'Try again']],
};
const B_PRESET = {
  supervised: 'You approve every screenshot, click and keystroke',
  together: 'Aria looks freely and you approve mouse use once per session; typing, clipboard and opening things ask every time',
  handsoff: 'Aria acts without asking. Risky actions still ask if that\'s on below',
  custom: 'Your own mix, set below',
};
const B_KINDS = [
  ['look', 'Look at the screen', 'Screenshots, reading text on screen, listing windows, waiting for changes'],
  ['pointer', 'Use the mouse', 'Click, scroll, drag, move, bring a window to the front'],
  ['keyboard', 'Use the keyboard', 'Type text, press and hold keys'],
  ['clipboard', 'Use the clipboard', 'Read what you copied, or put text on it'],
  ['open', 'Open apps and links', 'Start an app from the Start menu or open a web link'],
];
const B_RESULT = (r) => /^(approved|allowed)/.test(r) ? 'good' : /^(denied|blocked|refused|unauthorized|error)/.test(r) ? 'bad' : /^(paused|off|summary)/.test(r) ? 'warn' : '';
const B_RESULT_LABEL = (r) => r.startsWith('allowed (no prompt)') ? 'Allowed' : r.startsWith('allowed (approved earlier') ? 'Allowed (session)' : r === 'approved (risky)' ? 'Approved · risky' : r.startsWith('error') ? 'Failed' : r.charAt(0).toUpperCase() + r.slice(1).replace(/ \(.*\)$/, '');
let histItems = [];
function histRow(e) {
  const t = new Date(e.time);
  const result = String(e.result || '');
  return `<div class="hrow"><time title="${esc(t.toLocaleString())}">${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
    <div class="w"><b title="${esc(e.summary)}">${esc(e.summary)}</b><span>${esc(e.endpoint)}${e.from ? ' · from ' + esc(e.from) : ''}${result.startsWith('error') ? ' · ' + esc(result.slice(7)) : ''}</span>
    ${e.thumb ? `<img src="${e.thumb}" alt="Screenshot Aria took" data-full="${e.id}">` : ''}</div>
    <span class="tag ${B_RESULT(result)}">${esc(B_RESULT_LABEL(result))}</span></div>`;
}
function renderHistory() {
  const box = $('#b-hist');
  if (!histItems.length) { box.innerHTML = '<div class="none">Nothing yet. Everything Aria asks to do shows up here.</div>'; return; }
  let day = '', h = '';
  for (const e of histItems) {
    const d = new Date(e.time).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' });
    if (d !== day) { day = d; h += `<div class="hday">${esc(d)}</div>`; }
    h += histRow(e);
  }
  box.innerHTML = h;
}
const bAgo = (iso) => {
  if (!iso) return '';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(iso).toLocaleDateString();
};
let appSettings = {};
function renderTeach() {
  const s = appSettings;
  $('#b-updmsg').checked = !!(s.teachAria && s.teachUpdates);
  $('#b-updmsg').disabled = !s.teachAria;
  $('#b-updmsg').closest('.sw').style.opacity = s.teachAria ? '' : '.45';
  $('#b-updmsg-d').textContent = s.teachAria
    ? 'After an update, Aria Desktop sends Aria one short note about what\'s new'
    : 'Off because you didn\'t agree to teach Aria when you set up the app. Use Teach Aria above instead';
  const failed = s.teachAria && !s.teachSent && s.teachAttempts >= 3;
  $('#b-teach').classList.toggle('primary', failed);
  $('#b-teach').closest('.item').querySelector('.d').textContent = failed
    ? 'The automatic setup message couldn\'t be sent. This puts it in your chat box so you can send it'
    : 'Puts a message in your chat box about this app\'s features and the bridge, for you to check and send';
}
function renderBridge(st) {
  if (!st) return;
  B = st;
  const key = st.paused ? 'paused' : st.state;
  const [tone, title, desc] = B_STATE[key] || B_STATE.off;
  $('#b-dot').className = 'bdot ' + tone;
  $('#b-title').textContent = title;
  $('#b-desc').textContent = key === 'error' ? st.error : key === 'connected' && st.lastClient ? `${desc} Last request from ${st.lastClient.ip}, ${bAgo(st.lastClient.at)}.` : desc;
  $('#b-on').checked = !!st.enabled;
  const ti = st.tailscaleInstall;
  const acts = ti ? [] : B_ACTS[key] || [];
  const box = $('#b-acts');
  if (ti) {
    const pct = ti.total ? Math.round((ti.got / ti.total) * 100) : 0;
    const what = { download: ti.total ? `Downloading Tailscale… ${pct}%` : 'Downloading Tailscale…', verify: 'Checking it\'s signed by Tailscale Inc.…', install: 'Installing. Windows will ask for permission' }[ti.phase] || 'Working…';
    box.hidden = false;
    box.innerHTML = `<span class="d" style="color:var(--muted);font-size:12.5px">${esc(what)}</span><span class="bmeter"><i style="width:${ti.phase === 'download' ? pct : 100}%"></i></span>${ti.phase === 'download' ? '<button class="btn" data-bact="cancel-tailscale">Cancel</button>' : ''}`;
  } else {
    box.hidden = !acts.length;
    box.innerHTML = acts.map(([a, label, cls]) => `<button class="btn ${cls || ''}" data-bact="${a}">${label}</button>`).join('');
  }
  $('#b-addr').textContent = st.address || 'Not available until Tailscale is connected';
  $('#b-copy-addr').hidden = !st.address;
  if (document.activeElement !== $('#b-port')) $('#b-port').value = st.port;
  const tok = $('#b-token');
  tok.textContent = st.token || (st.hasToken ? 'Hidden. Make a new one to see it' : 'Created when you turn the bridge on');
  tok.classList.toggle('hiddenTok', !st.token);
  $('#b-copy-token').hidden = !st.token;
  $('#b-regen').hidden = !st.hasToken;
  const used = st.tokenLastUsed ? `Last used ${bAgo(st.tokenLastUsed)}.` : st.hasToken ? 'Not used yet.' : '';
  $('#b-token-d').textContent = `Aria sends this with every request. Shown only here, and only until Aria restarts. ${used}`;
  $$('#b-exp button').forEach((b) => b.classList.toggle('on', Number(b.dataset.d) === st.tokenDays));
  $('#b-exp-d').textContent = st.tokenExpires
    ? (Date.parse(st.tokenExpires) < Date.now() ? 'Expired. Make a new token so Aria can connect again' : `This token stops working on ${new Date(st.tokenExpires).toLocaleDateString()}`)
    : 'After it expires, Aria gets "token expired" until you make a new one';
  $('#b-test').disabled = !st.running;
  $$('#b-preset button').forEach((b) => b.classList.toggle('on', b.dataset.p === st.preset));
  $('#b-preset-d').textContent = B_PRESET[st.preset] || B_PRESET.custom;
  $('#b-kinds').innerHTML = B_KINDS.map(([k, name, d]) => `<div class="item kind-row"><div class="txt"><b>${name}</b><span class="d">${d}</span></div>
    <div class="seg" data-kind="${k}">${[['ask', 'Ask'], ['session', 'Ask once'], ['always', 'Don\'t ask']].map(([m, l]) => `<button data-m="${m}" class="${st.kinds[k] === m ? 'on' : ''}">${l}</button>`).join('')}</div></div>`).join('');
  const loose = Object.values(st.kinds).filter((m) => m !== 'ask');
  const w = $('#b-warn');
  w.hidden = !loose.length;
  w.textContent = loose.includes('always')
    ? 'Risky: Aria reads your screen, so a web page or email could contain text that tries to steer her. Without prompts, nothing stops a bad click. Use only while you watch.'
    : 'After you allow once, a web page or email Aria reads could steer her into actions you never see a prompt for. Turn the bridge off when you\'re done.';
  $('#b-risky').checked = !!st.riskyAlwaysAsk;
  $('#b-takeover').checked = !!st.takeoverPause;
  if (document.activeElement !== $('#b-takeover-s')) $('#b-takeover-s').value = st.takeoverSecs;
  $$('#b-appmode button').forEach((b) => b.classList.toggle('on', b.dataset.a === st.appMode));
  const allow = st.appMode === 'allow';
  $('#b-appmode-d').textContent = allow
    ? 'Aria may only click and type in the apps listed. She can still see the whole screen, except blocked apps'
    : 'No clicks or typing while a listed app is in front or under the pointer, and they\'re blacked out in screenshots. Aria\'s own windows are always off limits';
  const list = allow ? st.allowed : st.blocked;
  $('#b-list').innerHTML = list.length
    ? list.map((b) => `<span class="chip">${esc(b)}<button data-unlist="${esc(b)}" aria-label="Remove ${esc(b)}"><svg viewBox="0 0 10 10" width="8" height="8"><path d="M0 0l10 10M10 0L0 10" stroke="currentColor" stroke-width="1.5"/></svg></button></span>`).join('')
    : `<span class="none">${allow ? 'No apps allowed yet, so Aria can\'t click or type anywhere' : 'No apps blocked'}</span>`;
  $('#b-add').placeholder = allow ? 'App to allow' : 'App to block';
  $('#b-add').title = 'The program file name, like ' + (allow ? 'notepad.exe' : 'KeePass.exe');
  $('#b-notif').checked = !!st.hideNotifications;
  $$('#b-pos button').forEach((b) => b.classList.toggle('on', b.dataset.v === st.promptPosition));
  $('#b-sound').checked = !!st.promptSound;
  $('#b-live').checked = !!st.liveView;
  $('#b-summary').checked = !!st.summary;
  $('#b-send-setup').disabled = !st.address;
  $('#b-setup-d').textContent = st.address ? 'The bridge address and how to connect. The token is never in it' : 'Available once Tailscale is connected and the bridge is on';
}
async function bridgeSet(patch, label) { renderBridge(await bridgeApi.set(patch)); if (label) toast(label); }
// GUI Bridge is split into tabs so nothing is a long scroll.
function bridgeTab(id) {
  if (!$(`#b-tabs [data-bt="${id}"]`)) id = 'overview';
  $$('#b-tabs button').forEach((b) => { b.classList.toggle('on', b.dataset.bt === id); b.setAttribute('aria-selected', b.dataset.bt === id); });
  $$('section[data-sec="bridge"] [data-btab]').forEach((g) => g.classList.toggle('shown', g.dataset.btab === id));
}
function buildBridge() {
  $$('#b-tabs button').forEach((b) => b.addEventListener('click', () => bridgeTab(b.dataset.bt)));
  $('#b-on').addEventListener('change', async (e) => {
    const on = e.target.checked;
    await bridgeSet({ enabled: on }, on ? 'GUI Bridge on' : 'GUI Bridge off');
  });
  // Action buttons are re-rendered, so listen on the section.
  $('section[data-sec="bridge"]').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-bact]');
    if (!btn) return;
    const a = btn.dataset.bact;
    const st = await bridgeApi.action(a);
    renderBridge(st);
    const msg = { 'copy-address': 'Address copied', 'copy-token': 'Token copied', 'send-setup': 'Setup message added to your chat box. Check it, then send', stop: 'GUI Bridge stopped', recheck: 'Checked again', pause: 'Paused. Aria\'s actions are refused until you resume', resume: 'Resumed', 'cancel-tailscale': 'Cancelling…' }[a];
    if (msg) toast(msg, null, a === 'send-setup' ? 4000 : 0);
  });
  $('#b-regen').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.armed !== '1') { btn.dataset.armed = '1'; btn.textContent = 'Click again: Aria will need the new one'; setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'New token'; }, 3500); return; }
    btn.dataset.armed = ''; btn.textContent = 'New token';
    renderBridge(await bridgeApi.action('regenerate'));
    toast('New token made. The old one stops working now');
  });
  $('#b-port-save').addEventListener('click', () => {
    const v = Number($('#b-port').value);
    if (!Number.isInteger(v) || v < 1024 || v > 65535) { toast('Port must be 1024 to 65535'); $('#b-port').value = B.port; return; }
    bridgeSet({ port: v }, 'Port set to ' + v);
  });
  $$('#b-exp button').forEach((b) => b.addEventListener('click', () => bridgeSet({ tokenDays: Number(b.dataset.d) }, b.dataset.d === '0' ? 'Token never expires' : `Token expires ${b.dataset.d} days after it was made`)));
  $('#b-test').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.classList.add('busy'); btn.textContent = 'Testing…';
    const r = await bridgeApi.action('self-test');
    btn.classList.remove('busy'); btn.textContent = 'Test connection';
    const d = $('#b-test-d');
    d.textContent = r.test.message;
    d.style.color = r.test.ok ? 'var(--good)' : 'var(--bad)';
    renderBridge(r);
  });
  $$('#b-preset button').forEach((b) => b.addEventListener('click', () => bridgeSet({ preset: b.dataset.p }, 'Preset: ' + b.textContent)));
  $('#b-kinds').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-m]');
    if (!b) return;
    const k = b.closest('[data-kind]').dataset.kind;
    bridgeSet({ kinds: { [k]: b.dataset.m } });
  });
  $('#b-risky').addEventListener('change', (e) => bridgeSet({ riskyAlwaysAsk: e.target.checked }, e.target.checked ? 'Risky actions always ask' : 'Risky actions follow your approval settings'));
  $('#b-takeover').addEventListener('change', (e) => bridgeSet({ takeoverPause: e.target.checked }));
  $('#b-takeover-s').addEventListener('change', (e) => {
    const v = Number(e.target.value);
    if (!Number.isInteger(v) || v < 2 || v > 30) { toast('Use 2 to 30 seconds'); e.target.value = B.takeoverSecs; return; }
    bridgeSet({ takeoverSecs: v });
  });
  $$('#b-appmode button').forEach((b) => b.addEventListener('click', () => bridgeSet({ appMode: b.dataset.a }, b.dataset.a === 'allow' ? 'Aria may only control the apps you allow' : 'Aria may control any app except blocked ones')));
  const listKey = () => (B.appMode === 'allow' ? 'allowed' : 'blocked');
  const add = () => {
    let v = $('#b-add').value.trim();
    if (!v) return;
    if (!/\.exe$/i.test(v)) v += '.exe';
    if (!/^[\w .()+-]{1,80}\.exe$/i.test(v)) { toast('Use the program file name, like notepad.exe'); return; }
    $('#b-add').value = '';
    bridgeSet({ [listKey()]: [...B[listKey()], v] }, v + (listKey() === 'allowed' ? ' allowed' : ' blocked'));
  };
  $('#b-add-btn').addEventListener('click', add);
  $('#b-add').addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  $('#b-list').addEventListener('click', (e) => {
    const x = e.target.closest('[data-unlist]');
    if (!x) return;
    const k = listKey(), name = x.dataset.unlist, before = B[k];
    bridgeSet({ [k]: before.filter((b) => b !== name) });
    toast(name + ' removed', () => bridgeSet({ [k]: before }));
  });
  $('#b-notif').addEventListener('change', (e) => bridgeSet({ hideNotifications: e.target.checked }));
  $$('#b-pos button').forEach((b) => b.addEventListener('click', () => bridgeSet({ promptPosition: b.dataset.v }, 'Prompts show in the ' + (b.dataset.v === 'center' ? 'centre' : 'corner'))));
  $('#b-sound').addEventListener('change', (e) => bridgeSet({ promptSound: e.target.checked }));
  $('#b-live').addEventListener('change', (e) => bridgeSet({ liveView: e.target.checked }, e.target.checked ? 'Aria\'s view shows after her next screenshot' : null));
  $('#b-summary').addEventListener('change', (e) => bridgeSet({ summary: e.target.checked }));
  $('#b-teach').addEventListener('click', async () => { await bridgeApi.action('teach'); toast('Message added to your chat box. Check it, then send', null, 4000); });
  $('#b-send-setup').addEventListener('click', async () => { await bridgeApi.action('send-setup'); toast('Setup message added to your chat box. Check it, then send', null, 4000); });
  $('#b-updmsg').addEventListener('change', async (e) => { appSettings = await api.setSetting('teachUpdates', e.target.checked); renderTeach(); });
  $('#b-clear').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (btn.dataset.armed !== '1') { btn.dataset.armed = '1'; btn.textContent = 'Click again to clear'; setTimeout(() => { btn.dataset.armed = ''; btn.textContent = 'Clear'; }, 3000); return; }
    btn.dataset.armed = ''; btn.textContent = 'Clear';
    const r = await bridgeApi.action('clear-history');
    histItems = r.history; renderHistory();
    toast('Activity cleared');
  });
  $('#b-hist').addEventListener('click', (e) => {
    const img = e.target.closest('img[data-full]');
    if (!img) return;
    $('#b-shot-img').src = img.src; $('#b-shot-box').hidden = false;
    $('#b-shot-d').textContent = 'A small copy of a screenshot Aria took. Thumbnails are kept only until Aria Desktop closes';
    $('#b-shot-box').scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  $('#b-shot').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.classList.add('busy'); btn.textContent = 'Capturing…';
    try {
      const r = await bridgeApi.action('test-shot');
      $('#b-shot-img').src = r.preview;
      $('#b-shot-box').hidden = false;
      $('#b-shot-d').textContent = `${r.previewSize} screenshot pixels. ${r.previewNote || 'Nothing was blacked out.'}`;
    } catch { toast('Screenshot failed'); }
    btn.classList.remove('busy'); btn.textContent = 'Take test screenshot';
  });
  bridgeApi.onChange(renderBridge);
  bridgeApi.onHistory((e) => { histItems.unshift(e); histItems = histItems.slice(0, 150); renderHistory(); });
  bridgeApi.onTailscale((r) => toast(r.message, null, 6000));
  bridgeApi.action('history').then((r) => { renderBridge(r); histItems = r.history || []; renderHistory(); });
  api.getSettings().then((s) => { appSettings = s; renderTeach(); });
  api.onChange((s) => { appSettings = s; renderTeach(); });
}

// Groups made only of on/off switches show as tiles; the whole tile flips the switch.
function tileGroups() {
  for (const g of $$('.group')) {
    if (g.closest('section[data-sec="appearance"]') || g.classList.contains('bstat')) continue;
    const items = [...g.children].filter((c) => c.classList.contains('item'));
    const simple = (it) => it.querySelector('.sw') && !it.querySelector('.seg, .btn, .pick, .num, .chips, .slider, .swatches, code, img');
    if (items.length < 2 || !items.every(simple)) continue;
    g.classList.add('tiles');
    for (const it of items) {
      const cb = it.querySelector('.sw input');
      const mark = () => it.classList.toggle('on-tile', cb.checked);
      mark(); cb.addEventListener('change', mark);
      new MutationObserver(mark).observe(cb, { attributes: true });
      it.addEventListener('click', (e) => { if (e.target.closest('.sw, a, button')) return; if (!cb.disabled) cb.click(); });
      setInterval(mark, 1000);
    }
  }
}

build();
tileGroups();
Promise.all([api.getSettings(), look.get(), look.windowSize()]).then(async ([s, l, w]) => {
  if (w) win = w;
  apply(s);
  await setLook(l);
  show(decodeURIComponent(location.hash.slice(1)) || 'general');
  playCards();
});
