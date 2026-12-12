// Aria Desktop inspector — injected overlay the web UI doesn't have.
// Activity log (network, telemetry-filtered), status timeline, turn/token
// stats, prompt snippets, scratchpad, command palette, focus mode.
// Everything is observed client-side; Aria's internal reasoning never
// reaches the browser and is not shown.
const { ipcRenderer } = require('electron');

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
function showWelcome(version, update) {
  const accent = localStorage.getItem('aria-accent') || '#b8f5d0';
  const host2 = document.createElement('div');
  host2.style.cssText = 'position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:rgba(8,10,12,.72);backdrop-filter:blur(14px);opacity:0;transition:opacity .45s ease';
  const features = [
    ['Alt+Space', 'Quick chat', 'Summon Aria over any app, Esc to dismiss'],
    ['Ctrl+Shift+T', 'Inspector', 'Network activity, timeline, stream speed, prompts'],
    ['Ctrl+Shift+K', 'Command palette', 'Every wrapper action, searchable'],
    ['Ctrl+Shift+S', 'Screenshot to chat', 'Capture your screen, paste with Ctrl+V'],
    ['Ctrl+Shift+M', 'Mini panel', 'Dock Aria to the edge, always on top'],
    ['Tray icon', 'Floating button + settings', 'Drop files on the dino; Wrapper Settings live in the Inspector'],
  ];
  host2.innerHTML = `
  <style>
    @keyframes aw-up { from { opacity:0; transform:translateY(26px) scale(.985) } to { opacity:1; transform:none } }
    @keyframes aw-float { 0%,100% { transform:translateY(0) rotate(-2deg) } 50% { transform:translateY(-10px) rotate(2deg) } }
    @keyframes aw-ring { 0% { transform:scale(.7); opacity:.7 } 100% { transform:scale(1.5); opacity:0 } }
    @keyframes aw-shine { from { background-position:0% 50% } to { background-position:200% 50% } }
    .aw-card { animation:aw-up .6s cubic-bezier(.2,.9,.25,1.15) both }
    .aw-feat { animation:aw-up .55s cubic-bezier(.2,.9,.25,1.1) both; transition:transform .18s ease,border-color .18s ease }
    .aw-feat:hover { transform:translateY(-3px); border-color:${accent} !important }
    .aw-btn { transition:transform .15s ease,filter .15s ease } .aw-btn:hover { transform:translateY(-1px); filter:brightness(1.08) }
  </style>
  <div class="aw-card" style="width:min(680px,92vw);max-height:92vh;overflow:auto;background:linear-gradient(160deg,#171a1f,#101216 60%);color:#e8eaed;border:1px solid #2b2f36;border-radius:22px;padding:34px 38px 28px;font:14px/1.55 system-ui,sans-serif;box-shadow:0 30px 90px rgba(0,0,0,.65)">
    <div style="text-align:center">
      <div style="position:relative;width:92px;height:92px;margin:0 auto 6px">
        <div style="position:absolute;inset:0;border-radius:50%;border:2px solid ${accent};animation:aw-ring 2.2s ease-out infinite"></div>
        <div style="position:absolute;inset:6px;border-radius:50%;background:radial-gradient(circle at 35% 30%,${accent},#3a4a42 75%);display:flex;align-items:center;justify-content:center;font-size:44px;animation:aw-float 3.4s ease-in-out infinite">🦕</div>
      </div>
      <div style="font-size:27px;font-weight:800;letter-spacing:-.02em;background:linear-gradient(90deg,#fff,${accent},#fff);background-size:200% auto;-webkit-background-clip:text;background-clip:text;color:transparent;animation:aw-shine 3s linear infinite">Welcome to Aria Desktop</div>
      <div style="color:#9aa0a6;margin-top:6px">v${version} · an unofficial Windows app for Muse — same account, same Aria,<br>plus everything the browser can't do.</div>
      ${update && update.newer ? `<div style="margin-top:12px;color:${accent};font-weight:700">Update available: v${update.latest} <button id="aw-dl" class="aw-btn" style="margin-left:8px;background:${accent};color:#111;border:none;border-radius:8px;padding:5px 12px;cursor:pointer;font-weight:700">Download</button></div>` : ''}
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:24px 0 8px">
      ${features.map((f, i) => `
      <div class="aw-feat" style="animation-delay:${0.12 + i * 0.07}s;background:#191c21;border:1px solid #262a31;border-radius:14px;padding:13px 15px">
        <span style="display:inline-block;background:#23262c;border:1px solid #333943;border-bottom-width:2px;border-radius:6px;padding:1px 8px;font:600 11px ui-monospace,monospace;color:${accent}">${f[0]}</span>
        <div style="font-weight:700;margin-top:7px">${f[1]}</div>
        <div style="color:#9aa0a6;font-size:12.5px">${f[2]}</div>
      </div>`).join('')}
    </div>
    <div style="color:#9aa0a6;font-size:12.5px;text-align:center;margin:10px 0 18px">
      Wrapper Settings (startup, floating button, updates) are separate from Muse's built-in settings — find them in the Inspector, last tab.
    </div>
    <div style="display:flex;gap:10px;justify-content:center">
      <button id="aw-go" class="aw-btn" style="background:${accent};color:#111;border:none;border-radius:11px;padding:11px 26px;cursor:pointer;font-weight:800;font-size:14px">Get started</button>
      <button id="aw-insp" class="aw-btn" style="background:#23262c;color:#e8eaed;border:1px solid #333943;border-radius:11px;padding:11px 20px;cursor:pointer;font-weight:600">Open Inspector</button>
      <button id="aw-upd" class="aw-btn" style="background:#23262c;color:#e8eaed;border:1px solid #333943;border-radius:11px;padding:11px 20px;cursor:pointer;font-weight:600">Check updates</button>
    </div>
    <div id="aw-msg" style="text-align:center;color:#9aa0a6;margin-top:12px;min-height:18px"></div>
  </div>`;
  document.body.appendChild(host2);
  requestAnimationFrame(() => { host2.style.opacity = '1'; });
  const close = () => { host2.style.opacity = '0'; setTimeout(() => host2.remove(), 450); };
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
