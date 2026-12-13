// Aria Desktop inspector — injected overlay the web UI doesn't have.
// Activity log (network, telemetry-filtered), status timeline, turn/token
// stats, prompt snippets, scratchpad, command palette, focus mode.
// Everything is observed client-side; Aria's internal reasoning never
// reaches the browser and is not shown.
const { ipcRenderer } = require('electron');
if (window.__ariaInjected) { /* already running in this page */ }
window.__ariaInjected = true;
window.addEventListener('online', () => ipcRenderer.send('aria:net-status', true));
window.addEventListener('offline', () => ipcRenderer.send('aria:net-status', false));

const TELEMETRY = /\/(falco|metaconfig|logging|analytics|telemetry|beacon)/i;
const state = {
  open: false, paused: false, hideTelemetry: true, filter: '',
  net: [], timeline: [], turns: 0, turnStart: 0, lastMutation: 0,
  estTokensOut: 0, sessionStart: Date.now(), seenStatus: new Map(),
  streaming: false, streamChars: 0, accent: localStorage.getItem('aria-accent') || '#b8f5d0',
};
const fmtTime = (t) => new Date(t).toLocaleTimeString('en-GB');
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let host, root, bodyEl, statsEl, paletteEl;

const ACTIONS = [
  ['Screenshot to chat', () => ipcRenderer.send('aria:screenshot')],
  ['Mini mode', () => ipcRenderer.send('aria:mini')],
  ['Export chat to Markdown', exportChat],
  ['Export inspector log (JSON)', exportLog],
  ['Focus mode (hide sidebar)', toggleFocus],
  ['Reload app', () => location.reload()],
  ['Clear activity log', () => { state.net = []; state.timeline = []; render(currentTab()); }],
  ['Open scratchpad', () => switchTab('notes')],
  ['Open prompt snippets', () => switchTab('prompts')],
  ['Cycle inspector accent', cycleAccent],
];

