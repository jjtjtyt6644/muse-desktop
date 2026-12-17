// Appearance, page side. Runs inside the Muse page (session preload) and
// restyles it: background layer, glass panels, chat colours and fonts, typing
// animations, a reply sound, and a watcher that re-finds Muse's page parts
// when Muse changes its layout. Muse's own nodes are never edited, only given
// data-aria-* marker attributes; animations play on Aria's own copy of a reply.
const { ipcRenderer } = require('electron');

(() => {
  if (location.protocol !== 'https:' || !/(^|\.)(muse\.ai|meta\.ai)$/.test(location.hostname)) return;

  const EASE = 'cubic-bezier(.2,.8,.2,1)';
  // Where each part of Muse's page is, as of build 17ad0f4 (Dec 2026).
  const PRIMARY = {
    column: '[data-hatch-chat-column]',
    message: '[data-message-item]',
    assistant: '[data-message-role="assistant"]',
    user: '[data-message-role="user"]',
    reply: '[data-hatch-markdown-streaming]',
    bubble: '.hatch-chat-groupable-bubble',
    composer: '[data-hatch-composer-chrome]',
    dock: '[data-hatch-dock-surface]',
  };
  const HOOKS = Object.keys(PRIMARY);
  const SEL = { ...PRIMARY };
  const status = {};
  const FONT_STACK = {
    'Inter': '"Inter", "Segoe UI", system-ui, sans-serif',
    'Space Grotesk': '"Space Grotesk", "Inter", "Segoe UI", system-ui, sans-serif',
    'Segoe UI': '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
    'Georgia': 'Georgia, "Times New Roman", serif',
    'system-ui': 'system-ui, sans-serif',
    'Cascadia Code': '"Cascadia Code", "Cascadia Mono", Consolas, ui-monospace, monospace',
    'Consolas': 'Consolas, "Cascadia Mono", ui-monospace, monospace',
  };
  const DUR = [700, 520, 380, 260, 170];
  const TYPE_RATE = [28, 42, 62, 90, 135];

  let A = null; // appearance state from the main process
  let reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let base = { color: 'rgb(24, 24, 25)', rgb: [24, 24, 25] };
  let panelRgb = [31, 31, 32];
  let styleEl = null;
  let fontsLoaded = false;

  const $$ = (s, r = document) => { try { return [...r.querySelectorAll(s)]; } catch { return []; } };
  const exists = (s) => { try { return !!document.querySelector(s); } catch { return false; } };
  const parseRgb = (c) => { const m = String(c).match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/); return m ? [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]] : null; };
  const near = (a, b, d = 4) => a && b && Math.abs(a[0] - b[0]) <= d && Math.abs(a[1] - b[1]) <= d && Math.abs(a[2] - b[2]) <= d;
  const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const mix = (h, w, t) => { const a = hexRgb(h), b = hexRgb(w); return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join(''); };
  const lum = (h) => { const [r, g, b] = hexRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const motionOff = () => reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bgOn = () => A && !A.bg.hidden && !(A.chrome && A.chrome.window === 'quick' && A.bg.quick === false) && A.bg.type !== 'none' && !(A.bg.type === 'image' && !A.bg.image) && !(A.bg.type === 'video' && !A.bg.video) && !(A.bg.type === 'slides' && !A.bg.slides.length);

  // ---------------------------------------------------------------- colours
  function captureBase() {
    if (styleEl) styleEl.disabled = true;
    const c = getComputedStyle(document.body || document.documentElement).backgroundColor;
    const rgb = parseRgb(c);
    if (rgb && rgb[3] > 0.5) base = { color: `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`, rgb };
    const bub = document.querySelector(SEL.bubble);
    const pr = bub && parseRgb(getComputedStyle(bub).backgroundColor);
    if (pr && pr[3] > 0.5 && !bub.closest(SEL.user)) panelRgb = pr.slice(0, 3);
    if (styleEl) styleEl.disabled = false;
  }

  // ---------------------------------------------------------------- fonts
  async function ensureFonts() {
    if (fontsLoaded || !A) return;
    const need = ['Inter', 'Space Grotesk', 'Cascadia Code'];
    if (!need.includes(A.chat.font) && !need.includes(A.chat.codeFont)) return;
    fontsLoaded = true;
    const faces = await ipcRenderer.invoke('aria:appearance-fonts');
    const css = (faces || []).map((f) => `@font-face{font-family:"${f.family}";font-weight:${f.weight};font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${f.data}) format("woff2")}`).join('\n');
    const el = document.createElement('style');
    el.id = 'aria-fonts';
    el.textContent = css;
    document.documentElement.appendChild(el);
  }

  // ---------------------------------------------------------------- page CSS
  function buildCss() {
    if (!A) return '';
    const s = SEL, out = [];
    const bg = A.bg, chat = A.chat;
    out.push(`[data-aria-hidden]{opacity:0 !important}
[data-aria-twin]{position:absolute !important;margin:0 !important;pointer-events:none !important;box-sizing:border-box;background:none !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important;box-shadow:none !important;border-color:transparent !important;outline:none !important}
[data-aria-twin][data-aria-mt0]>:first-child{margin-top:0 !important}
[data-aria-twin][data-aria-mb0]>:is(:last-child,:has(+ .aria-cursor:last-child)){margin-bottom:0 !important}
[data-aria-twin] .aw{animation-duration:var(--aria-dur,380ms);animation-timing-function:${EASE};animation-fill-mode:both}
[data-aria-twin].aria-fx-fade .aw{position:relative;animation-name:aria-fade}
[data-aria-twin].aria-fx-blur .aw{animation-name:aria-blur}
[data-aria-twin].aria-fx-slide .aw{position:relative;animation-name:aria-slide}
[data-aria-twin].aria-fx-rise .aw{position:relative;animation-name:aria-rise;animation-duration:calc(var(--aria-dur,380ms) * 1.4)}
[data-aria-twin].aria-fx-ink .aw{animation-name:aria-ink;animation-duration:calc(var(--aria-dur,380ms) * 2.2)}
[data-aria-twin].aria-fx-word .aw{animation-name:aria-show;animation-duration:1ms;animation-timing-function:linear}
[data-aria-twin].aria-fx-glow .aw{animation-name:aria-glow;animation-duration:calc(var(--aria-dur,380ms) * 2.4)}
[data-aria-twin].aria-fx-type .aw{position:relative;animation-name:aria-show;animation-duration:1ms;animation-timing-function:linear}
[data-aria-twin] .aria-cursor{position:absolute;left:0;top:0;width:2px;border-radius:2px;background:var(--aria-glow);box-shadow:0 0 6px var(--aria-glow);pointer-events:none;will-change:transform;opacity:0}
[data-aria-twin] .aria-cursor.idle{animation:aria-blink 1.05s steps(1) infinite}
@keyframes aria-fade{from{opacity:0;top:.45em}to{opacity:1;top:0}}
@keyframes aria-blur{from{opacity:0;-webkit-text-fill-color:transparent;text-shadow:0 0 .3em currentColor}55%{opacity:1}to{opacity:1;text-shadow:0 0 0 transparent}}
@keyframes aria-slide{from{opacity:0;left:-.6em}to{opacity:1;left:0}}
@keyframes aria-rise{from{opacity:0;top:.9em}60%{opacity:1}to{opacity:1;top:0}}
@keyframes aria-ink{0%{opacity:0;color:var(--aria-glow)}25%{opacity:1;color:var(--aria-glow)}}
@keyframes aria-glow{0%{opacity:0;color:var(--aria-glow);text-shadow:0 0 .7em var(--aria-glow)}22%{opacity:1;color:var(--aria-glow)}100%{text-shadow:0 0 0 transparent}}
@keyframes aria-show{from{opacity:0}to{opacity:1}}
@keyframes aria-blip{from{opacity:1}to{opacity:1}}
@keyframes aria-blink{0%{opacity:1}50%{opacity:0}}`);
    const glow = chat.accent || 'var(--hatch-accent, #b8f5d0)';
    out.push(`:root{--aria-glow:${glow}}`);

    if (chat.accent) {
      const a = chat.accent, hover = mix(a, '#ffffff', 0.3);
      out.push(`:root,.dark,.dark-elevated,.light{--hatch-accent:${a} !important;--color-hatch-accent:${a} !important;--hatch-accent-hover:${hover} !important;--hatch-accent-muted:${a} !important;--hatch-accent-bg:${a}1f !important;--hatch-accent-bg-solid:${a} !important;--hatch-accent-border:${a}40 !important;--hatch-accent-btn-bg:${a}26 !important;--hatch-accent-btn-bg-hover:${a}40 !important;--hatch-accent-btn-border:${a}59 !important;--hatch-accent-caret:${a} !important;--hatch-accent-gradient-start:${hover} !important;--hatch-accent-gradient-end:${a} !important}
${s.message} a{color:${a} !important}
${s.composer} textarea,${s.composer} [contenteditable]{caret-color:${a} !important}`);
      if (chat.tint) {
        const ink = lum(a) > 0.45 ? '#0b1510' : '#ffffff';
        out.push(`${s.user} ${s.bubble}{background:${a} !important;color:${ink} !important}
${s.user} ${s.bubble} *{color:inherit !important}`);
      }
    }
    if (chat.font) {
      const f = FONT_STACK[chat.font];
      out.push(`${s.message},${s.message} :not(code):not(pre):not(pre *):not(kbd):not(svg):not(svg *),${s.composer},${s.composer} textarea,${s.composer} [contenteditable]{font-family:${f} !important}`);
    }
    if (chat.codeFont) out.push(`${s.message} :is(code,pre,pre *,kbd){font-family:${FONT_STACK[chat.codeFont]} !important}`);
    if (chat.scale !== 100) out.push(`${s.message}{zoom:${chat.scale / 100}}`);
    if (chat.width) out.push(`${s.column}{max-width:${chat.width}px !important}`);

    if (bgOn()) {
      const [r, g, b] = panelRgb, al = bg.panel / 100, pb = bg.panelBlur;
      // With a still picture, the glass shows one pre-blurred copy of the background instead of
      // blurring live behind every panel, which costs a lot of graphics memory.
      const glass = glassSnap
        ? `background:linear-gradient(rgba(${r},${g},${b},${al}),rgba(${r},${g},${b},${al})),url("${glassSnap}") 0 0/100vw 100vh fixed !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important`
        : `background-color:rgba(${r},${g},${b},${al}) !important;backdrop-filter:blur(${pb}px) saturate(1.2) !important;-webkit-backdrop-filter:blur(${pb}px) saturate(1.2) !important`;
      out.push(`html{background:${base.color} !important}
body{background:transparent !important}
[data-aria-clear]{background-color:transparent !important;background-image:none !important}
:root,.dark,.dark-elevated,.light{--hatch-agent-bubble-bg:rgba(${r},${g},${b},${al}) !important}
${s.message}:not(${s.user}) ${s.bubble}:not([data-aria-keep]){${glass}}
${s.message}:not(${s.user}) ${s.bubble}[data-aria-keep]{background-color:rgb(${r},${g},${b}) !important}
${s.composer}:not([data-aria-keep]){${glass}}`);
      // Sidebar and top bars: thin glass with "Cover everything", normal glass without.
      const ta = (al * 0.42).toFixed(2);
      const thin = glassSnap
        ? `background:linear-gradient(rgba(${r},${g},${b},${ta}),rgba(${r},${g},${b},${ta})),url("${glassSnap}") 0 0/100vw 100vh fixed !important;backdrop-filter:none !important;-webkit-backdrop-filter:none !important`
        : `background-color:rgba(${r},${g},${b},${ta}) !important;background-image:none !important;backdrop-filter:blur(${pb}px) saturate(1.15) !important;-webkit-backdrop-filter:blur(${pb}px) saturate(1.15) !important`;
      out.push(bg.cover ? `${s.dock}:not([data-aria-keep]){${thin}}\n[data-aria-edge]{${thin}}` : `${s.dock}:not([data-aria-keep]){${glass}}`);
    }
    if (A.chrome && A.chrome.titlebar) {
      out.push(`html{padding-top:${TB}px !important;box-sizing:border-box !important;height:100% !important}
body{height:100% !important}
[data-aria-vh]{height:calc(100vh - ${TB}px) !important;min-height:0 !important;max-height:calc(100vh - ${TB}px) !important}
[data-aria-top]{top:${TB}px !important}`);
    }
    return out.join('\n');
  }
  function applyCss() {
    if (!styleEl || !styleEl.isConnected) {
      styleEl = document.createElement('style');
      styleEl.id = 'aria-appearance';
      document.documentElement.appendChild(styleEl);
    }
    styleEl.textContent = buildCss();
  }

  // ---------------------------------------------------------------- background
  // Where a picture sits in a box. The same maths runs in Settings' previews (settings.js).
  function frameLayout(bw, bh, iw, ih, fit, fr) {
    const turned = fr.rot % 180 !== 0;
    const pw = turned ? bh : bw, ph = turned ? bw : bh; // the picture's own box, before turning
    iw = iw || pw; ih = ih || ph;
    const z = fr.zoom / 100;
    const s = fit === 'fit' ? Math.min(pw / iw, ph / ih) * z : fit === 'fill' ? Math.max(pw / iw, ph / ih) * z : z;
    const w = iw * s, h = ih * s;
    // The point to keep in view is given in window percentages; turn it into the picture box's own.
    let u = fr.x, v = fr.y;
    if (fr.rot === 90) [u, v] = [v, 100 - u];
    else if (fr.rot === 180) [u, v] = [100 - u, 100 - v];
    else if (fr.rot === 270) [u, v] = [100 - v, u];
    if (fr.flip) u = 100 - u;
    return { pw, ph, w, h, s, left: (pw - w) * u / 100, top: (ph - h) * v / 100,
      transform: `translate(-50%, -50%) rotate(${fr.rot}deg)${fr.flip ? ' scaleX(-1)' : ''}` };
  }
  const FRAME0 = { x: 50, y: 50, zoom: 100, rot: 0, flip: false };
  const mediaOf = (id) => (A.media || []).find((m) => m.id === id);

  let bgHost = null, bgRoot = null, slideTimer = null, slideIndex = 0;
  const blobs = new Map(); // media id -> { url, blob }
  const derived = new Map(); // "id|kind|n" -> blob url (pre-blurred copies, still frames)
  const lumCache = new Map(); // media id -> average brightness 0..1
  async function blobFor(id) {
    if (blobs.has(id)) return blobs.get(id).url;
    const r = await ipcRenderer.invoke('aria:appearance-media', id);
    if (!r) return '';
    const blob = new Blob([r.bytes], { type: r.mime });
    const url = URL.createObjectURL(blob);
    blobs.set(id, { url, blob });
    return url;
  }
  function releaseBlobs(keep) {
    for (const [id, b] of blobs) if (!keep.has(id)) { URL.revokeObjectURL(b.url); blobs.delete(id); }
    for (const [k, url] of derived) if (!keep.has(k.split('|')[0])) { URL.revokeObjectURL(url); derived.delete(k); }
  }
  async function bitmap(id) { const b = blobs.get(id); return b ? createImageBitmap(b.blob) : null; }
  // Real size of a picture as shown (photos turned upright), measured once.
  const dimCache = new Map();
  async function dimsOf(id) {
    if (dimCache.has(id)) return dimCache.get(id);
    let d = { w: 0, h: 0 };
    try { const bm = await bitmap(id); if (bm) { d = { w: bm.width, h: bm.height }; bm.close(); } } catch {}
    dimCache.set(id, d);
    return d;
  }
  // Average brightness of a picture (or a video frame), for the readability guard.
  function brightness(src, w, h) {
    const c = new OffscreenCanvas(24, 24), g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(src, 0, 0, w, h, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [r, gg, b] = [d[i], d[i + 1], d[i + 2]].map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      sum += 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    }
    return sum / (d.length / 4);
  }
  async function pictureBrightness(id) {
    if (lumCache.has(id)) return lumCache.get(id);
    try { const bm = await bitmap(id); if (bm) { lumCache.set(id, brightness(bm, bm.width, bm.height)); bm.close(); } } catch {}
    return lumCache.get(id) ?? 0;
  }
  // Dim needed so bright pictures don't wash out text (never lowers the user's own dim).
  function effectiveDim(lum) {
    const d = A.bg.dim;
    if (!A.bg.autoDim || !(lum > 0.22)) return d;
    return Math.max(d, Math.min(75, Math.round((1 - 0.22 / lum) * 100)));
  }
  // A blurred copy made once, so heavy blur costs nothing while you chat. Edges are
  // stretched outward first so the blur never fades to a dark rim.
  async function preBlurred(id, imgBlur) {
    const key = `${id}|blur|${Math.round(imgBlur)}`;
    if (derived.has(key)) return derived.get(key);
    const bm = await bitmap(id);
    if (!bm) return '';
    const f = Math.min(1, 12 / imgBlur);
    const w = Math.max(8, Math.round(bm.width * f)), h = Math.max(8, Math.round(bm.height * f));
    const r = imgBlur * f, pad = Math.ceil(r * 3);
    const c = new OffscreenCanvas(w + pad * 2, h + pad * 2), g = c.getContext('2d');
    const W = bm.width, H = bm.height;
    g.drawImage(bm, pad, pad, w, h);
    g.drawImage(bm, 0, 0, 1, H, 0, pad, pad, h); g.drawImage(bm, W - 1, 0, 1, H, pad + w, pad, pad, h);
    g.drawImage(bm, 0, 0, W, 1, pad, 0, w, pad); g.drawImage(bm, 0, H - 1, W, 1, pad, pad + h, w, pad);
    g.drawImage(bm, 0, 0, 1, 1, 0, 0, pad, pad); g.drawImage(bm, W - 1, 0, 1, 1, pad + w, 0, pad, pad);
    g.drawImage(bm, 0, H - 1, 1, 1, 0, pad + h, pad, pad); g.drawImage(bm, W - 1, H - 1, 1, 1, pad + w, pad + h, pad, pad);
    bm.close();
    const out = new OffscreenCanvas(w, h), og = out.getContext('2d');
    og.filter = `blur(${r.toFixed(2)}px)`;
    og.drawImage(c, -pad, -pad);
    const url = URL.createObjectURL(await out.convertToBlob({ type: 'image/jpeg', quality: 0.9 }));
    derived.set(key, url);
    return url;
  }
  // First frame of a GIF, shown instead of the animation on battery.
  async function stillFrame(id) {
    const key = `${id}|still|0`;
    if (derived.has(key)) return derived.get(key);
    const bm = await bitmap(id);
    if (!bm) return '';
    const c = new OffscreenCanvas(bm.width, bm.height); c.getContext('2d').drawImage(bm, 0, 0); bm.close();
    const url = URL.createObjectURL(await c.convertToBlob({ type: 'image/png' }));
    derived.set(key, url);
    return url;
  }

  // Battery saver: pause moving backgrounds on battery or while the window is hidden.
  let onBattery = false;
  navigator.getBattery?.().then((b) => {
    const upd = () => { const was = onBattery; onBattery = !b.charging; if (was !== onBattery && A && bgOn()) applyBackground(); };
    upd(); b.addEventListener('chargingchange', upd);
  }).catch(() => {});
  const saving = () => !!(A && A.bg.saver && onBattery);
  // Hidden or minimised for 30 seconds: drop the background and its copies; back on show.
  let parkTimer = null, parked = false;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(parkTimer);
    if (document.hidden) {
      parkTimer = setTimeout(() => {
        if (!bgHost) return;
        parked = true; bgToken++; clearInterval(slideTimer); clearTimeout(blurTimer);
        bgHost.remove(); bgHost = null; bgRoot = null;
        releaseBlobs(new Set());
        for (const u of derived.values()) URL.revokeObjectURL(u);
        derived.clear();
        setGlass(null);
      }, 30000);
    } else if (parked) { parked = false; if (A && bgOn()) applyBackground(); }
  });
  document.addEventListener('visibilitychange', () => {
    const v = bgRoot && bgRoot.getElementById('v');
    if (!v || v.closest('[hidden]')) return;
    if (document.hidden || saving()) v.pause(); else v.play().catch(() => {});
  });

  function gradientCss(name) {
    const g = (A.gradients || {})[name] || ['#2f8a68', '#1d5470', '#0c1714'];
    return `radial-gradient(120% 90% at 18% 20%, ${g[0]} 0%, transparent 62%), radial-gradient(110% 90% at 88% 85%, ${g[1]} 0%, transparent 60%), ${g[2]}`;
  }
  function ensureBgHost() {
    if (bgHost && bgHost.isConnected) return;
    bgHost = document.createElement('div');
    bgHost.id = 'aria-background';
    bgHost.style.cssText = 'position:fixed;inset:0;z-index:-1;pointer-events:none;contain:strict;';
    bgRoot = bgHost.attachShadow({ mode: 'closed' });
    bgRoot.innerHTML = `<style>
      :host{all:initial}
      .st{position:absolute;overflow:hidden;transition:opacity 1.2s ${EASE};will-change:opacity}
      .st.off{opacity:0}
      .pic{position:absolute;left:50%;top:50%;background-repeat:no-repeat}
      video{position:absolute;display:block}
      .dim{position:absolute;inset:0;transition:opacity .3s ${EASE}}
      .drift{animation:drift 70s ease-in-out infinite alternate}
      @keyframes drift{from{transform:scale(1.06) translate(-1.2%,-1%)}to{transform:scale(1.1) translate(1.2%,1%)}}
    </style><div class="st" id="sa"><div class="pic" id="pa"></div></div><div class="st off" id="sb"><div class="pic" id="pb"></div></div>
    <div class="st" id="sv" hidden><div class="pic" id="pv"><video id="v" muted loop playsinline></video></div></div><div class="dim" id="dim"></div>`;
    document.documentElement.appendChild(bgHost);
  }
  // Size and place one layer: stage (blur, drift) → picture box (turn, flip) → picture.
  function placeLayer(stage, pic, m, opts) {
    const bg = A.bg, fr = (m && ((A.chrome && A.chrome.window === 'quick' && m.frameQ) || m.frame)) || FRAME0;
    const pad = opts.cssBlur ? Math.ceil(opts.cssBlur * 2) : 0;
    stage.style.inset = `-${pad}px`;
    stage.style.filter = opts.cssBlur ? `blur(${opts.cssBlur}px)` : '';
    const bw = innerWidth + pad * 2, bh = innerHeight + pad * 2;
    const fit = opts.gradient ? 'fill' : bg.fit;
    const L = frameLayout(bw, bh, opts.w, opts.h, fit, opts.gradient ? FRAME0 : fr);
    pic.style.width = L.pw + 'px'; pic.style.height = L.ph + 'px'; pic.style.transform = L.transform;
    if (opts.video) {
      opts.video.style.width = L.w + 'px'; opts.video.style.height = L.h + 'px';
      opts.video.style.left = L.left + 'px'; opts.video.style.top = L.top + 'px';
      return L;
    }
    if (opts.gradient) { pic.style.background = opts.gradient; return L; }
    pic.style.background = '';
    pic.style.backgroundImage = opts.url ? `url("${opts.url}")` : '';
    pic.style.backgroundSize = `${L.w}px ${L.h}px`;
    pic.style.backgroundRepeat = fit === 'tile' ? 'repeat' : 'no-repeat';
    pic.style.backgroundPosition = `${L.left}px ${L.top}px`;
    return L;
  }
  // A still picture with the right blur: live CSS blur while settings change, then the
  // pre-blurred copy once things settle.
  let blurTimer = null;
  async function showPicture(stage, pic, m, token) {
    const bg = A.bg;
    let url = await blobFor(m.id);
    if (token !== bgToken) return null;
    if (m.anim && saving()) url = await stillFrame(m.id);
    if (token !== bgToken) return null;
    const dims = await dimsOf(m.id);
    if (token !== bgToken) return null;
    const L = placeLayer(stage, pic, m, { ...dims, url, cssBlur: bg.blur });
    if (bg.blur >= 4 && !(m.anim && !saving())) {
      const imgBlur = bg.blur / Math.max(0.01, L.s);
      clearTimeout(blurTimer);
      blurTimer = setTimeout(async () => {
        try {
          const soft = await preBlurred(m.id, imgBlur);
          if (token !== bgToken || !soft) return;
          placeLayer(stage, pic, m, { ...dims, url: soft, cssBlur: 0 });
        } catch {}
      }, 350);
    }
    return pictureBrightness(m.id);
  }

  let glassSnap = null;
  function setGlass(url) {
    if (url === glassSnap) return;
    const old = glassSnap; glassSnap = url; applyCss();
    if (old) setTimeout(() => URL.revokeObjectURL(old), 500);
  }
  // One window-sized, blurred copy of the background for the glass panels.
  async function makeGlass(m, lum, token) {
    const bg = A.bg, fr = (m && ((A.chrome && A.chrome.window === 'quick' && m.frameQ) || m.frame)) || FRAME0;
    if (!(bg.panelBlur > 0 && !bg.drift && bg.fit !== 'tile' && !(m.anim && !saving()))) return setGlass(null);
    try {
      const dims = await dimsOf(m.id), bm = await bitmap(m.id);
      if (!bm) return setGlass(null);
      if (token !== bgToken) { bm.close(); return; }
      const pad = bg.blur ? Math.ceil(bg.blur * 2) : 0, k = 0.5;
      const L = frameLayout(innerWidth + pad * 2, innerHeight + pad * 2, dims.w, dims.h, bg.fit, fr);
      const c = new OffscreenCanvas(Math.max(8, Math.round(innerWidth * k)), Math.max(8, Math.round(innerHeight * k))), g = c.getContext('2d');
      g.fillStyle = base.color; g.fillRect(0, 0, c.width, c.height);
      const blur = Math.hypot(bg.blur || 0, bg.panelBlur) * k;
      g.filter = `blur(${blur.toFixed(2)}px) saturate(1.2)`;
      // Same placement as the picture layer: a box centred on the window, turned and flipped.
      g.save(); g.scale(k, k); g.translate(innerWidth / 2, innerHeight / 2); g.rotate(fr.rot * Math.PI / 180); if (fr.flip) g.scale(-1, 1);
      g.drawImage(bm, -L.pw / 2 + L.left, -L.ph / 2 + L.top, L.w, L.h);
      g.restore(); bm.close();
      g.filter = 'none'; g.globalAlpha = effectiveDim(lum) / 100; g.fillStyle = base.color; g.fillRect(0, 0, c.width, c.height);
      const url = URL.createObjectURL(await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 }));
      if (token !== bgToken) { URL.revokeObjectURL(url); return; }
      setGlass(url);
    } catch { setGlass(null); }
  }

  let bgToken = 0;
  async function applyBackground() {
    const token = ++bgToken;
    clearInterval(slideTimer);
    clearTimeout(blurTimer);
    if (!bgOn()) {
      setGlass(null);
      if (bgHost) bgHost.remove();
      bgHost = null;
      releaseBlobs(new Set());
      clearLayers();
      return;
    }
    ensureBgHost();
    const bg = A.bg, $r = (id) => bgRoot.getElementById(id);
    const sa = $r('sa'), sb = $r('sb'), sv = $r('sv'), pa = $r('pa'), pb = $r('pb'), pv = $r('pv'), v = $r('v'), dim = $r('dim');
    const drift = bg.drift && !motionOff() && !saving();
    for (const el of [sa, sb, sv]) el.classList.toggle('drift', drift);
    dim.style.background = base.color;
    const setDim = (lum) => { if (token === bgToken) dim.style.opacity = String(effectiveDim(lum) / 100); };
    setDim(0);
    const keep = new Set();
    if (bg.type === 'video') {
      setGlass(null);
      keep.add(bg.video);
      const m = mediaOf(bg.video);
      const url = await blobFor(bg.video);
      if (token !== bgToken) return;
      sa.classList.add('off'); sb.classList.add('off'); sv.hidden = false;
      const place = () => placeLayer(sv, pv, m, { w: v.videoWidth, h: v.videoHeight, video: v, cssBlur: bg.blur });
      if (v.src !== url) {
        v.src = url;
        v.addEventListener('loadeddata', () => {
          place();
          try { setDim(brightness(v, v.videoWidth, v.videoHeight)); } catch {}
        }, { once: true });
      }
      place();
      if (document.hidden || saving()) v.pause(); else v.play().catch(() => {});
    } else {
      sv.hidden = true; if (v.getAttribute('src')) { v.removeAttribute('src'); v.load(); }
      if (bg.type === 'gradient') {
        placeLayer(sa, pa, null, { gradient: gradientCss(bg.gradient), cssBlur: bg.blur });
        sa.classList.remove('off'); sb.classList.add('off');
      }
      if (bg.type === 'image') {
        keep.add(bg.image);
        const m = mediaOf(bg.image) || { id: bg.image };
        const lum = await showPicture(sa, pa, m, token);
        if (lum == null) return;
        sa.classList.remove('off'); sb.classList.add('off');
        setDim(lum);
        makeGlass(m, lum, token);
      } else setGlass(null);
      if (bg.type === 'slides') {
        const ids = bg.slides;
        let front = sa, back = sb, frontPic = pa, backPic = pb;
        const show = async (i) => {
          const id = ids[i % ids.length], next = ids[(i + 1) % ids.length];
          const lum = await showPicture(back, backPic, mediaOf(id) || { id }, token);
          if (lum == null) return;
          back.classList.remove('off'); front.classList.add('off');
          [front, back] = [back, front]; [frontPic, backPic] = [backPic, frontPic];
          setDim(lum);
          // Load only what's on screen and the one after it.
          const keepNow = new Set([id, next]);
          blobFor(next);
          setTimeout(() => { if (token === bgToken) releaseBlobs(keepNow); }, 1500);
        };
        slideIndex = slideIndex % ids.length;
        await show(slideIndex);
        if (token !== bgToken) return;
        if (ids.length > 1) slideTimer = setInterval(() => show(++slideIndex), bg.slideSecs * 1000);
        scanLayers(true);
        return;
      }
    }
    releaseBlobs(keep);
    scanLayers(true);
  }
  let resizeTimer = null;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (A && bgOn()) applyBackground(); markTitlebarFix(); }, 250); });

  // Muse paints solid page-coloured layers over the whole window. With a
  // background on, those get marked see-through. Found by colour, not by name,
  // so it keeps working when Muse renames things. With "Cover everything", the
  // dark bars along the window edges (sidebar, top bar) get thin glass too.
  // Pop-ups, menus and dialogs are never touched.
  let scanTimer = null, lastScan = 0;
  const POPUPS = '[role="dialog"],[role="menu"],[role="listbox"],[role="tooltip"],[aria-modal="true"],[data-radix-popper-content-wrapper]';
  function clearLayers() { for (const el of $$('[data-aria-clear],[data-aria-edge],[data-aria-keep]')) { el.removeAttribute('data-aria-clear'); el.removeAttribute('data-aria-edge'); el.removeAttribute('data-aria-keep'); } }
  function scanLayers(force) {
    if (!bgOn()) return;
    const now = Date.now();
    if (!force && now - lastScan < 2000) { clearTimeout(scanTimer); scanTimer = setTimeout(() => scanLayers(true), 2000 - (now - lastScan)); return; }
    lastScan = now;
    const W = innerWidth, H = innerHeight, area = W * H, cover = !!A.bg.cover;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (el) => {
        if (el.id === 'aria-background' || el.matches?.(`${SEL.message}, svg, pre, video, img, canvas, iframe, [data-aria-twin], ${POPUPS}`)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n = 0;
    styleEl && (styleEl.disabled = true);
    const clear = [], edges = [], kept = [];
    for (let el = walker.nextNode(); el && n < 4000; el = walker.nextNode(), n++) {
      const r = el.getBoundingClientRect();
      const big = r.width * r.height >= area * 0.12;
      const edge = cover && ((r.top <= 2 && r.width >= W * 0.5 && r.height <= 140) || (r.left <= 2 && r.height >= H * 0.6 && r.width <= 420));
      if (!big && !edge) continue;
      if (matchesSpot(el)) { kept.push(el); continue; }
      const cs = getComputedStyle(el);
      const c = parseRgb(cs.backgroundColor);
      const solid = c && c[3] > 0.6 && near(c, base.rgb, cover ? 18 : 4);
      const fade = cs.backgroundImage.includes('gradient') && cs.backgroundImage.includes(`rgb(${base.rgb[0]}, ${base.rgb[1]}, ${base.rgb[2]})`);
      if (!solid && !fade) continue;
      // Soft fades (like the one at the top of the chat) just go see-through: glass on
      // them would blur the messages scrolling underneath into a smeared box.
      if (fade && !solid) clear.push(el);
      else if (big && !edge) clear.push(el); else edges.push(el);
    }
    styleEl && (styleEl.disabled = false);
    for (const el of $$('[data-aria-clear],[data-aria-edge]')) if (!clear.includes(el) && !edges.includes(el)) { el.removeAttribute('data-aria-clear'); el.removeAttribute('data-aria-edge'); }
    for (const el of clear) el.setAttribute('data-aria-clear', '');
    for (const el of edges) el.setAttribute('data-aria-edge', '');
    if (A.spots && A.spots.length) for (const el of $$(`${SEL.bubble},${SEL.composer},${SEL.dock}`)) if (matchesSpot(el)) kept.push(el);
    for (const el of $$('[data-aria-keep]')) if (!kept.includes(el)) el.removeAttribute('data-aria-keep');
    for (const el of kept) el.setAttribute('data-aria-keep', '');
  }

  // ---------------------------------------------------------------- title bar
  // With "Picture behind the title bar" on, Aria's window has no title bar of its
  // own: Muse moves down 32px and a see-through strip above it drags the window.
  const TB = 32;
  let tbHost = null;
  function titlebarOn() { return !!(A && A.chrome && A.chrome.titlebar); }
  function applyTitlebar() {
    if (!titlebarOn()) { if (tbHost) { tbHost.remove(); tbHost = null; } for (const el of $$('[data-aria-vh],[data-aria-top]')) { el.removeAttribute('data-aria-vh'); el.removeAttribute('data-aria-top'); } return; }
    if (!tbHost || !tbHost.isConnected) {
      tbHost = document.createElement('div');
      tbHost.id = 'aria-titlebar';
      tbHost.style.cssText = `position:fixed;left:0;right:0;top:0;height:${TB}px;z-index:2147483000;-webkit-app-region:drag;app-region:drag;`;
      const r = tbHost.attachShadow({ mode: 'closed' });
      r.innerHTML = `<style>:host{all:initial}div{height:${TB}px;display:flex;align-items:center;padding-left:14px;font:600 12px/1 "Segoe UI",system-ui,sans-serif;color:rgba(255,255,255,.78);letter-spacing:.01em;text-shadow:0 1px 2px rgba(0,0,0,.35)}</style><div>Aria</div>`;
      document.documentElement.appendChild(tbHost);
    }
    tbHost.style.background = bgOn() ? 'transparent' : base.color;
    markTitlebarFix();
  }
  // Elements sized to the full window (100vh) or pinned to its top edge move down
  // with the page, so nothing hides under the strip or falls off the bottom.
  function markTitlebarFix() {
    if (!titlebarOn() || !document.body) return;
    const H = innerHeight;
    styleEl && (styleEl.disabled = true);
    const vh = [], top = [];
    const walk = (el, depth) => {
      if (depth > 7) return;
      for (const c of el.children) {
        if (c.id === 'aria-background' || c.id === 'aria-titlebar' || c.matches(POPUPS)) continue;
        const cs = getComputedStyle(c);
        if (cs.display === 'none') continue;
        const r = c.getBoundingClientRect();
        if (cs.position === 'fixed') { if (r.top <= 1 && r.height > 0) top.push(c); continue; }
        if (r.height >= H - 1 && r.height <= H + 1) vh.push(c);
        walk(c, depth + 1);
      }
    };
    walk(document.body, 0);
    styleEl && (styleEl.disabled = false);
    for (const el of $$('[data-aria-vh]')) if (!vh.includes(el)) el.removeAttribute('data-aria-vh');
    for (const el of $$('[data-aria-top]')) if (!top.includes(el)) el.removeAttribute('data-aria-top');
    vh.forEach((el) => el.setAttribute('data-aria-vh', ''));
    top.forEach((el) => el.setAttribute('data-aria-top', ''));
  }

  // ---------------------------------------------------------------- watcher
  // Selector from an element's stable traits (data-* names, readable classes).
  function derive(el, maxCount) {
    const tag = el.tagName.toLowerCase();
    const attrs = [...el.attributes].filter((a) => a.name.startsWith('data-') && !/(id|key|impression|entry-point|pel-click|state|index|position|count)$/.test(a.name) && !a.name.startsWith('data-aria'));
    const attrSel = attrs.slice(0, 2).map((a) => (a.value && a.value.length < 24 && !/\d{3}/.test(a.value) && !/[{"]/.test(a.value)) ? `[${a.name}="${a.value}"]` : `[${a.name}]`).join('');
    const classes = (typeof el.className === 'string' ? el.className.split(/\s+/) : []).filter((c) => /^[a-z][a-z0-9-]{2,40}$/.test(c) && !/^(flex|grid|block|relative|absolute|hidden|w-|h-|p[xytblr]?-|m[xytblr]?-|gap-|text-|bg-|min-|max-|items-|justify-|rounded|overflow|z-|border|shadow|opacity|transition|duration|ease)/.test(c));
    const tries = [];
    if (attrSel) tries.push(tag + attrSel);
    if (classes.length) tries.push(`${tag}.${classes.slice(0, 2).join('.')}`);
    if (attrSel && classes.length) tries.push(`${tag}${attrSel}.${classes[0]}`);
    for (const t of tries) {
      const hits = $$(t);
      if (hits.includes(el) && hits.length <= maxCount) return t;
    }
    return null;
  }
  const inputEl = () => { const all = $$('textarea, [contenteditable="true"]').filter((e) => e.offsetParent); return all[all.length - 1] || null; };
  const HEUR = {
    composer() {
      let el = inputEl();
      for (let i = 0; el && i < 9; i++, el = el.parentElement) {
        const cs = getComputedStyle(el);
        const c = parseRgb(cs.backgroundColor);
        if (((c && c[3] > 0.2) || cs.backdropFilter !== 'none') && parseFloat(cs.borderTopLeftRadius) >= 12) return el;
      }
      return null;
    },
    column() {
      // Walk up from the newest message first (the column holds the messages), then from the message box.
      const msgs = $$(SEL.message);
      for (let el of [msgs[msgs.length - 1], document.querySelector(SEL.composer) || inputEl()]) {
        for (let i = 0; el && i < 12; i++, el = el.parentElement) {
          const cs = getComputedStyle(el);
          if (cs.maxWidth !== 'none' && el.offsetWidth < innerWidth * 0.95 && el.offsetWidth > 300) return el;
        }
      }
      return null;
    },
    message() {
      // A container whose children repeat the same shape and hold text, above the message box.
      const comp = document.querySelector(SEL.composer) || inputEl();
      const limit = comp ? comp.getBoundingClientRect().top + 40 : innerHeight;
      let best = null, bestN = 1;
      for (const box of $$('main div, body > div div')) {
        if (box.childElementCount < 2 || box.childElementCount > 400) continue;
        const kids = [...box.children];
        const sig = (k) => k.tagName + '.' + (typeof k.className === 'string' ? k.className.split(/\s+/).slice(0, 2).join('.') : '');
        const first = sig(kids[0]);
        const same = kids.filter((k) => sig(k) === first && (k.textContent || '').trim().length > 0);
        if (same.length > bestN && box.getBoundingClientRect().top < limit && box.offsetWidth > 280) { best = same; bestN = same.length; }
        if (bestN > 30) break;
      }
      if (!best) return null;
      best.forEach((k) => k.setAttribute('data-aria-msg', ''));
      return best[best.length - 1];
    },
  };
  // Mark who wrote each message by where it sits: right-aligned = you.
  function tagRoles() {
    for (const m of $$(SEL.message)) {
      if (m.hasAttribute('data-aria-role')) continue;
      const mr = m.getBoundingClientRect();
      const textEl = [...m.querySelectorAll('p, span, div')].find((e) => e.childElementCount === 0 && (e.textContent || '').trim());
      if (!textEl || !mr.width) continue;
      const tr = textEl.getBoundingClientRect();
      m.setAttribute('data-aria-role', (tr.left - mr.left) > mr.width * 0.25 ? 'user' : 'agent');
    }
  }
  function tagBubbles() {
    for (const m of $$(SEL.message)) {
      if (m.querySelector('[data-aria-bubble]')) continue;
      const b = [...m.querySelectorAll('div')].find((e) => { const cs = getComputedStyle(e); const c = parseRgb(cs.backgroundColor); return c && c[3] > 0.3 && parseFloat(cs.borderTopLeftRadius) >= 10; });
      if (b) b.setAttribute('data-aria-bubble', '');
    }
  }

  let lastHealth = '', relearnedTotal = 0, firstCheck = true;
  const prevFeatures = {};
  function check(reason) {
    if (!A || !document.body) return;
    const build = document.documentElement.getAttribute('data-hatch-build') || '';
    const learned = (A.learned && A.learned.hooks) || {};
    const newLearned = { ...learned };
    let relearned = 0;
    const onChat = !!inputEl();
    for (const h of HOOKS) {
      if (exists(PRIMARY[h])) { SEL[h] = PRIMARY[h]; status[h] = 'ok'; continue; }
      if (learned[h] && exists(learned[h])) { SEL[h] = learned[h]; status[h] = 'adapted'; relearned++; continue; }
      let el = null;
      if (h === 'composer') el = HEUR.composer();
      else if (h === 'column') el = HEUR.column();
      else if (h === 'message') el = HEUR.message();
      if (el) {
        const d = derive(el, h === 'message' ? 500 : 6);
        if (d) { SEL[h] = d; newLearned[h] = d; }
        else if (h === 'message') SEL[h] = '[data-aria-msg]';
        else { el.setAttribute(`data-aria-hook-${h}`, ''); SEL[h] = `[data-aria-hook-${h}]`; }
        status[h] = 'adapted'; relearned++;
        continue;
      }
      if (h === 'assistant' || h === 'user') {
        if (exists(SEL.message)) { tagRoles(); SEL[h] = h === 'user' ? '[data-aria-role="user"]' : '[data-aria-role="agent"]'; status[h] = 'adapted'; relearned++; }
        else status[h] = 'idle';
        continue;
      }
      if (h === 'bubble') {
        if (exists(SEL.message)) { tagBubbles(); SEL[h] = '[data-aria-bubble]'; status[h] = exists('[data-aria-bubble]') ? 'adapted' : 'paused'; if (status[h] === 'adapted') relearned++; }
        else status[h] = 'idle';
        continue;
      }
      if (h === 'reply') { status[h] = replyLearned ? 'adapted' : (exists(SEL.message) ? 'idle' : 'idle'); if (replyLearned) SEL.reply = replyLearned; continue; }
      status[h] = (onChat && (h === 'composer' || h === 'column')) ? 'paused' : 'idle';
    }
    if (status.reply === 'idle' && typingPaused) status.reply = 'paused';
    const f = (...hs) => (hs.some((h) => status[h] === 'paused') ? 'paused' : hs.some((h) => status[h] === 'adapted') ? 'adapted' : hs.every((h) => status[h] === 'idle') ? 'idle' : 'ok');
    const features = { background: 'ok', bubbles: f('bubble', 'user'), replyText: f('reply'), messageBox: f('composer'), chatColumn: f('column') };
    relearnedTotal = relearned;
    applyCss();
    const report = { build, hooks: { ...status }, features, relearned };
    const key = JSON.stringify(report);
    const learnedChanged = JSON.stringify(newLearned) !== JSON.stringify(learned);
    if (key !== lastHealth || learnedChanged || reason === 'manual') {
      lastHealth = key;
      ipcRenderer.send('aria:appearance-health', { ...report, learned: newLearned });
    }
    // A small note when Muse changed something since last time.
    if (A.watch.notify && !firstCheck) {
      const changed = Object.entries(features).filter(([k, v]) => (v === 'adapted' || v === 'paused') && prevFeatures[k] && prevFeatures[k] !== v);
      if (changed.length) note(changed.some(([, v]) => v === 'paused') ? 'Muse changed its page. Aria paused a style it couldn’t match.' : 'Muse changed its page. Aria found its way again.');
    }
    if (firstCheck && A.watch.notify && A.health && A.health.build && build && A.health.build !== build) {
      const bad = Object.values(features).some((v) => v === 'paused');
      if (relearned || bad) note(bad ? 'Muse updated. Aria paused a style it couldn’t match.' : 'Muse updated. Aria re-learned its page.');
    }
    Object.assign(prevFeatures, features);
    firstCheck = false;
  }

  // ---------------------------------------------------------------- note (toast)
  let noteHost = null, noteTimer = null;
  function note(text) {
    if (!noteHost || !noteHost.isConnected) {
      noteHost = document.createElement('div');
      noteHost.id = 'aria-note';
      const sr = noteHost.attachShadow({ mode: 'open' });
      sr.innerHTML = `<style>
        .n{position:fixed;left:50%;bottom:96px;transform:translate(-50%,8px);opacity:0;z-index:2147483600;display:flex;align-items:center;gap:10px;
          background:#171c22;color:#e8ecef;border:1px solid rgba(255,255,255,.12);border-radius:10px;padding:9px 12px 9px 14px;
          font:500 13px/1.4 "Inter","Segoe UI",system-ui,sans-serif;transition:opacity .22s ${EASE},transform .22s ${EASE};pointer-events:none}
        .n.on{opacity:1;transform:translate(-50%,0);pointer-events:auto}
        i{width:6px;height:6px;border-radius:50%;background:#ffd479;flex:none}
        button{border:0;background:none;color:#b8f5d0;font:600 12.5px inherit;font-family:inherit;cursor:pointer;padding:2px 4px;border-radius:6px}
        button:focus-visible{outline:2px solid #b8f5d0;outline-offset:2px}
      </style><div class="n" role="status"><i></i><span></span><button type="button">Details</button></div>`;
      sr.querySelector('button').addEventListener('click', () => ipcRenderer.send('aria:open-settings', 'appearance/compat'));
      document.documentElement.appendChild(noteHost);
    }
    const n = noteHost.shadowRoot.querySelector('.n');
    n.querySelector('span').textContent = text;
    requestAnimationFrame(() => n.classList.add('on'));
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => n.classList.remove('on'), 6000);
  }

  // ---------------------------------------------------------------- sound
  let audio = null;
  function playSound(kind, volume) {
    if (!kind || kind === 'off' || !volume) return;
    try {
      audio = audio || new AudioContext();
      if (audio.state === 'suspended') audio.resume();
      const t = audio.currentTime, out = audio.createGain();
      out.gain.value = (volume / 100) * 0.5;
      out.connect(audio.destination);
      const tone = (freq, start, len, peak, type = 'sine', to) => {
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = type; o.frequency.setValueAtTime(freq, t + start);
        if (to) o.frequency.exponentialRampToValueAtTime(to, t + start + len * 0.6);
        g.gain.setValueAtTime(0.0001, t + start);
        g.gain.exponentialRampToValueAtTime(peak, t + start + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + start + len);
        o.connect(g); g.connect(out); o.start(t + start); o.stop(t + start + len + 0.05);
      };
      if (kind === 'chime') { tone(880, 0, 0.9, 0.5); tone(1318.5, 0.09, 1.1, 0.4); }
      if (kind === 'pop') tone(620, 0, 0.16, 0.7, 'sine', 180);
      if (kind === 'bell') { tone(660, 0, 2.2, 0.5); tone(1320, 0, 1.4, 0.18); tone(1980, 0, 0.9, 0.08); }
    } catch {}
  }

  // ---------------------------------------------------------------- typing
  // Each new reply gets a "twin": Aria's own copy, laid exactly over Muse's
  // (which is made invisible but keeps its place). New words animate in the
  // twin; when Muse is done and the last word has settled, the twin goes and
  // Muse's own text is shown again.
  const tracked = new Map();
  const gaveUp = new WeakSet(); // replies Aria couldn't line up: Muse's own text shows, never replayed
  let replyLearned = '', typingPaused = false;
  const growth = new Map(); // element -> last time its text grew (fallback detection)

  const typingOn = () => A && A.typing.style !== 'muse' && !motionOff();
  const SETTLE = { glow: 2.4, ink: 2.2, rise: 1.4 };
  function settleMs() { const d = DUR[A.typing.speed - 1], st = A.typing.style; return st === 'type' || st === 'word' ? 60 : d * (SETTLE[st] || 1); }

  function activeReplies(now) {
    if (SEL.reply === PRIMARY.reply) return $$('[data-hatch-markdown-streaming="true"]');
    const out = [];
    for (const [el, g] of growth) { if (!el.isConnected || now - g.t > 30000) growth.delete(el); else if (g.n >= 3 && now - g.t < 1600) out.push(el); }
    return out;
  }
  function strip(root) {
    const all = [root, ...root.querySelectorAll('*')];
    for (const el of all) {
      for (const a of [...el.attributes]) if (a.name.startsWith('data-') || a.name === 'id' || a.name === 'role' || a.name === 'aria-live') el.removeAttribute(a.name);
    }
  }
  function textNodes(root) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const out = [];
    for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n);
    return out;
  }
  function startTrack(body, now) {
    const st = { body, twin: null, text: '', times: [], tail: now, endAt: 0, ended: false, fails: 0, typing: typingOn(), style: A.typing.style };
    // Text already there when we first see it counts as settled, unless the reply just began.
    const t0 = body.textContent || '';
    st.text = t0;
    st.times = new Array(t0.length).fill(t0.length < 200 ? now : now - 10000);
    tracked.set(body, st);
    return st;
  }
  function addTimes(st, text, now) {
    let p = 0;
    const old = st.text;
    const lim = Math.min(old.length, text.length);
    while (p < lim && old.charCodeAt(p) === text.charCodeAt(p)) p++;
    st.times.length = p;
    const add = text.length - p;
    if (add <= 0) { st.text = text; return; }
    if (st.style === 'word') {
      const base = TYPE_RATE[A.typing.speed - 1] / 5.5; // words per second
      const words = (text.slice(p).match(/\S+\s*|\s+/g) || []).length;
      const backlog = Math.max(0, (st.tail - now) / 1000);
      const rate = Math.max(base, (words + backlog * base) / 2.5);
      let t = Math.max(now, st.tail);
      for (let i = p; i < text.length; i++) { if (i === p || (/\s/.test(text[i - 1]) && !/\s/.test(text[i]))) t += 1000 / rate; st.times[i] = t; }
      st.tail = t;
    } else if (st.style === 'type') {
      const base = TYPE_RATE[A.typing.speed - 1];
      const backlog = Math.max(0, (st.tail - now) / 1000);
      const rate = Math.max(base, (add + backlog * base) / 2.5); // never fall more than ~2.5s behind
      let t = Math.max(now, st.tail);
      for (let i = p; i < text.length; i++) { t += (/\s/.test(text[i]) ? 0.4 : 1) * 1000 / rate; st.times[i] = t; }
      st.tail = t;
    } else {
      const stagger = Math.min(45, DUR[A.typing.speed - 1] / 6);
      let word = 0;
      for (let i = p; i < text.length; i++) {
        if (i > p && /\s/.test(text[i - 1]) && !/\s/.test(text[i])) word++;
        st.times[i] = now + Math.min(word, 12) * stagger;
      }
      st.tail = st.times[text.length - 1];
    }
    st.text = text;
  }
  function render(st, now, streaming) {
    const body = st.body;
    const settle = settleMs();
    const clone = body.cloneNode(true);
    strip(clone);
    const nodes = textNodes(clone);
    let off = 0, lastUnit = null;
    const isType = st.style === 'type';
    for (const tn of nodes) {
      const v = tn.nodeValue, len = v.length, start = off;
      off += len;
      if (!len) continue;
      // Find the first char that is still animating.
      let k = 0;
      while (k < len && now - (st.times[start + k] ?? 0) > settle) k++;
      if (k === len) continue;
      const frag = document.createDocumentFragment();
      if (k) frag.appendChild(document.createTextNode(v.slice(0, k)));
      const rest = v.slice(k);
      const units = isType ? [...rest] : rest.match(/\s+|\S+\s*/g) || [];
      let pos = start + k;
      for (const u of units) {
        if (/^\s+$/.test(u) && !isType) { frag.appendChild(document.createTextNode(u)); pos += u.length; continue; }
        const sp = document.createElement('span');
        sp.className = 'aw';
        sp.textContent = u;
        sp.style.animationDelay = Math.round((st.times[pos] ?? now) - now) + 'ms';
        sp.dataset.t = String(Math.round(st.times[pos] ?? now));
        frag.appendChild(sp);
        lastUnit = sp;
        pos += u.length;
      }
      tn.replaceWith(frag);
    }
    if (!st.twin) {
      st.twin = document.createElement(body.tagName);
      st.twin.setAttribute('data-aria-twin', '');
      st.twin.setAttribute('aria-hidden', 'true');
      body.after(st.twin);
      body.setAttribute('data-aria-hidden', '');
    }
    const tw = st.twin;
    tw.className = (typeof body.className === 'string' ? body.className : '') + ' aria-fx-' + st.style;
    // The copy is positioned on its own, so its first and last paragraph margins don't
    // fold into the parent the way Muse's do. Match that, or the copy sits lower.
    const bcs = getComputedStyle(body);
    tw.toggleAttribute('data-aria-mt0', !parseFloat(bcs.paddingTop) && !parseFloat(bcs.borderTopWidth));
    tw.toggleAttribute('data-aria-mb0', !parseFloat(bcs.paddingBottom) && !parseFloat(bcs.borderBottomWidth));
    tw.style.setProperty('--aria-dur', DUR[A.typing.speed - 1] + 'ms');
    tw.style.setProperty('--aria-step', Math.round(1000 / TYPE_RATE[A.typing.speed - 1] * 1.6) + 'ms');
    tw.replaceChildren(...clone.childNodes);
    if (A.typing.caret && !isMuseStyle(st) && (streaming || now < st.tail)) {
      if (!st.cursor) { st.cursor = document.createElement('i'); st.cursor.className = 'aria-cursor'; }
      tw.appendChild(st.cursor);
      if (!cursorRaf) cursorRaf = requestAnimationFrame(cursorLoop);
    } else if (st.cursor) { st.cursor.remove(); st.cursor = null; }
    tw.style.left = body.offsetLeft + 'px';
    tw.style.top = body.offsetTop + 'px';
    tw.style.width = body.offsetWidth + 'px';
    // If the copy doesn't line up with Muse's text, stop animating this reply.
    if (Math.abs(tw.offsetHeight - body.offsetHeight) > 6) { if (++st.fails >= 3) { gaveUp.add(body); finish(st); } } else st.fails = 0;
  }
  // The typing cursor: one element per reply that sits right after the last
  // letter you can see, glides as text appears, and blinks once it catches up.
  let cursorRaf = 0;
  function cursorLoop() {
    cursorRaf = 0;
    const now = performance.now();
    let any = false;
    for (const st of tracked.values()) {
      if (!st.cursor) continue;
      if (!st.twin || !st.cursor.isConnected || (st.ended && now > st.tail + 200)) { st.cursor.remove(); st.cursor = null; continue; }
      placeCursor(st, now);
      any = true;
    }
    if (any) cursorRaf = requestAnimationFrame(cursorLoop);
  }
  function placeCursor(st, now) {
    const tw = st.twin, cur = st.cursor;
    // Spans still animating carry the time they appear; settled text is plain text.
    let next = null, prev = null;
    // A word counts as shown once it's mostly faded in, so the cursor never runs ahead.
    const lag = st.style === 'type' || st.style === 'word' ? 0 : DUR[A.typing.speed - 1] * ({ glow: 0.5, ink: 0.4, rise: 0.6 }[st.style] || 0.45);
    for (const sp of tw.querySelectorAll('.aw')) { if (+sp.dataset.t + lag <= now) prev = sp; else { next = sp; break; } }
    const lift = (el) => parseFloat(getComputedStyle(el).top) || 0; // "Fade up" moves words with top
    let x, y, h;
    if (next) {
      const r = next.getClientRects()[0];
      if (r) { x = r.left - (st.style === 'type' ? 1 : 3); y = r.top - lift(next); h = r.height; } // in the space before the next word
    } else if (prev) {
      const rs = prev.getClientRects(), r = rs[rs.length - 1];
      if (r) { x = r.right - (/\s$/.test(prev.textContent) ? Math.min(r.width, 4) : 0); y = r.top - lift(prev); h = r.height; }
    } else {
      const tn = textNodes(tw).filter((n) => n.nodeValue.trim()).pop();
      if (tn) {
        const end = tn.nodeValue.replace(/\s+$/, '').length, rg = document.createRange();
        rg.setStart(tn, Math.max(0, end - 1)); rg.setEnd(tn, end);
        const rs = rg.getClientRects(), r = rs[rs.length - 1];
        if (r) { x = r.right; y = r.top; h = r.height; }
      }
    }
    if (x == null) { cur.style.opacity = '0'; return; }
    const box = tw.getBoundingClientRect();
    const cx = Math.round(x - box.left + 1), ch = Math.max(10, Math.round(h * 0.78)), cy = Math.round(y - box.top + (h - ch) / 2);
    const moved = cx !== st.cx || cy !== st.cy;
    if (moved) {
      // Glide along a line; jump straight to a new line rather than sliding across.
      cur.style.transition = st.cy == null || Math.abs(cy - st.cy) > 2 || reduceMotion ? 'opacity .2s' : `transform .11s ${EASE}, opacity .2s`;
      cur.style.transform = `translate(${cx}px, ${cy}px)`;
      cur.style.height = ch + 'px';
      st.cx = cx; st.cy = cy; st.movedAt = now;
    }
    cur.style.opacity = '1';
    cur.classList.toggle('idle', now - (st.movedAt || 0) > 450);
  }
  const isMuseStyle = (st) => st.style === 'muse';
  function finish(st) {
    if (st.cursor) { st.cursor.remove(); st.cursor = null; }
    if (st.twin) st.twin.remove();
    st.twin = null;
    st.body.removeAttribute('data-aria-hidden');
    tracked.delete(st.body);
  }
  let frameQueued = false, settleTimer = null;
  function frame() {
    frameQueued = false;
    if (!A) return;
    const now = performance.now();
    const active = activeReplies(now);
    for (const body of active) if (!tracked.has(body) && !gaveUp.has(body)) startTrack(body, now);
    for (const st of [...tracked.values()]) {
      try {
        if (!st.body.isConnected) { finish(st); continue; }
        const streaming = active.includes(st.body);
        const text = st.body.textContent || '';
        const changed = text !== st.text;
        if (changed) addTimes(st, text, now);
        if (!streaming && !st.ended) {
          st.ended = true;
          st.endAt = Math.max(now, st.tail) + settleMs() + 80;
          playSound(A.typing.sound, A.typing.volume);
        }
        if (st.typing) {
          if (changed || !st.twin || (st.ended && !st.finalRendered)) { render(st, now, !st.ended); if (st.ended) st.finalRendered = true; }
          else if (st.twin) { st.twin.style.left = st.body.offsetLeft + 'px'; st.twin.style.top = st.body.offsetTop + 'px'; st.twin.style.width = st.body.offsetWidth + 'px'; }
        }
        if (st.ended && now >= st.endAt) finish(st);
      } catch { gaveUp.add(st.body); finish(st); }
    }
    if (tracked.size) { clearTimeout(settleTimer); settleTimer = setTimeout(queueFrame, 120); }
  }
  function queueFrame() { if (!frameQueued) { frameQueued = true; requestAnimationFrame(frame); } }

  // Fallback when Muse's "still writing" flag is gone: find where reply text grows.
  const blockTags = new Set(['P', 'UL', 'OL', 'LI', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TABLE', 'HR', 'DIV', 'SPAN', 'STRONG', 'EM', 'CODE', 'A']);
  // Has a background, glass, border or shadow of its own (the bubble, a card...).
  function paints(el) {
    const cs = getComputedStyle(el), c = parseRgb(cs.backgroundColor);
    return (c && c[3] > 0.05) || cs.backgroundImage !== 'none' || (cs.backdropFilter && cs.backdropFilter !== 'none')
      || cs.boxShadow !== 'none' || parseFloat(cs.borderTopWidth) > 0 || parseFloat(cs.borderLeftWidth) > 0;
  }
  function replyRootFor(node) {
    let el = node.nodeType === 3 ? node.parentElement : node;
    const msg = el && el.closest(SEL.message);
    if (!msg) return null;
    for (let i = 0; el && el.parentElement && el.parentElement !== msg && i < 10; i++) {
      const p = el.parentElement;
      if ([...p.children].some((c) => !blockTags.has(c.tagName) || c.querySelector('button'))) break;
      if (p.matches(SEL.bubble) || paints(p)) break;
      el = p;
    }
    return el;
  }

  // ---------------------------------------------------------------- wiring
  let checkTimer = null, lastUrl = location.href, fallbackChecked = false, fallbackOn = false;
  function scheduleCheck(ms = 600) { clearTimeout(checkTimer); checkTimer = setTimeout(() => check('auto'), ms); }

  function onMutations(muts) {
    let shell = false, grew = false;
    const now = performance.now();
    for (const m of muts) {
      const t = m.target.nodeType === 3 ? m.target.parentElement : m.target;
      if (!t || t.closest?.('[data-aria-twin], #aria-background, #aria-note')) continue;
      if (m.type === 'characterData' || (m.type === 'childList' && m.addedNodes.length)) {
        if (!fallbackChecked) { fallbackChecked = true; fallbackOn = !exists(PRIMARY.reply) && exists(SEL.message); }
        if (fallbackOn) {
          const root = replyRootFor(m.target);
          if (root && !root.closest(SEL.user)) {
            const g = growth.get(root) || { n: 0, t: 0 };
            if (now - g.t > 60) g.n++; // separate bursts, not one paste
            g.t = now; growth.set(root, g);
            if (g.n >= 3 && !replyLearned) {
              replyLearned = derive(root, 500) || '';
              if (!replyLearned) { root.setAttribute('data-aria-reply', ''); replyLearned = '[data-aria-reply]'; }
              SEL.reply = replyLearned; status.reply = 'adapted';
            }
          }
        }
        grew = true;
      }
      if (m.type === 'childList' && !t.closest?.(SEL.message)) shell = true;
      if (m.type === 'attributes' && m.attributeName === 'data-hatch-markdown-streaming') grew = true;
    }
    if (grew) { queueFrame(); fallbackChecked = false; }
    if (shell) { tbSoon(); scanLayers(false); if (SEL.user.includes('data-aria-role')) tagRoles(); if (SEL.bubble === '[data-aria-bubble]') tagBubbles(); }
    if (location.href !== lastUrl) { lastUrl = location.href; scheduleCheck(800); scanLayers(true); }
  }

  let tbTimer = null, tbLast = 0;
  function tbSoon() {
    if (!titlebarOn()) return;
    clearTimeout(tbTimer);
    tbTimer = setTimeout(() => { tbLast = Date.now(); markTitlebarFix(); }, Math.max(0, 1500 - (Date.now() - tbLast)));
  }
  function apply() {
    if (!A || !document.body) return;
    ensureFonts().then(applyCss);
    applyCss();
    applyTitlebar();
    applyBackground();
    // Typing style changed mid-reply: let current twins finish normally.
  }

  async function start() {
    captureBase();
    const [appearance, settings] = await Promise.all([
      ipcRenderer.invoke('aria:appearance-get'),
      ipcRenderer.invoke('aria:get-settings').catch(() => null),
    ]);
    if (!appearance) return;
    A = appearance;
    reduceMotion = !!(settings && settings.reduceMotion);
    check('start');
    apply();
    new MutationObserver(onMutations).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-hatch-markdown-streaming'] });
    new MutationObserver(() => { captureBase(); check('build'); apply(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-hatch-build', 'class'] });
    // Muse hydrates in stages; look again once things settle, then now and then.
    setTimeout(() => check('settle'), 2500);
    setTimeout(() => check('settle'), 8000);
    setInterval(() => check('interval'), 60000);
    // Audio needs a user gesture before it can play.
    const unlock = () => { try { audio = audio || new AudioContext(); audio.resume(); } catch {} };
    addEventListener('pointerdown', unlock, { once: true, capture: true });
    addEventListener('keydown', unlock, { once: true, capture: true });
  }

  // ---------------------------------------------------------------- fix a spot
  // The user points at a part of Muse that looks wrong; Aria remembers what that
  // element is (tag, classes, data attributes; never its text) and leaves it alone.
  function matchesSpot(el) {
    const spots = A && A.spots;
    if (!spots || !spots.length || !el.classList) return false;
    for (const p of spots) {
      if (el.localName !== p.tag || !p.cls.every((c) => el.classList.contains(c)) || !p.data.every((a) => el.hasAttribute(a))) continue;
      if (p.edge) { const r = el.getBoundingClientRect(); if (p.edge === 'top' ? r.top > 2 : r.left > 2) continue; }
      return true;
    }
    return false;
  }
  const TOKEN = /^[A-Za-z0-9_:\-./\[\]%#()!,=&>+~*]{1,80}$/;
  // What Aria changed at this element, if anything, with a plain name for it.
  function touched(el) {
    if (!el || !el.matches) return '';
    if (el.hasAttribute('data-aria-edge')) { const r = el.getBoundingClientRect(); return r.left <= 2 && r.height > r.width ? 'Sidebar' : 'Top bar'; }
    if (el.matches(SEL.composer)) return 'Message box';
    if (el.matches(SEL.dock)) return 'Sidebar';
    if (el.matches(`${SEL.message}:not(${SEL.user}) ${SEL.bubble}`)) return 'Reply bubble';
    if (el.hasAttribute('data-aria-clear')) return 'Page layer';
    return '';
  }
  function spotOf(el, label) {
    const r = el.getBoundingClientRect();
    const edge = el.hasAttribute('data-aria-edge') ? (r.left <= 2 && r.height > r.width ? 'left' : 'top') : '';
    return {
      tag: el.localName, edge, label,
      cls: [...el.classList].filter((c) => TOKEN.test(c)).slice(0, 8),
      data: [...el.attributes].map((a) => a.name).filter((n) => /^data-[a-z0-9-]{1,40}$/.test(n) && !n.startsWith('data-aria')).slice(0, 6),
    };
  }
  let picking = null;
  function unlisten() { if (picking) for (const [t, fn] of picking.listeners) removeEventListener(t, fn, true); }
  function stopPick() {
    if (!picking) return;
    unlisten();
    picking.host.parentNode && picking.host.parentNode.removeChild(picking.host);
    picking = null;
  }
  function startPick() {
    stopPick();
    const host = document.createElement('div');
    host.id = 'aria-pick';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      :host{all:initial}
      .box{position:fixed;border:2px solid #b8f5d0;border-radius:8px;background:rgba(184,245,208,.1);box-shadow:0 0 0 9999px rgba(0,0,0,.25);transition:all .12s ${EASE};opacity:0}
      .tag{position:absolute;left:-2px;top:-28px;background:#b8f5d0;color:#0b1510;font:600 12px/1 "Segoe UI",system-ui,sans-serif;padding:6px 9px;border-radius:6px;white-space:nowrap}
      .hint{position:fixed;left:50%;top:${titlebarOn() ? 44 : 14}px;transform:translateX(-50%);background:rgba(11,14,17,.94);color:#e8ecef;border:1px solid rgba(255,255,255,.12);
        font:500 13px/1.4 "Segoe UI",system-ui,sans-serif;padding:10px 16px;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.4);white-space:nowrap}
      .hint b{color:#b8f5d0;font-weight:600}
    </style><div class="box" id="box"><span class="tag" id="tag"></span></div><div class="hint" id="hint">Click the part that looks wrong. Aria will leave it in Muse’s own style · <b>Esc</b> to cancel</div>`;
    document.documentElement.appendChild(host);
    const box = root.getElementById('box'), tag = root.getElementById('tag'), hint = root.getElementById('hint');
    const find = (x, y) => {
      for (const el of document.elementsFromPoint(x, y)) {
        if (el.id === 'aria-pick' || el.id === 'aria-background' || el.id === 'aria-titlebar') continue;
        const label = touched(el);
        if (label) return { el, label };
      }
      return null;
    };
    const move = (e) => {
      const hit = find(e.clientX, e.clientY);
      if (!hit) { box.style.opacity = '0'; return; }
      const r = hit.el.getBoundingClientRect();
      Object.assign(box.style, { opacity: '1', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      tag.textContent = hit.label;
      tag.style.top = r.top < 34 ? 'calc(100% + 6px)' : '-28px';
    };
    const block = (e) => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const click = (e) => {
      block(e);
      const hit = find(e.clientX, e.clientY);
      if (!hit) { hint.innerHTML = 'Aria hasn’t restyled that part. Point at the part that looks wrong · <b>Esc</b> to cancel'; return; }
      ipcRenderer.send('aria:appearance-spot-add', spotOf(hit.el, hit.label));
      hit.el.setAttribute('data-aria-keep', '');
      hit.el.removeAttribute('data-aria-clear'); hit.el.removeAttribute('data-aria-edge');
      hint.innerHTML = `<b>Fixed.</b> Aria now leaves this ${hit.label.toLowerCase()} alone. Undo it in Settings → Appearance → More`;
      box.style.opacity = '0';
      unlisten();
      picking.listeners = [];
      setTimeout(stopPick, 2600);
    };
    const key = (e) => { if (e.key === 'Escape') { block(e); stopPick(); } };
    picking = { host, listeners: [['pointermove', move], ['click', click], ['pointerdown', block], ['pointerup', block], ['mousedown', block], ['mouseup', block], ['keydown', key]] };
    for (const [t, fn] of picking.listeners) addEventListener(t, fn, true);
  }
  ipcRenderer.on('aria:appearance-pick', () => { if (window.top === window) startPick(); });

  ipcRenderer.on('aria:appearance-changed', (_e, s) => {
    const fontChange = A && (A.chat.font !== s.chat.font || A.chat.codeFont !== s.chat.codeFont);
    A = s;
    if (fontChange) ensureFonts().then(applyCss);
    captureBase();
    apply();
  });
  ipcRenderer.on('aria:settings-changed', (_e, s) => {
    const rm = !!(s && s.reduceMotion);
    if (rm !== reduceMotion) { reduceMotion = rm; apply(); }
  });
  ipcRenderer.on('aria:appearance-recheck', () => { lastHealth = ''; check('manual'); scanLayers(true); });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
