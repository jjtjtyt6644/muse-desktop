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
];
const STYLES = [['muse', 'Muse default'], ['fade', 'Fade up'], ['blur', 'Blur in'], ['type', 'Typewriter'], ['glow', 'Glow']];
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
  pic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="m3 16 5-5 4 4 3-3 6 6"/></svg>',
  film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m10 9 5 3-5 3z"/></svg>',
};
const ZOOM_STEPS = [-3, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3];
const zoomPct = (lvl) => Math.round(Math.pow(1.2, lvl) * 100) + '%';
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

let current = {};
let L = null; // appearance state
let thumbs = {};
let toastTimer = null;

// ------------------------------------------------------------------ toast
function toast(text, undo) {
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
  toastTimer = setTimeout(() => t.classList.remove('show'), undo ? 6000 : 1600);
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
function show(target) {
  const [sec, tab] = String(target || 'general').split('/');
  const btn = $$('.nav').find((b) => b.dataset.sec === sec);
  if (!btn) return;
  $$('.nav').forEach((b) => b.classList.toggle('on', b === btn));
  $$('section').forEach((s) => s.classList.toggle('on', s.dataset.sec === sec));
  $('#content').scrollTop = 0;
  movePill();
  if (sec === 'appearance' && tab) showTab(tab);
}
function showTab(id) {
  $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === id));
  $$('.pane').forEach((p) => p.classList.toggle('on', p.dataset.pane === id));
  const top = $('.look-top');
  if ($('#content').scrollTop > top.offsetTop) $('#content').scrollTop = top.offsetTop;
}