function build() {
  host = document.createElement('div');
  host.id = 'aria-inspector-host';
  host.style.cssText = 'position:fixed;top:0;right:0;height:100vh;width:372px;z-index:2147483646;display:none;';
  root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    *{box-sizing:border-box;font-family:Consolas,'Cascadia Code',monospace}
    .panel{height:100%;background:#14161a;color:#d7dce2;border-left:1px solid #2b2f36;display:flex;flex-direction:column;font-size:12px}
    .head{padding:12px 14px;border-bottom:1px solid #2b2f36;display:flex;align-items:center;gap:8px}
    .dot{width:10px;height:10px;border-radius:3px;background:radial-gradient(circle at 35% 35%,#b8f5d0 0 40%,#f7a8c4 41%)}
    .head b{font-size:13px;color:#fff}.head span{color:#7d8590}
    .stats{padding:10px 14px;border-bottom:1px solid #2b2f36;display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px 12px}
    .stats div b{color:var(--accent);font-size:15px;display:block}
    .stats div span{color:#7d8590}
    .spark{padding:6px 14px 0}.spark canvas{width:100%;height:34px;display:block}
    .tabs{display:flex;gap:4px;padding:8px 10px 0;flex-wrap:wrap}
    .tab{background:#1d2026;color:#9aa3ad;border:1px solid #2b2f36;border-bottom:none;border-radius:7px 7px 0 0;padding:5px 9px;cursor:pointer}
    .tab.on{background:#22262e;color:#fff}
    .tools{display:flex;gap:6px;padding:8px 10px;background:#191c21;border-bottom:1px solid #22262e;align-items:center}
    .tools input{flex:1;background:#101216;color:#d7dce2;border:1px solid #2b2f36;border-radius:6px;padding:5px 8px;font-size:12px;outline:none}
    .tools label{color:#9aa3ad;display:flex;gap:4px;align-items:center;cursor:pointer;white-space:nowrap}
    .body{flex:1;overflow-y:auto;padding:10px 14px;background:#191c21}
    .row{padding:5px 0;border-bottom:1px solid #22262e;line-height:1.45;word-break:break-all}
    .t{color:#5f6873}.ok{color:#7ee2a8}.bad{color:#ff8f8f}.warn{color:#ffd479}.dim{color:#7d8590}
    .count{background:#2b3038;color:var(--accent);border-radius:8px;padding:0 6px;margin-left:4px}
    .foot{padding:10px 14px;border-top:1px solid #2b2f36;display:flex;gap:6px;flex-wrap:wrap}
    button{background:#22262e;color:#d7dce2;border:1px solid #333943;border-radius:7px;padding:6px 10px;cursor:pointer;font-size:12px}
    button:hover{background:#2b3038;color:#fff}
    textarea{width:100%;height:100%;background:#191c21;color:#d7dce2;border:none;outline:none;resize:none;padding:4px;font-size:12px;line-height:1.5}
    .snippet{border:1px solid #2b2f36;border-radius:8px;padding:8px 10px;margin-bottom:8px;cursor:pointer}
    .snippet:hover{border-color:var(--accent)}
    .snippet b{color:#fff;display:block;margin-bottom:2px}
    .snippet span{color:#9aa3ad}
    .snippet .del{float:right;color:#ff8f8f}
    kbd{background:#22262e;border:1px solid #333943;border-radius:5px;padding:1px 6px}
  </style>
  <div class="panel" style="--accent:${state.accent}">
    <div class="head"><span class="dot"></span><b>Aria Inspector</b><span id="ver">checking version…</span><span style="flex:1"></span><button id="upd">Check updates</button></div>
    <div id="updbar" style="display:none;padding:8px 14px;border-bottom:1px solid #2b2f36"></div>
    <div class="stats" id="stats"></div>
    <div class="spark"><canvas id="spark" width="340" height="34"></canvas></div>
    <div class="tabs">
      <button class="tab on" data-tab="activity">Activity</button>
      <button class="tab" data-tab="timeline">Timeline</button>
      <button class="tab" data-tab="prompts">Prompts</button>
      <button class="tab" data-tab="notes">Scratchpad</button>
      <button class="tab" data-tab="keys">Keys</button>
      <button class="tab" data-tab="settings">Wrapper Settings</button>
    </div>
    <div class="tools" id="tools">
      <input id="filter" placeholder="Filter…">
      <label><input type="checkbox" id="telemetry" checked> hide telemetry</label>
      <button id="pause">Pause</button>
    </div>
    <div class="body" id="body"></div>
    <div class="foot">
      <button id="export">Export chat .md</button>
      <button id="shot">Screenshot</button>
      <button id="mini">Mini mode</button>
      <button id="focus">Focus mode</button>
      <button id="clear">Clear log</button>
    </div>
  </div>`;
  document.documentElement.appendChild(host);
  bodyEl = root.getElementById('body');
  statsEl = root.getElementById('stats');
  root.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
  root.getElementById('export').addEventListener('click', exportChat);
  root.getElementById('upd').addEventListener('click', () => checkUpdates(true));
  checkUpdates(false);
  root.getElementById('shot').addEventListener('click', () => ipcRenderer.send('aria:screenshot'));
  root.getElementById('mini').addEventListener('click', () => ipcRenderer.send('aria:mini'));
  root.getElementById('focus').addEventListener('click', toggleFocus);
  root.getElementById('clear').addEventListener('click', () => { state.net = []; state.timeline = []; render(currentTab()); });
  root.getElementById('filter').addEventListener('input', (e) => { state.filter = e.target.value.toLowerCase(); render(currentTab()); });
  root.getElementById('telemetry').addEventListener('change', (e) => { state.hideTelemetry = e.target.checked; render(currentTab()); });
  root.getElementById('pause').addEventListener('click', (e) => { state.paused = !state.paused; e.target.textContent = state.paused ? 'Resume' : 'Pause'; });
  renderStats(); render('activity');
  setInterval(() => { renderStats(); drawSpark(); }, 4000);
}

async function checkUpdates(manual) {
  const ver = root?.getElementById('ver');
  const bar = root?.getElementById('updbar');
  const btn = root?.getElementById('upd');
  if (!ver) return;
  if (manual && btn) btn.textContent = 'Checking…';
  const r = await ipcRenderer.invoke('aria:check-updates');
  if (btn) btn.textContent = 'Check updates';
  ver.textContent = 'v' + r.current;
  if (!bar) return;
  if (r.newer) {
    bar.style.display = 'block';
    bar.innerHTML = `<span style="color:var(--accent)">Update available: v${esc(r.latest)}</span> <button id="upd-dl">Download</button>`;
    bar.querySelector('#upd-dl').addEventListener('click', () => ipcRenderer.send('aria:open-url', r.url));
  } else if (manual) {
    bar.style.display = 'block';
    bar.innerHTML = r.error
      ? '<span class="bad">Update check failed (offline?).</span>'
      : `<span class="ok">You're on the latest version (v${esc(r.current)}).</span>`;
    setTimeout(() => { bar.style.display = 'none'; }, 6000);
  }
}

function switchTab(name) {
  if (!host) build();
  if (!state.open) { state.open = true; host.style.display = 'block'; }
  root.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === name));
  render(name);
}
const currentTab = () => root?.querySelector('.tab.on')?.dataset.tab || 'activity';

function cycleAccent() {
  const colors = ['#b8f5d0', '#f7a8c4', '#8ecbff', '#ffd479', '#c4a8ff'];
  state.accent = colors[(colors.indexOf(state.accent) + 1) % colors.length];
  localStorage.setItem('aria-accent', state.accent);
  root.querySelector('.panel').style.setProperty('--accent', state.accent);
  renderStats();
}

function renderStats() {
  if (!statsEl) return;
  const mins = Math.max(1, Math.round((Date.now() - state.sessionStart) / 60000));
  const tps = state.streaming && state.turnStart
    ? Math.round((state.streamChars / 4) / Math.max(1, (Date.now() - state.turnStart) / 1000)) : 0;
  statsEl.innerHTML = `
    <div><b>${state.turns}</b><span>turns sent</span></div>
    <div><b>~${state.estTokensOut.toLocaleString()}</b><span>est. tokens</span></div>
    <div><b>${state.streaming ? tps + '/s' : '—'}</b><span>stream speed</span></div>
    <div><b>${state.net.length}</b><span>network calls</span></div>
    <div><b>${state.net.filter(e => TELEMETRY.test(e.path)).length}</b><span>telemetry</span></div>
    <div><b>${mins}m</b><span>session</span></div>`;
}

function drawSpark() {
  const c = root?.getElementById('spark');
  if (!c) return;
  const ctx = c.getContext('2d');
  const pts = state.net.filter(e => e.ms != null && !TELEMETRY.test(e.path)).slice(-60);
  ctx.clearRect(0, 0, c.width, c.height);
  if (pts.length < 2) return;
  const max = Math.max(...pts.map(p => p.ms), 100);
  ctx.beginPath();
  pts.forEach((p, i) => {
    const x = (i / (pts.length - 1)) * c.width;
    const y = c.height - 3 - (p.ms / max) * (c.height - 8);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.strokeStyle = state.accent; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#7d8590'; ctx.font = '9px Consolas';
  ctx.fillText(`latency ms (max ${max})`, 2, 10);
}

function render(tab) {
  if (!bodyEl) return;
  root.getElementById('tools').style.display = (tab === 'activity' || tab === 'timeline') ? 'flex' : 'none';
  if (tab === 'notes') {
    bodyEl.innerHTML = '<textarea id="pad" placeholder="Scratchpad — saved locally in the app…"></textarea>';
    const pad = root.getElementById('pad');
    pad.value = localStorage.getItem('aria-scratchpad') || '';
    pad.addEventListener('input', () => localStorage.setItem('aria-scratchpad', pad.value));
    return;
  }
  if (tab === 'keys') {
    const keys = [
      ['Ctrl+Shift+A', 'Summon / hide Aria'], ['Ctrl+Shift+S', 'Screenshot to clipboard + open'],
      ['Ctrl+Shift+M', 'Mini always-on-top panel'], ['Ctrl+Shift+T', 'Inspector drawer'],
      ['Ctrl+Shift+K', 'Command palette'], ['Ctrl+Shift+Q', 'Clipboard into composer'],
      ['Ctrl+Shift+P', 'Always-on-top toggle'], ['Ctrl +/-/0', 'Zoom'], ['Ctrl+F', 'Find in page'],
    ];
    bodyEl.innerHTML = keys.map(([k, d]) => `<div class="row"><kbd>${k}</kbd> <span class="dim">${d}</span></div>`).join('');
    return;
  }
  if (tab === 'prompts') return renderPrompts();
  if (tab === 'settings') return renderSettings();
  if (tab === 'timeline') {
    const rows = state.timeline.filter(e => !state.filter || e.text.toLowerCase().includes(state.filter));
    bodyEl.innerHTML = rows.length
      ? rows.slice(-150).map(e => `<div class="row"><span class="t">${fmtTime(e.t)}</span> ${esc(e.text)}</div>`).join('')
      : '<div class="row dim">Status events will appear here as Aria works.</div>';
  } else {
    let rows = state.net.filter(e =>
      (!state.hideTelemetry || !TELEMETRY.test(e.path)) &&
      (!state.filter || (e.method + e.host + e.path).toLowerCase().includes(state.filter)));
    // Collapse consecutive repeats.
    const collapsed = [];
    for (const e of rows) {
      const last = collapsed[collapsed.length - 1];
      if (last && last.method === e.method && last.path === e.path && last.status === e.status) { last.count++; last.t = e.t; last.ms = e.ms; }
      else collapsed.push({ ...e, count: 1 });
    }
    bodyEl.innerHTML = collapsed.length
      ? collapsed.slice(-180).map(e => {
          const cls = e.status >= 400 || e.status === 0 ? 'bad' : e.status >= 300 ? 'warn' : 'ok';
          return `<div class="row"><span class="t">${fmtTime(e.t)}</span> <span class="${cls}">${e.status || 'ERR'}</span> ${esc(e.method)} <span class="dim">${esc(e.host)}</span>${esc(e.path)} <span class="dim">${e.ms != null ? e.ms + 'ms' : ''}</span>${e.count > 1 ? `<span class="count">×${e.count}</span>` : ''}</div>`;
        }).join('')
      : '<div class="row dim">Network activity will appear here (telemetry hidden).</div>';
  }
  bodyEl.scrollTop = bodyEl.scrollHeight;
}

async function renderSettings() {
  const s = await ipcRenderer.invoke('aria:get-settings');
  const row = (key, label, desc) => `
    <div class="row" style="display:flex;align-items:center;gap:10px">
      <input type="checkbox" data-set="${key}" ${s[key] ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--accent)">
      <div><b style="color:#fff">${label}</b><br><span class="dim">${desc}</span></div>
    </div>`;
  bodyEl.innerHTML = `
    <div class="row" style="border-bottom:1px solid #333943;padding-bottom:10px">
      <b style="color:var(--accent);font-size:13px">Wrapper settings</b>
      <div class="dim">These control only this desktop app (Aria Desktop v${esc(s.version)}). They are stored locally on this PC and never touch your Muse account.</div>
    </div>
    ${row('startWithWindows', 'Start with Windows', 'Launch Aria when you sign in')}
    ${row('floatingButton', 'Floating button', 'Always-on-top dino; click to open, drop files to share')}
    ${row('keepAwake', 'Keep screen awake', 'Prevent display sleep during long tasks')}
    ${row('alwaysOnTop', 'Always on top', 'Keep the Aria window above other apps')}
    ${row('closeToTray', 'Close to tray', 'Closing the window hides Aria instead of quitting')}
    ${row('notifyTurnDone', 'Turn-done notifications', 'Notify when a reply finishes while hidden')}
    ${row('autoUpdateCheck', 'Auto update check', 'Check GitHub Releases on launch')}
    <div class="row" style="display:flex;align-items:center;gap:10px">
      <input type="checkbox" id="set-telemetry" ${state.hideTelemetry ? 'checked' : ''} style="width:16px;height:16px;accent-color:var(--accent)">
      <div><b style="color:#fff">Hide telemetry in Activity</b><br><span class="dim">Filter falco/logging calls from the log</span></div>
    </div>
    <div class="row"><button id="set-accent">Cycle inspector accent</button>
      <span class="dim"> current: <span style="color:var(--accent)">■</span> ${esc(state.accent)}</span></div>
    <div class="row" style="border-top:1px solid #333943;padding-top:12px;margin-top:6px">
      <b style="color:#fff;font-size:13px">Muse settings (built-in)</b>
      <div class="dim">Account, connectors, usage, appearance and everything about Aria herself live in Muse's own settings — bottom of the left sidebar in the main window. Wrapper settings above never override them.</div>
      <button id="set-open-muse" style="margin-top:8px">Hide inspector to reach Muse settings</button>
      <button id="set-welcome" style="margin-top:8px;margin-left:6px">Replay welcome screen</button>
    </div>`;
  bodyEl.querySelectorAll('[data-set]').forEach(cb => cb.addEventListener('change', async () => {
    await ipcRenderer.invoke('aria:set-setting', cb.dataset.set, cb.checked);
  }));
  root.getElementById('set-telemetry').addEventListener('change', (e) => {
    state.hideTelemetry = e.target.checked;
    const t = root.getElementById('telemetry'); if (t) t.checked = e.target.checked;
  });
  root.getElementById('set-accent').addEventListener('click', () => { cycleAccent(); renderSettings(); });
  root.getElementById('set-welcome').addEventListener('click', () => window.__ariaWelcome());
  root.getElementById('set-open-muse').addEventListener('click', () => {
    state.open = false; host.style.display = 'none';
  });
}

function getSnippets() {
  try { return JSON.parse(localStorage.getItem('aria-snippets') || '[]'); } catch { return []; }
}
function renderPrompts() {
  const snips = getSnippets();
  bodyEl.innerHTML = `
    ${snips.map((s, i) => `<div class="snippet" data-i="${i}"><span class="del" data-del="${i}">✕</span><b>${esc(s.title)}</b><span>${esc(s.text.slice(0, 140))}</span></div>`).join('') || '<div class="row dim">No snippets yet. Save your go-to prompts and insert them in one click.</div>'}
    <div style="margin-top:10px;display:grid;gap:6px">
      <input id="snip-title" placeholder="Title" style="background:#101216;color:#d7dce2;border:1px solid #2b2f36;border-radius:6px;padding:6px 8px">
      <textarea id="snip-text" placeholder="Prompt text…" style="height:70px;background:#101216;border:1px solid #2b2f36;border-radius:6px;padding:6px 8px"></textarea>
      <button id="snip-add">Save snippet</button>
    </div>`;
  bodyEl.querySelectorAll('.snippet').forEach(el => el.addEventListener('click', (e) => {
    if (e.target.dataset.del != null) {
      const s = getSnippets(); s.splice(+e.target.dataset.del, 1);
      localStorage.setItem('aria-snippets', JSON.stringify(s)); return renderPrompts();
    }
    insertText(getSnippets()[+el.dataset.i].text);
  }));
  root.getElementById('snip-add').addEventListener('click', () => {
    const title = root.getElementById('snip-title').value.trim();
    const text = root.getElementById('snip-text').value.trim();
    if (!title || !text) return;
    const s = getSnippets(); s.push({ title, text });
    localStorage.setItem('aria-snippets', JSON.stringify(s)); renderPrompts();
  });
}

function insertText(text) {
  const el = document.querySelector('textarea, [contenteditable="true"]');
  if (!el) return;
  el.focus();
  if (el.tagName === 'TEXTAREA') {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, (el.value ? el.value + '\n' : '') + text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } else document.execCommand('insertText', false, text);
}

function logStatus(text) {
  const now = Date.now();
  if (now - (state.seenStatus.get(text) || 0) < 4000) return;
  state.seenStatus.set(text, now);
  state.timeline.push({ t: now, text });
  if (state.open && currentTab() === 'timeline' && !state.paused) render('timeline');
}

function exportChat() {
  const main = document.querySelector('main') || document.body;
  const md = `# Aria chat export\n\nExported ${new Date().toLocaleString()} from Aria Desktop\n\n---\n\n${(main.innerText || '').trim()}\n`;
  ipcRenderer.send('aria:export', md);
}
function exportLog() {
  ipcRenderer.send('aria:export-log', JSON.stringify({ exported: new Date().toISOString(), net: state.net, timeline: state.timeline }, null, 2));
}

let focusStyle = null;
function toggleFocus() {
  if (focusStyle) { focusStyle.remove(); focusStyle = null; return; }
  focusStyle = document.createElement('style');
  focusStyle.textContent = 'nav, aside, [class*="sidebar" i], [class*="side-bar" i] { display: none !important; }';
  document.head.appendChild(focusStyle);
}

// --- command palette -------------------------------------------------------
function togglePalette() {
  if (paletteEl) { paletteEl.remove(); paletteEl = null; return; }
  paletteEl = document.createElement('div');
  paletteEl.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);display:flex;justify-content:center;padding-top:12vh;';
  const box = document.createElement('div');
  box.style.cssText = 'width:480px;max-width:92vw;height:fit-content;background:#171a1f;border:1px solid #333943;border-radius:12px;overflow:hidden;font-family:Consolas,monospace;box-shadow:0 24px 60px rgba(0,0,0,.6)';
  box.innerHTML = `<input placeholder="Type a command…" style="width:100%;background:#101216;color:#fff;border:none;outline:none;padding:14px 16px;font-size:14px;font-family:inherit"><div></div>`;
  paletteEl.appendChild(box);
  document.documentElement.appendChild(paletteEl);
  const input = box.querySelector('input');
  const list = box.querySelector('div');
  const draw = () => {
    const q = input.value.toLowerCase();
    list.innerHTML = ACTIONS.filter(([n]) => n.toLowerCase().includes(q))
      .map(([n], i) => `<div data-i="${ACTIONS.findIndex(a => a[0] === n)}" style="padding:10px 16px;color:#d7dce2;cursor:pointer;font-size:13px">${esc(n)}</div>`).join('');
    list.querySelectorAll('div').forEach(d => {
      d.addEventListener('mouseenter', () => d.style.background = '#22262e');
      d.addEventListener('mouseleave', () => d.style.background = '');
      d.addEventListener('click', () => { const fn = ACTIONS[+d.dataset.i][1]; togglePalette(); fn(); });
    });
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') togglePalette();
    if (e.key === 'Enter') { const first = list.querySelector('div'); if (first) first.click(); }
  });
  paletteEl.addEventListener('click', (e) => { if (e.target === paletteEl) togglePalette(); });
  draw(); input.focus();
}

// --- observation -----------------------------------------------------------
const STATUS_RE = /(thinking|searching|browsing|running|working|reading|writing|checking|generating|loading|using|calling|fetching|building|researching)/i;
let baseLen = 0, observed = false;

function observe() {
  if (observed || !document.body) return;
  observed = true;
  const mo = new MutationObserver((muts) => {
    state.lastMutation = Date.now();
    if (state.streaming) {
      state.streamChars = Math.max(0, (document.querySelector('main')?.innerText || '').length - baseLen);
    }
    for (const m of muts) for (const node of m.addedNodes) {
      if (node.nodeType !== 1 || node.id === 'aria-inspector-host') continue;
      const txt = (node.innerText || '').trim();
      if (txt && txt.length < 90 && STATUS_RE.test(txt) && !txt.includes('\n')) logStatus(txt);
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });

  document.addEventListener('keydown', (e) => {
    const el = document.activeElement;
    const composer = el && (el.tagName === 'TEXTAREA' || el.isContentEditable);
    if (composer && e.key === 'Enter' && !e.shiftKey) {
      state.turns++; state.turnStart = Date.now(); state.streaming = true; state.streamChars = 0;
      baseLen = (document.querySelector('main')?.innerText || '').length;
      logStatus('Turn sent'); renderStats();
      const check = setInterval(() => {
        if (Date.now() - state.lastMutation > 2500 && Date.now() - state.turnStart > 3000) {
          clearInterval(check); state.streaming = false;
          const chars = Math.max(0, (document.querySelector('main')?.innerText || '').length - baseLen);
          state.estTokensOut += Math.round(chars / 4);
          const secs = ((Date.now() - state.turnStart) / 1000).toFixed(1);
          logStatus(`Turn finished in ${secs}s (~${Math.round(chars / 4)} tokens)`);
          ipcRenderer.send('aria:turn-done', secs);
          renderStats();
        }
      }, 700);
    }
  }, true);
}

ipcRenderer.on('aria:net', (_e, ev) => {
  state.net.push(ev);
  if (state.net.length > 1500) state.net.splice(0, state.net.length - 1500);
  if (state.open && currentTab() === 'activity' && !state.paused) render('activity');
});
ipcRenderer.on('aria:toggle-inspector', () => {
  if (!host) build();
  state.open = !state.open;
  host.style.display = state.open ? 'block' : 'none';
  if (state.open) { renderStats(); render(currentTab()); drawSpark(); }
});
ipcRenderer.on('aria:palette', togglePalette);
ipcRenderer.on('aria:insert-text', (_e, text) => insertText(text));

window.addEventListener('DOMContentLoaded', observe);
if (document.readyState !== 'loading') observe();



// ---- Welcome screen: first launch + every version update ----
const ARIA_ICON = 'data:image/png;base64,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';
function showWelcome(version, update) {
  const accent = localStorage.getItem('aria-accent') || '#b8f5d0';
  const host2 = document.createElement('div');
  host2.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(6,8,10,.66);backdrop-filter:blur(16px) saturate(1.2);opacity:0;transition:opacity .5s cubic-bezier(.22,1,.36,1)';
  const features = [
    ['Alt + Space', 'Quick chat', 'Summon Aria over any app. Esc dismisses.'],
    ['Ctrl + Shift + T', 'Inspector', 'Network activity, timeline, stream speed, prompts.'],
    ['Ctrl + Shift + K', 'Command palette', 'Every wrapper action, searchable.'],
    ['Ctrl + Shift + S', 'Screenshot to chat', 'Capture your screen, paste with Ctrl + V.'],
    ['Ctrl + Shift + M', 'Mini panel', 'Dock Aria to the edge, always on top.'],
    ['Tray icon', 'Floating button & settings', 'Drop files on the dino. Wrapper Settings live in the Inspector.'],
  ];
  host2.innerHTML = `
  <style>
    @keyframes aw-in { from { opacity:0; transform:translateY(18px) scale(.99) } to { opacity:1; transform:none } }
    @keyframes aw-item { from { opacity:0; transform:translateY(12px) } to { opacity:1; transform:none } }
    @keyframes aw-float { 0%,100% { transform:translateY(0) } 50% { transform:translateY(-6px) } }
    @keyframes aw-halo { 0% { transform:scale(.82); opacity:.55 } 70% { opacity:0 } 100% { transform:scale(1.35); opacity:0 } }
    @keyframes aw-bar { from { transform:scaleX(0) } to { transform:scaleX(1) } }
    .aw-card { animation:aw-in .65s cubic-bezier(.22,1,.36,1) both }
    .aw-feat { animation:aw-item .5s cubic-bezier(.22,1,.36,1) both; transition:transform .2s cubic-bezier(.22,1,.36,1),border-color .2s ease,background .2s ease }
    .aw-feat:hover { transform:translateY(-2px); border-color:rgba(184,245,208,.45) !important; background:#1c2026 !important }
    .aw-btn { transition:transform .18s cubic-bezier(.22,1,.36,1),filter .18s ease,background .18s ease }
    .aw-btn:hover { transform:translateY(-1px); filter:brightness(1.07) }
    .aw-btn:active { transform:translateY(0) scale(.985) }
  </style>
  <div class="aw-card" style="position:relative;width:min(700px,92vw);max-height:92vh;overflow:auto;background:linear-gradient(165deg,#191d23 0%,#11141a 55%,#0e1116 100%);color:#eceff3;border:1px solid rgba(255,255,255,.08);border-radius:24px;padding:40px 42px 30px;font:14px/1.55 -apple-system,'Segoe UI',system-ui,sans-serif;box-shadow:0 40px 110px rgba(0,0,0,.7),inset 0 1px 0 rgba(255,255,255,.06)">
    <div style="position:absolute;top:0;left:42px;right:42px;height:2px;border-radius:2px;background:linear-gradient(90deg,transparent,${accent},transparent);transform-origin:left;animation:aw-bar .9s .15s cubic-bezier(.22,1,.36,1) both"></div>
    <div style="text-align:center">
      <div style="position:relative;width:104px;height:104px;margin:2px auto 14px">
        <div style="position:absolute;inset:0;border-radius:50%;border:1.5px solid ${accent};animation:aw-halo 2.6s cubic-bezier(.22,1,.36,1) infinite"></div>
        <img src="${ARIA_ICON}" alt="Aria" style="position:absolute;inset:7px;width:90px;height:90px;border-radius:50%;object-fit:cover;box-shadow:0 14px 34px rgba(0,0,0,.5);animation:aw-float 4s ease-in-out infinite">
      </div>
      <div style="font-size:28px;font-weight:750;letter-spacing:-.025em;line-height:1.15">Welcome to Aria Desktop</div>
      <div style="color:#9aa3ae;margin-top:8px;font-size:13.5px">Version ${version} · an unofficial Windows app for Muse.<br>Same account, same Aria — plus everything the browser can't do.</div>
      ${update && update.newer ? `<div style="margin-top:14px;color:${accent};font-weight:650">Update available: v${update.latest} <button id="aw-dl" class="aw-btn" style="margin-left:8px;background:${accent};color:#0d1512;border:none;border-radius:8px;padding:5px 13px;cursor:pointer;font-weight:700">Download</button></div>` : ''}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:26px 0 6px">
      ${features.map((f, i) => `
      <div class="aw-feat" style="animation-delay:${0.18 + i * 0.06}s;background:#171b21;border:1px solid rgba(255,255,255,.06);border-radius:14px;padding:14px 16px">
        <span style="display:inline-block;background:#22272f;border:1px solid rgba(255,255,255,.09);border-bottom-width:2px;border-radius:6px;padding:2px 8px;font:600 11px ui-monospace,'Cascadia Code',Consolas,monospace;color:${accent};letter-spacing:.02em">${f[0]}</span>
        <div style="font-weight:650;margin-top:8px;font-size:13.5px">${f[1]}</div>
        <div style="color:#8b94a1;font-size:12.5px;margin-top:2px">${f[2]}</div>
      </div>`).join('')}
    </div>
    <div style="color:#7d8694;font-size:12.5px;text-align:center;margin:12px 0 20px">
      Wrapper Settings are separate from Muse's built-in settings — Inspector, last tab. Page ever loads broken? Ctrl + Shift + R hard-reloads it.
    </div>
    <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap">
      <button id="aw-go" class="aw-btn" style="background:${accent};color:#0d1512;border:none;border-radius:11px;padding:11px 28px;cursor:pointer;font-weight:750;font-size:14px">Get started</button>
      <button id="aw-insp" class="aw-btn" style="background:#22272f;color:#eceff3;border:1px solid rgba(255,255,255,.09);border-radius:11px;padding:11px 20px;cursor:pointer;font-weight:600">Open Inspector</button>
      <button id="aw-upd" class="aw-btn" style="background:#22272f;color:#eceff3;border:1px solid rgba(255,255,255,.09);border-radius:11px;padding:11px 20px;cursor:pointer;font-weight:600">Check updates</button>
    </div>
    <div id="aw-msg" style="text-align:center;color:#8b94a1;margin-top:12px;min-height:18px;font-size:12.5px"></div>
  </div>`;
  document.body.appendChild(host2);
  requestAnimationFrame(() => { host2.style.opacity = '1'; });
  const close = () => { host2.style.opacity = '0'; setTimeout(() => host2.remove(), 500); };
  host2.querySelector('#aw-go').addEventListener('click', close);
  host2.querySelector('#aw-insp').addEventListener('click', () => { close(); toggle(); switchTab('settings'); });
  const dl = host2.querySelector('#aw-dl');
  if (dl) dl.addEventListener('click', () => ipcRenderer.send('aria:open-url', update.url));
  host2.querySelector('#aw-upd').addEventListener('click', async (e) => {
    e.target.textContent = 'Checking…';
    const r = await ipcRenderer.invoke('aria:check-updates');
    host2.querySelector('#aw-msg').textContent = r.newer
      ? `v${r.latest} is available — use the Download button above or in the Inspector.`
      : r.error ? 'Update check failed (offline?).' : `You're on the latest version (v${r.current}).`;
    e.target.textContent = 'Check updates';
  });
  host2.addEventListener('click', (e) => { if (e.target === host2) close(); });
}

async function maybeWelcome() {
  if (window.top !== window) return;
  let version = '';
  try { version = (await ipcRenderer.invoke('aria:get-settings')).version; } catch {}
  const seen = localStorage.getItem('aria-seen-version');
  let update = null;
  try { update = await ipcRenderer.invoke('aria:check-updates'); } catch {}
  if (version && seen !== version) {
    localStorage.setItem('aria-seen-version', version);
    showWelcome(version, update);
  } else if (update && update.newer) {
    showWelcome(version, update);
  }
}
window.__ariaWelcome = async () => {
  let version = '';
  try { version = (await ipcRenderer.invoke('aria:get-settings')).version; } catch {}
  showWelcome(version, null);
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(maybeWelcome, 1800));
else setTimeout(maybeWelcome, 1800);
