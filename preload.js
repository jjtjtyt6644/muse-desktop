// Aria Desktop inspector — injected overlay the web UI doesn't have.
// Activity log (network), status timeline, turn/token stats, export,
// scratchpad. Everything here is observed client-side; Aria's internal
// reasoning never reaches the browser and is not shown.
const { ipcRenderer } = require('electron');

const state = {
  open: false,
  net: [],          // {t, method, host, path, status, ms, type}
  timeline: [],     // {t, text}
  turns: 0,
  turnStart: 0,
  lastMutation: 0,
  estTokensOut: 0,
  sessionStart: Date.now(),
  seenStatus: new Map(),
};
const fmtTime = (t) => new Date(t).toLocaleTimeString('en-GB');
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

let host, root, bodyEl, statsEl;

function build() {
  host = document.createElement('div');
  host.id = 'aria-inspector-host';
  host.style.cssText = 'position:fixed;top:0;right:0;height:100vh;width:360px;z-index:2147483647;display:none;';
  root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    *{box-sizing:border-box;font-family:Consolas,'Cascadia Code',monospace}
    .panel{height:100%;background:#14161a;color:#d7dce2;border-left:1px solid #2b2f36;display:flex;flex-direction:column;font-size:12px}
    .head{padding:12px 14px;border-bottom:1px solid #2b2f36;display:flex;align-items:center;gap:8px}
    .dot{width:10px;height:10px;border-radius:3px;background:radial-gradient(circle at 35% 35%,#b8f5d0 0 40%,#f7a8c4 41%)}
    .head b{font-size:13px;color:#fff}.head span{color:#7d8590}
    .stats{padding:10px 14px;border-bottom:1px solid #2b2f36;display:grid;grid-template-columns:1fr 1fr;gap:6px 14px}
    .stats div b{color:#b8f5d0;font-size:15px;display:block}
    .stats div span{color:#7d8590}
    .tabs{display:flex;gap:4px;padding:8px 10px 0}
    .tab{background:#1d2026;color:#9aa3ad;border:1px solid #2b2f36;border-bottom:none;border-radius:7px 7px 0 0;padding:5px 10px;cursor:pointer}
    .tab.on{background:#22262e;color:#fff}
    .body{flex:1;overflow-y:auto;padding:10px 14px;background:#191c21}
    .row{padding:5px 0;border-bottom:1px solid #22262e;line-height:1.45;word-break:break-all}
    .t{color:#5f6873}.ok{color:#7ee2a8}.bad{color:#ff8f8f}.warn{color:#ffd479}.dim{color:#7d8590}
    .foot{padding:10px 14px;border-top:1px solid #2b2f36;display:flex;gap:6px;flex-wrap:wrap}
    button{background:#22262e;color:#d7dce2;border:1px solid #333943;border-radius:7px;padding:6px 10px;cursor:pointer;font-size:12px}
    button:hover{background:#2b3038;color:#fff}
    textarea{width:100%;height:100%;background:#191c21;color:#d7dce2;border:none;outline:none;resize:none;padding:4px;font-size:12px;line-height:1.5}
  </style>
  <div class="panel">
    <div class="head"><span class="dot"></span><b>Aria Inspector</b><span>Ctrl+Shift+T</span></div>
    <div class="stats" id="stats"></div>
    <div class="tabs">
      <button class="tab on" data-tab="activity">Activity</button>
      <button class="tab" data-tab="timeline">Timeline</button>
      <button class="tab" data-tab="notes">Scratchpad</button>
    </div>
    <div class="body" id="body"></div>
    <div class="foot">
      <button id="export">Export chat .md</button>
      <button id="shot">Screenshot</button>
      <button id="mini">Mini mode</button>
      <button id="clear">Clear log</button>
    </div>
  </div>`;
  document.documentElement.appendChild(host);
  bodyEl = root.getElementById('body');
  statsEl = root.getElementById('stats');
  root.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => {
    root.querySelectorAll('.tab').forEach(t => t.classList.remove('on'));
    tab.classList.add('on');
    render(tab.dataset.tab);
  }));
  root.getElementById('export').addEventListener('click', exportChat);
  root.getElementById('shot').addEventListener('click', () => ipcRenderer.send('aria:screenshot'));
  root.getElementById('mini').addEventListener('click', () => ipcRenderer.send('aria:mini'));
  root.getElementById('clear').addEventListener('click', () => { state.net = []; state.timeline = []; render(currentTab()); });
  renderStats(); render('activity');
  setInterval(renderStats, 5000);
}

const currentTab = () => root?.querySelector('.tab.on')?.dataset.tab || 'activity';

function renderStats() {
  if (!statsEl) return;
  const mins = Math.max(1, Math.round((Date.now() - state.sessionStart) / 60000));
  statsEl.innerHTML = `
    <div><b>${state.turns}</b><span>turns sent</span></div>
    <div><b>~${state.estTokensOut.toLocaleString()}</b><span>est. tokens received</span></div>
    <div><b>${state.net.length}</b><span>network calls</span></div>
    <div><b>${mins}m</b><span>session time</span></div>`;
}

function render(tab) {
  if (!bodyEl) return;
  if (tab === 'notes') {
    bodyEl.innerHTML = '<textarea id="pad" placeholder="Scratchpad — saved locally in the app…"></textarea>';
    const pad = root.getElementById('pad');
    pad.value = localStorage.getItem('aria-scratchpad') || '';
    pad.addEventListener('input', () => localStorage.setItem('aria-scratchpad', pad.value));
    return;
  }
  if (tab === 'timeline') {
    bodyEl.innerHTML = state.timeline.length
      ? state.timeline.slice(-120).map(e => `<div class="row"><span class="t">${fmtTime(e.t)}</span> ${esc(e.text)}</div>`).join('')
      : '<div class="row dim">Status events (thinking, searching, tool activity…) will appear here as Aria works.</div>';
  } else {
    bodyEl.innerHTML = state.net.length
      ? state.net.slice(-160).map(e => {
          const cls = e.status >= 400 || e.status === 0 ? 'bad' : e.status >= 300 ? 'warn' : 'ok';
          return `<div class="row"><span class="t">${fmtTime(e.t)}</span> <span class="${cls}">${e.status || 'ERR'}</span> ${esc(e.method)} <span class="dim">${esc(e.host)}</span>${esc(e.path)} <span class="dim">${e.ms != null ? e.ms + 'ms' : ''}</span></div>`;
        }).join('')
      : '<div class="row dim">Network activity will appear here.</div>';
  }
  bodyEl.scrollTop = bodyEl.scrollHeight;
}

function logStatus(text) {
  const now = Date.now();
  const last = state.seenStatus.get(text) || 0;
  if (now - last < 4000) return;
  state.seenStatus.set(text, now);
  state.timeline.push({ t: now, text });
  if (state.open && currentTab() === 'timeline') render('timeline');
}

function exportChat() {
  const main = document.querySelector('main') || document.body;
  const text = (main.innerText || '').trim();
  const md = `# Aria chat export\n\nExported ${new Date().toLocaleString()} from Aria Desktop\n\n---\n\n${text}\n`;
  ipcRenderer.send('aria:export', md);
}

// --- observation -----------------------------------------------------------
const STATUS_RE = /(thinking|searching|browsing|running|working|reading|writing|checking|generating|loading|using|calling|fetching|building|researching)/i;
let baseLen = 0;

function observe() {
  const mo = new MutationObserver((muts) => {
    state.lastMutation = Date.now();
    for (const m of muts) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1 || node.id === 'aria-inspector-host') continue;
        const txt = (node.innerText || '').trim();
        if (txt && txt.length < 90 && STATUS_RE.test(txt) && !txt.includes('\n')) logStatus(txt);
      }
    }
  });
  mo.observe(document.body, { childList: true, subtree: true });

  // Turn detection: Enter in a composer starts a turn; DOM quiet for 2.5s ends it.
  document.addEventListener('keydown', (e) => {
    const el = document.activeElement;
    const composer = el && (el.tagName === 'TEXTAREA' || el.isContentEditable);
    if (composer && e.key === 'Enter' && !e.shiftKey) {
      state.turns++;
      state.turnStart = Date.now();
      baseLen = (document.querySelector('main')?.innerText || '').length;
      logStatus('Turn sent');
      renderStats();
      const check = setInterval(() => {
        if (Date.now() - state.lastMutation > 2500 && Date.now() - state.turnStart > 3000) {
          clearInterval(check);
          const len = (document.querySelector('main')?.innerText || '').length;
          const chars = Math.max(0, len - baseLen);
          state.estTokensOut += Math.round(chars / 4);
          logStatus(`Turn finished in ${((Date.now() - state.turnStart) / 1000).toFixed(1)}s (~${Math.round(chars / 4)} tokens)`);
          renderStats();
        }
      }, 700);
    }
  }, true);
}

ipcRenderer.on('aria:net', (_e, ev) => {
  state.net.push(ev);
  if (state.net.length > 600) state.net.splice(0, state.net.length - 600);
  if (state.open && currentTab() === 'activity') render('activity');
  renderStats();
});

ipcRenderer.on('aria:toggle-inspector', () => {
  if (!host) build();
  state.open = !state.open;
  host.style.display = state.open ? 'block' : 'none';
  if (state.open) { renderStats(); render(currentTab()); }
});

// Ctrl+Shift+Q: main sends clipboard text; drop it into the composer.
ipcRenderer.on('aria:insert-text', (_e, text) => {
  const el = document.querySelector('textarea, [contenteditable="true"]');
  if (!el) return;
  el.focus();
  if (el.tagName === 'TEXTAREA') {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(el, (el.value ? el.value + '\n' : '') + text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  } else {
    document.execCommand('insertText', false, text);
  }
});

window.addEventListener('DOMContentLoaded', observe);
if (document.readyState !== 'loading') observe();