// ------------------------------------------------------------------ appearance: helpers
const getPath = (obj, p) => p.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
function patchFor(p, v) { const [a, b] = p.split('.'); return { [a]: { [b]: v } }; }
let sendTimer = null, pendingPatch = null;
function merge(a, b) { const o = { ...a }; for (const k of Object.keys(b)) o[k] = { ...(o[k] || {}), ...b[k] }; return o; }
async function save(patch, label, now) {
  // Local first so the preview reacts at once, then the main process.
  for (const [sec, vals] of Object.entries(patch)) L[sec] = { ...L[sec], ...vals };
  if (patch.bg || patch.chat || patch.typing) L.theme = '';
  preview(); renderThemes();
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

// ------------------------------------------------------------------ appearance: preview
let videoUrl = '', videoId = '', slideTimer = null, slideI = 0;
async function preview() {
  if (!L) return;
  const { bg, chat, typing } = L;
  const pv = $('#pv'), media = $('#pv-media'), video = $('#pv-video'), dim = $('#pv-dim');
  const k = Math.max(0.3, pv.offsetWidth / (screen.width || 1600)); // preview is smaller than the real window
  const on = bg.type !== 'none' && !(bg.type === 'image' && !bg.image) && !(bg.type === 'slides' && !bg.slides.length) && !(bg.type === 'video' && !bg.video);
  clearInterval(slideTimer);
  media.style.background = ''; media.style.backgroundImage = '';
  const blur = on ? bg.blur * k : 0;
  media.style.inset = `-${Math.ceil(blur * 2)}px`;
  media.style.filter = blur ? `blur(${blur.toFixed(1)}px)` : '';
  video.style.filter = media.style.filter;
  media.style.backgroundSize = bg.fit === 'fill' ? 'cover' : bg.fit === 'fit' ? 'contain' : bg.fit === 'center' ? 'auto' : `${Math.round(256 * k)}px`;
  media.style.backgroundRepeat = bg.fit === 'tile' ? 'repeat' : 'no-repeat';
  media.classList.toggle('drift', on && bg.drift && !current.reduceMotion);
  if (bg.type !== 'video' || !on) { video.hidden = true; video.pause(); }
  if (on && bg.type === 'gradient') { media.style.background = gradientCss(bg.gradient); media.style.inset = `-${Math.ceil(blur * 2)}px`; media.style.backgroundSize = 'cover'; }
  if (on && bg.type === 'image') media.style.backgroundImage = thumbs[bg.image] ? `url("${thumbs[bg.image]}")` : '';
  if (on && bg.type === 'slides') {
    const ids = bg.slides.filter((id) => thumbs[id]);
    const showSlide = () => { if (ids.length) media.style.backgroundImage = `url("${thumbs[ids[slideI++ % ids.length]]}")`; };
    showSlide();
    if (ids.length > 1) slideTimer = setInterval(showSlide, 4000);
  }
  if (on && bg.type === 'video') {
    if (videoId !== bg.video) {
      videoId = bg.video;
      const r = await look.media(bg.video);
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      videoUrl = r ? URL.createObjectURL(new Blob([r.bytes], { type: r.mime })) : '';
      video.src = videoUrl;
    }
    video.hidden = !videoUrl;
    video.style.objectFit = bg.fit === 'fill' ? 'cover' : bg.fit === 'fit' ? 'contain' : 'none';
    video.play().catch(() => {});
  }
  dim.style.opacity = on ? String(bg.dim / 100) : '0';
  pv.classList.toggle('pv-glass', on);
  const al = on ? bg.panel / 100 : 1;
  pv.style.setProperty('--pv-panel', on ? `rgba(31,31,32,${al})` : '#1f1f20');
  pv.style.setProperty('--pv-panel2', on ? `rgba(31,31,32,${al})` : 'rgba(56,56,56,.8)');
  pv.style.setProperty('--pv-pblur', (bg.panelBlur * k).toFixed(1) + 'px');
  const accent = chat.accent || '#4b93ff';
  pv.style.setProperty('--pv-accent', accent);
  const user = $('#pv-user');
  if (chat.accent && chat.tint) { user.style.background = chat.accent; user.style.color = lum(chat.accent) > 0.45 ? '#0b1510' : '#fff'; }
  else { user.style.background = ''; user.style.color = ''; }
  const col = $('#pv-col');
  col.style.fontFamily = chat.font ? FONT_STACK[chat.font] : '';
  col.style.setProperty('--pv-scale', String(chat.scale / 100));
  col.style.setProperty('--pv-width', chat.width ? Math.max(34, Math.min(96, 62 * chat.width / 768)) + '%' : '62%');
  playDemo();
}
function lum(h) { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

// Plays a reply into an element the way Aria animates it in Muse.
const REPLY = 'Start slow: coffee by the window, |a short walk| before noon, then a long lunch with no screens. Leave the evening open.';
function animateInto(el, text, style, speed, caret, linkify) {
  el.className = el.className.replace(/\bfx-\w+/g, '').trim() + ' fx-' + style;
  el.style.setProperty('--pv-dur', DUR[speed - 1] + 'ms');
  el.textContent = '';
  const parts = text.split('|');
  const plain = parts.join('');
  const linkStart = linkify ? parts[0].length : -1, linkEnd = linkify ? linkStart + parts[1].length : -1;
  const units = style === 'type' ? [...plain] : plain.match(/\S+\s*/g) || [];
  let t = 0, pos = 0, last = null, chunk = 0;
  const stagger = Math.min(45, DUR[speed - 1] / 6);
  let link = null;
  for (const u of units) {
    const sp = document.createElement('span');
    sp.className = 'aw';
    sp.textContent = u;
    if (style === 'type') t += (/\s/.test(u) ? 0.4 : 1) * 1000 / TYPE_RATE[speed - 1];
    else { if (chunk % 3 === 0) t += 140; else t += stagger; chunk++; } // Muse sends a few words at a time
    sp.style.animationDelay = Math.round(t) + 'ms';
    if (pos >= linkStart && pos < linkEnd) { if (!link) { link = document.createElement('a'); el.appendChild(link); } link.appendChild(sp); }
    else { link = null; el.appendChild(sp); }
    pos += u.length;
    last = sp;
  }
  if (caret && last && style !== 'muse') { last.classList.add('caret'); }
  return t + (style === 'glow' ? DUR[speed - 1] * 2.4 : DUR[speed - 1]);
}
let demoTimer = null;
function playDemo() {
  clearTimeout(demoTimer);
  const style = current.reduceMotion ? 'muse' : L.typing.style;
  const total = animateInto($('#pv-agent'), REPLY, style, L.typing.speed, L.typing.caret, true);
  demoTimer = setTimeout(playDemo, total + 2600);
}
let cardTimer = null;
function playCards() {
  clearTimeout(cardTimer);
  $$('.style').forEach((b) => animateInto($('.demo', b), 'Hello there, how are you', b.dataset.s, 3, false, false));
  cardTimer = setTimeout(playCards, 3400);
}

// ------------------------------------------------------------------ appearance: render
function renderThemes() {
  const card = (t, preset) => {
    const bg = t.bg || {};
    let sw = '#181819';
    if (bg.type === 'gradient') sw = gradientCss(bg.gradient);
    else if (bg.type === 'image' && thumbs[bg.image]) sw = `url("${thumbs[bg.image]}") center / cover`;
    else if (bg.type === 'slides' && thumbs[(bg.slides || [])[0]]) sw = `url("${thumbs[bg.slides[0]]}") center / cover`;
    const accent = (preset ? t.chat.accent : t.accent) || '';
    return `<button class="theme${L.theme === t.id ? ' on' : ''}" data-id="${esc(t.id)}" aria-pressed="${L.theme === t.id}">
      <div class="sw2" style="background:${esc(sw)}">${accent ? `<i style="background:${esc(accent)}"></i>` : ''}</div>
      <span class="n">${esc(t.name)}<small>${esc(preset ? t.note : 'Saved theme')}</small></span>
      ${preset ? '' : `<span class="del" role="button" tabindex="0" data-del="${esc(t.id)}" aria-label="Delete ${esc(t.name)}">${ICON.x}</span>`}</button>`;
  };
  $('#themes').innerHTML = L.presets.map((p) => card(p, true)).join('') + L.saved.map((t) => card(t, false)).join('');
  // Schedule pickers list every theme.
  const opts = [...L.presets, ...L.saved].map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('');
  for (const id of ['#sched-day', '#sched-night']) { const s = $(id); if (s.innerHTML !== opts) s.innerHTML = opts; }
}
function renderMedia() {
  const { bg } = L;
  // Picture
  const img = mediaById(bg.image);
  $('#bg-image').innerHTML = bg.type !== 'image' ? '' : img
    ? `<div class="media"><div class="th" style="background-image:url('${thumbs[img.id] || ''}')"></div><div class="txt"><b>${esc(img.name)}</b><span class="mono">${img.w ? `${img.w} × ${img.h} · ` : ''}${mb(img.size)}</span></div><button class="btn" data-pick="image">Choose…</button><button class="btn quiet" data-remove="${img.id}">Remove</button></div>`
    : `<div class="media"><div class="th">${ICON.pic}</div><div class="txt"><b>No picture yet</b><span>Choose one from this PC. PNG, JPG, WebP, GIF or AVIF, up to 40 MB</span></div><button class="btn primary" data-pick="image">Choose picture…</button></div>`;
  // Slideshow
  $('#bg-slides').innerHTML = bg.type !== 'slides' ? '' : `<div class="slides">${bg.slides.map((id) => `<div class="slide" style="background-image:url('${thumbs[id] || ''}')"><button data-remove="${id}" aria-label="Remove picture">${ICON.x}</button></div>`).join('')}
      ${bg.slides.length < 12 ? `<button class="slide add" data-pick="slides">Add pictures…</button>` : ''}</div>`;
  // Video
  const vid = mediaById(bg.video);
  $('#bg-video').innerHTML = bg.type !== 'video' ? '' : vid
    ? `<div class="media"><div class="th">${ICON.film}</div><div class="txt"><b>${esc(vid.name)}</b><span class="mono">${mb(vid.size)} · plays muted, on loop</span></div><button class="btn" data-pick="video">Choose…</button><button class="btn quiet" data-remove="${vid.id}">Remove</button></div>`
    : `<div class="media"><div class="th">${ICON.film}</div><div class="txt"><b>No video yet</b><span>MP4 or WebM, up to 300 MB. Plays muted on a loop</span></div><button class="btn primary" data-pick="video">Choose video…</button></div>`;
  $('#bg-gradient').hidden = bg.type !== 'gradient';
  $('#fit-row').hidden = !['image', 'slides', 'video'].includes(bg.type);
  $('#slide-row').hidden = bg.type !== 'slides';
  $('#readability').hidden = bg.type === 'none';
  $$('#bg-type button').forEach((b) => b.classList.toggle('on', b.dataset.v === bg.type));
  $$('#bg-fit button').forEach((b) => b.classList.toggle('on', b.dataset.v === bg.fit));
  $$('#grads .grad').forEach((b) => { b.style.background = gradientCss(b.dataset.g); b.classList.toggle('on', b.dataset.g === bg.gradient); });
  $('#bg-slidesecs').value = String(bg.slideSecs);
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
  $$('#width-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === (L.chat.width ? 'custom' : 'muse')));
  $('#width-slider').style.visibility = L.chat.width ? 'visible' : 'hidden';
  $$('.style').forEach((b) => b.classList.toggle('on', b.dataset.s === L.typing.style));
  // Schedule status line
  if (L.schedule.on) {
    const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
    const t = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
    const d = t(L.schedule.dayAt), n = t(L.schedule.nightAt);
    const day = d <= n ? (mins >= d && mins < n) : !(mins >= n && mins < d);
    $('#sched-now').textContent = day ? `Now: ${themeName(L.schedule.day)}. ${themeName(L.schedule.night)} from ${L.schedule.nightAt}`
      : `Now: ${themeName(L.schedule.night)}. ${themeName(L.schedule.day)} from ${L.schedule.dayAt}`;
  } else $('#sched-now').textContent = 'Switch looks automatically at set times';
  renderThemes();
  renderMedia();
  renderHealth(L.health);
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
  $('#h-title').textContent = paused ? `Aria paused ${paused} style${paused > 1 ? 's' : ''} it couldn’t match` : adapted ? `Muse changed. Aria re-learned ${adapted} part${adapted > 1 ? 's' : ''}` : 'Everything matches Muse';
  $('#h-sub').innerHTML = `Muse build <span class="mono">${esc(((h.build || '').match(/commit=([0-9a-z]+)/i) || [, h.build || 'unknown'])[1].slice(0, 7))}</span> · checked ${ago(h.checkedAt || Date.now())}`;
  rows.innerHTML = FEATURES.map(([k, n, d], i) => `<div class="item"><div class="txt"><b>${n}</b><span class="d">${d}</span></div><span class="chip ${vals[i]}">${CHIP[vals[i]]}</span></div>`).join('');
  $('#compat-dot').hidden = !paused;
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
async function refreshThumbs() { thumbs = await look.thumbs(); }
async function setLook(s, label) {
  if (!s) return;
  const mediaChanged = !L || JSON.stringify(L.media) !== JSON.stringify(s.media);
  L = s;
  if (mediaChanged) await refreshThumbs();
  renderLook();
  if (s.error) toast(s.error);
  else if (label) toast(label);
}
function buildLook() {
  // Gradients and swatches
  $('#grads').innerHTML = ['mint', 'dusk', 'ocean', 'ember'].map((g) => `<button class="grad" data-g="${g}" aria-label="${g}"></button>`).join('');
  $('#chat-swatches').innerHTML = `<button class="swatch none" data-c="" aria-label="Muse default"></button>`
    + CHAT_ACCENTS.map(([c, n]) => `<button class="swatch" data-c="${c}" style="background:${c}" aria-label="${n}"></button>`).join('')
    + `<label class="swatch custom" aria-label="Pick your own colour"><input type="color" id="chat-custom" value="#b8f5d0"></label>`;
  $('#styles').innerHTML = STYLES.map(([id, n]) => `<button class="style" data-s="${id}"><b>${n}</b><div class="demo"></div></button>`).join('');

  $$('#grads .grad').forEach((b) => b.addEventListener('click', () => save({ bg: { type: 'gradient', gradient: b.dataset.g } }, 'Background updated')));
  $$('#chat-swatches .swatch[data-c]').forEach((b) => b.addEventListener('click', () => save({ chat: { accent: b.dataset.c } }, 'Chat accent updated')));
  $('#chat-custom').addEventListener('input', (e) => save({ chat: { accent: e.target.value.toLowerCase() } }));
  $('#chat-custom').addEventListener('change', (e) => save({ chat: { accent: e.target.value.toLowerCase() } }, 'Chat accent updated', true));
  $$('.style').forEach((b) => b.addEventListener('click', () => save({ typing: { style: b.dataset.s } }, `${b.querySelector('b').textContent} on`)));

  // Sliders: live while dragging, saved when let go.
  $$('input[data-look]').forEach((r) => {
    r.addEventListener('input', () => {
      fill(r);
      const v = Number(r.value);
      const out = $(`[data-val="${r.dataset.look}"]`); if (out) out.textContent = fmt(r.dataset.look, v);
      const num = $(`[data-num="${r.dataset.look}"]`); if (num) num.value = String(v);
      save(patchFor(r.dataset.look, v));
    });
    r.addEventListener('change', () => save(patchFor(r.dataset.look, Number(r.value)), 'Saved', true));
  });
  $$('input[data-num]').forEach((n) => n.addEventListener('change', () => {
    const v = Math.max(Number(n.min), Math.min(Number(n.max), Math.round(Number(n.value) || 0)));
    n.value = String(v);
    const r = $(`input[data-look="${n.dataset.num}"]`); if (r) { r.value = String(v); fill(r); }
    save(patchFor(n.dataset.num, v), 'Saved', true);
  }));
  $$('input[data-lookbool]').forEach((c) => c.addEventListener('change', () => save(patchFor(c.dataset.lookbool, c.checked), 'Saved', true)));
  $$('select[data-lookpick]').forEach((s) => s.addEventListener('change', () => save(patchFor(s.dataset.lookpick, s.value), 'Saved', true)));
  $$('input[data-looktime]').forEach((t) => t.addEventListener('change', () => { if (/^\d\d:\d\d$/.test(t.value)) save(patchFor(t.dataset.looktime, t.value), 'Saved', true); }));
  $('#bg-slidesecs').addEventListener('change', (e) => save({ bg: { slideSecs: Number(e.target.value) } }, 'Saved', true));
  $('#width-mode').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v; if (!v) return;
    save({ chat: { width: v === 'muse' ? 0 : (L.chat.width || 768) } }, 'Saved', true);
    renderLook();
  });

  $('#bg-type').addEventListener('click', async (e) => {
    const v = e.target.closest('button')?.dataset.v; if (!v) return;
    const needs = (v === 'image' && !L.bg.image) || (v === 'slides' && !L.bg.slides.length) || (v === 'video' && !L.bg.video);
    await save({ bg: { type: v } }, needs ? '' : 'Background updated', true);
    renderLook();
    if (needs) setLook(await look.pick(v), 'Background updated');
  });
  $('#bg-fit').addEventListener('click', (e) => { const v = e.target.closest('button')?.dataset.v; if (v) { save({ bg: { fit: v } }, 'Saved', true); renderMedia(); } });
  // Picking and removing pictures/videos (buttons are re-rendered, so delegate).
  $('section[data-sec="appearance"]').addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]');
    if (pick) { pick.classList.add('busy'); setLook(await look.pick(pick.dataset.pick), 'Background updated'); return; }
    const rem = e.target.closest('[data-remove]');
    if (rem) setLook(await look.removeMedia(rem.dataset.remove), 'Removed');
  });

  // Themes
  $('#themes').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      e.stopPropagation();
      if (!del.classList.contains('armed')) { del.classList.add('armed'); del.textContent = 'Delete?'; setTimeout(() => renderThemes(), 3000); return; }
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
  const doSave = async () => { const r = await look.saveTheme($('#t-name').value); closeName(); setLook(r, `Saved “${$('#t-name').value.trim() || 'My theme'}”`); };
  $('#t-name-ok').addEventListener('click', doSave);
  $('#t-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); if (e.key === 'Escape') closeName(); });
  $('#t-export').addEventListener('click', async () => { const r = await look.exportTheme(); if (r.ok) toast(`Exported ${r.name}`); });
  $('#t-import').addEventListener('click', async () => { const r = await look.importTheme(); setLook(r, r.imported ? `Imported “${r.imported}”` : ''); });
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

  look.onChange((s) => setLook(s));
  look.onHealth((h) => { if (L) { L.health = h; renderHealth(h); } });
  setInterval(() => L && renderHealth(L.health), 30000);
  addEventListener('resize', () => L && preview());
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
}

build();
Promise.all([api.getSettings(), look.get()]).then(async ([s, l]) => {
  apply(s);
  await setLook(l);
  show(decodeURIComponent(location.hash.slice(1)) || 'general');
  playCards();
});
