// Aria Settings window logic. Talks to the main process only through the
// window.aria bridge from preload-settings.js.
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const api = window.aria;

const ACCENTS = [
  ['#b8f5d0', 'Mint'], ['#8ecbff', 'Sky'], ['#c4a8ff', 'Lavender'],
  ['#f7a8c4', 'Rose'], ['#ffd479', 'Amber'], ['#ff9f7a', 'Coral'],
];
const KEYS = [
  [['Ctrl', 'Shift', 'A'], 'Summon or hide Aria'],
  [['Alt', 'Space'], 'Quick chat card over any app'],
  [['Ctrl', 'Shift', 'S'], 'Screenshot to clipboard and open Aria'],
  [['Ctrl', 'Shift', 'Q'], 'Paste clipboard into the composer'],
  [['Ctrl', 'Shift', 'M'], 'Mini always-on-top panel'],
  [['Ctrl', 'Shift', 'P'], 'Toggle always on top'],
  [['Ctrl', 'Shift', 'T'], 'Inspector drawer'],
  [['Ctrl', 'Shift', 'K'], 'Command palette'],
  [['Ctrl', ','], 'This settings window (in Aria)'],
  [['Ctrl', '+ / − / 0'], 'Zoom in, out, reset'],
  [['Ctrl', 'F'], 'Find in page'],
  [['Ctrl', '/'], 'Shortcut list (in Aria)'],
];
const ZOOM_STEPS = [-3, -2, -1.5, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3];
const zoomPct = (lvl) => Math.round(Math.pow(1.2, lvl) * 100) + '%';

let current = {};
let toastTimer = null;

function toast(text) {
  $('#toast-text').textContent = text;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 1400);
}

function apply(s) {
  current = s;
  document.documentElement.style.setProperty('--accent', s.accent || '#b8f5d0');
  $('#app').classList.toggle('rm', !!s.reduceMotion);
  $('#ver').textContent = 'v' + s.version;
  $('#about-ver').textContent = 'Version ' + s.version;
  $$('input[data-key]').forEach((cb) => { cb.checked = !!s[cb.dataset.key]; });
  $$('select[data-sel]').forEach((el) => { if (s[el.dataset.sel] != null) el.value = String(s[el.dataset.sel]); });
  const out = $('#zoom');
  const pct = zoomPct(s.zoomLevel || 0);
  if (out.textContent !== pct) {
    out.textContent = pct;
    out.classList.remove('tick'); void out.offsetWidth; out.classList.add('tick');
  }
  $$('.swatch').forEach((b) => b.classList.toggle('on', b.dataset.c === s.accent));
  const named = ACCENTS.find(([c]) => c === s.accent);
  $('#accent-name').textContent = named ? named[1] : s.accent;
}

async function set(key, value, label) {
  apply(await api.setSetting(key, value));
  toast(label || 'Saved');
}

// Sidebar: the pill slides to the active item, the section rises in.
function movePill() {
  const on = $('.nav.on');
  if (!on) return;
  $('#pill').style.transform = `translateY(${on.offsetTop}px)`;
}
function show(sec) {
  const btn = $$('.nav').find((b) => b.dataset.sec === sec);
  if (!btn) return;
  $$('.nav').forEach((b) => b.classList.toggle('on', b === btn));
  $$('section').forEach((s) => s.classList.toggle('on', s.dataset.sec === sec));
  $('#content').scrollTop = 0;
  movePill();
}

function build() {
  $$('.nav').forEach((b) => b.addEventListener('click', () => show(b.dataset.sec)));
  // Keyboard: Up/Down moves between sections when the sidebar has focus.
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

  $('#swatches').innerHTML = ACCENTS.map(([c, n]) =>
    `<button class="swatch" data-c="${c}" title="${n}" style="background:${c};color:${c}">
       <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" style="color:#0d1512"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
     </button>`).join('');
  $$('.swatch').forEach((b) => b.addEventListener('click', () => set('accent', b.dataset.c, 'Accent updated')));

  const stepZoom = (dir) => {
    const lvl = current.zoomLevel || 0;
    const i = ZOOM_STEPS.findIndex((z) => z >= lvl);
    const next = ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, (i < 0 ? ZOOM_STEPS.length - 1 : i) + dir))];
    if (next !== lvl) set('zoomLevel', next, 'Zoom ' + zoomPct(next));
  };
  $('#zoom-in').addEventListener('click', () => stepZoom(1));
  $('#zoom-out').addEventListener('click', () => stepZoom(-1));

  $('#keys').innerHTML = KEYS.map(([k, d]) =>
    `<div class="item"><div class="txt"><b style="font-weight:500">${d}</b></div><span>${k.map((x) => `<kbd>${x}</kbd>`).join('')}</span></div>`).join('');

  $$('[data-act]').forEach((b) => b.addEventListener('click', () => api.action(b.dataset.act)));

  $('#check').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const msg = $('#upd-msg');
    btn.classList.add('busy'); btn.textContent = 'Checking';
    msg.style.opacity = '0';
    let r = null;
    try { r = await api.checkUpdates(); } catch {}
    btn.classList.remove('busy'); btn.textContent = 'Check for updates';
    if (!r) r = { error: true };
    if (r.newer) {
      const v = String(r.latest).replace(/[^0-9a-z.-]/gi, '');
      msg.innerHTML = `<span class="new">v${v} is available.</span> <a href="#" id="dl" style="color:var(--accent)">Download</a>`;
      $('#dl').addEventListener('click', (ev) => { ev.preventDefault(); api.openRelease(r.url); });
    } else {
      msg.innerHTML = r.error ? '<span class="bad">Couldn\'t reach GitHub. Are you offline?</span>'
        : `<span class="ok">You're on the latest version.</span>`;
    }
    msg.style.opacity = '1';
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
  window.addEventListener('resize', movePill);
}

build();
api.getSettings().then((s) => {
  apply(s);
  show(location.hash.slice(1) || 'general');
});
