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
  onlyErrors: false, expanded: new Set(), width: 400,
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
  ['Aria Settings…', () => ipcRenderer.send('aria:open-settings')],
  ['Show or hide background', () => ipcRenderer.send('aria:appearance-toggle-hidden')],
  ['Change background…', () => ipcRenderer.send('aria:open-settings', 'appearance/bg')],
  ['Keyboard shortcuts', () => showShortcuts()],
];


const svg = (d, w = 16) => `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  close: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  refresh: svg('<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', 14),
  pause: svg('<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>', 14),
  play: svg('<path d="M7 5v14l11-7z"/>', 14),
  export: svg('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
  camera: svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'),
  mini: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/>'),
  focus: svg('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  pulse: svg('<path d="M3 12h4l3-8 4 16 3-8h4"/>', 28),
  list: svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>', 28),
  chev: svg('<path d="m9 6 6 6-6 6"/>', 12),
};
const TABS = [['activity', 'Activity'], ['timeline', 'Timeline'], ['prompts', 'Prompts'], ['notes', 'Notes'], ['keys', 'Keys'], ['settings', 'Settings']];

function build() {
  host = document.createElement('div');
  host.id = 'aria-inspector-host';
  // Stays in the layout and slides in/out; hidden from clicks and focus while closed.
  host.style.cssText = `position:fixed;top:0;right:0;height:100vh;width:${state.width}px;z-index:2147483646;transform:translateX(104%);opacity:0;visibility:hidden;pointer-events:none;will-change:transform;transition:transform .18s cubic-bezier(.4,0,1,1),opacity .18s ease,visibility 0s linear .18s;`;
  host.classList.toggle('rm', !!state.reduceMotion);
  root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    *{box-sizing:border-box;margin:0}
    :host{--ease:cubic-bezier(.22,1,.36,1);--bg:#101216;--s1:#15181d;--s2:#1b1f25;--s3:#232830;--line:#262b33;--tx:#e8ebf0;--dim:#a0a8b4;--faint:#8b94a1;
      --ui:'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;--mono:'Cascadia Code',Consolas,monospace}
    @keyframes rise{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
    @keyframes rowIn{from{opacity:0;transform:translateX(10px)}to{opacity:1;transform:none}}
    @keyframes flash{from{background:color-mix(in srgb,var(--accent) 13%,transparent)}to{background:transparent}}
    @keyframes bump{0%{transform:scale(1)}35%{transform:scale(1.18)}100%{transform:scale(1)}}
    @keyframes statBump{0%{transform:translateY(0);opacity:1}30%{transform:translateY(-3px);opacity:.55}100%{transform:none;opacity:1}}
    @keyframes blink{0%,100%{opacity:1}50%{opacity:.35}}
    @keyframes spin{to{transform:rotate(360deg)}}
    .panel{height:100%;background:var(--bg);color:var(--tx);border-left:1px solid var(--line);display:flex;flex-direction:column;font:13px/1.45 var(--ui);box-shadow:-24px 0 48px rgba(0,0,0,.4)}
    button{font:inherit;color:inherit;cursor:pointer}
    /* Header */
    .head{display:flex;align-items:center;gap:10px;padding:12px 10px 12px 14px;border-bottom:1px solid var(--line)}
    .logo{width:28px;height:28px;border-radius:8px;flex:none}
    .ttl{display:flex;flex-direction:column;min-width:0;flex:1}
    .ttl b{font-size:14px;font-weight:650;letter-spacing:-.01em}
    .ttl span{font-size:11.5px;color:var(--faint)}
    .live{display:none;align-items:center;gap:6px;font-size:11px;font-weight:600;color:var(--accent);background:color-mix(in srgb,var(--accent) 12%,transparent);padding:3px 8px;border-radius:99px}
    .live i{width:6px;height:6px;border-radius:50%;background:currentColor;animation:blink 1.2s ease-in-out infinite}
    .panel.isLive .live{display:inline-flex}
    .ib{width:32px;height:32px;display:grid;place-items:center;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--dim);transition:background .15s,color .15s,transform .15s var(--ease)}
    .ib:hover{background:var(--s3);color:var(--tx)}
    .ib:active{transform:scale(.92)}
    .ib.close:hover{background:#3a1f24;color:#ffb3b3}
    .ib.busy svg{animation:spin .8s linear infinite}
    .ib:focus-visible,.tab:focus-visible,.act:focus-visible,.chip:focus-visible,.btn:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
    /* Update bar */
    .updbar{display:grid;grid-template-rows:0fr;transition:grid-template-rows .3s var(--ease),opacity .25s ease;opacity:0}
    .updbar.show{grid-template-rows:1fr;opacity:1}
    .updbar>div{overflow:hidden}
    .updbar>div>div{display:flex;align-items:center;gap:10px;justify-content:space-between;margin:10px 14px 0;padding:9px 12px;border-radius:10px;background:var(--s2);border:1px solid var(--line);font-size:12.5px}
    /* Overview */
    .over{padding:12px 14px 4px;display:grid;gap:8px}
    .stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .stat{background:var(--s1);border:1px solid var(--line);border-radius:10px;padding:8px 10px;min-width:0}
    .stat span{display:block;font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .stat b{display:block;font:600 17px/1.3 var(--ui);font-variant-numeric:tabular-nums;color:var(--tx);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transform-origin:left center}
    .stat b.bump{animation:statBump .42s var(--ease)}
    .stat.hl b{color:var(--accent)}
    .spark{background:var(--s1);border:1px solid var(--line);border-radius:10px;padding:8px 10px 6px}
    .sp-h{display:flex;justify-content:space-between;align-items:baseline;font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--faint)}
    .sp-h b{font:600 12px var(--mono);letter-spacing:0;text-transform:none;color:var(--dim)}
    .spark canvas{width:100%;height:38px;display:block;margin-top:4px;transition:opacity .3s ease}
    .sp-empty{font-size:12px;color:var(--faint);height:38px;display:flex;align-items:center}
    /* Tabs: segmented pills, scrolls sideways if narrow */
    .tabs{position:relative;display:flex;gap:0;margin:10px 14px 0;padding:3px;background:var(--s1);border:1px solid var(--line);border-radius:10px;overflow-x:auto;scrollbar-width:none}
    .tabs::-webkit-scrollbar{display:none}
    .tab{position:relative;z-index:1;flex:1 0 auto;background:none;border:0;border-radius:7px;padding:6px 7px;font-size:12px;font-weight:550;color:var(--dim);white-space:nowrap;transition:color .2s}
    .tab:hover{color:var(--tx)}
    .tab.on{color:var(--tx)}
    .tab .n{margin-left:4px;font-size:10.5px;color:var(--faint);font-variant-numeric:tabular-nums}
    .ind{position:absolute;left:0;top:0;height:0;width:0;background:var(--s3);border-radius:7px;box-shadow:inset 0 -2px 0 var(--accent);pointer-events:none;opacity:0;transition:transform .3s var(--ease),width .3s var(--ease),opacity .2s}
    /* Tools */
    .tools{display:flex;gap:6px;padding:10px 14px 8px;align-items:center}
    .search{flex:1;display:flex;align-items:center;gap:6px;background:var(--s1);border:1px solid var(--line);border-radius:8px;padding:0 9px;color:var(--faint);transition:border-color .18s,box-shadow .18s}
    .search:focus-within{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 16%,transparent)}
    .search{height:32px}.search input{flex:1;min-width:0;background:none;border:0;outline:0;color:var(--tx);font:12.5px var(--ui);padding:0}
    .chip{height:32px;border:1px solid var(--line);background:var(--s1);color:var(--dim);border-radius:8px;padding:0 10px;font-size:12px;display:inline-flex;align-items:center;gap:5px;white-space:nowrap;transition:background .15s,color .15s,border-color .15s}
    .chip:hover{color:var(--tx);border-color:#39404b}
    .chip.on{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 45%,transparent);background:color-mix(in srgb,var(--accent) 10%,transparent)}
    /* Body */
    .body{flex:1;overflow-y:auto;padding:2px 14px 12px;scrollbar-width:thin;scrollbar-color:#2c323b transparent}
    .body.swap>*{animation:rise .26s var(--ease) both}
    .body.swap>*:nth-child(2){animation-delay:.02s}.body.swap>*:nth-child(3){animation-delay:.04s}.body.swap>*:nth-child(4){animation-delay:.06s}
    .body.swap>*:nth-child(5){animation-delay:.08s}.body.swap>*:nth-child(n+6){animation-delay:.1s}
    .new{animation:rowIn .3s var(--ease) both,flash 1.2s ease-out both}
    .ok{color:#7ee2a8}.bad{color:#ff9a9a}.warn{color:#ffd479}.dim{color:var(--dim)}.faint{color:var(--faint)}
    /* Requests */
    .req{display:grid;grid-template-columns:40px 44px minmax(0,1fr) auto;align-items:center;gap:8px;padding:7px 8px;margin:0 -8px;border-radius:8px;cursor:pointer;font:12px var(--mono);transition:background .12s}
    .req:hover{background:var(--s1)}
    .req.open{background:var(--s2)}
    .st{font-weight:600;text-align:center;border-radius:5px;padding:1px 0;font-size:11px}
    .st.ok{background:rgba(126,226,168,.12)}.st.warn{background:rgba(255,212,121,.12)}.st.bad{background:rgba(255,154,154,.14)}
    .m{color:var(--faint);font-size:11px}
    .p{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--tx)}
    .ms{color:var(--faint);font-size:11px;font-variant-numeric:tabular-nums;display:flex;gap:6px;align-items:center}
    .ms.slow{color:#ffd479}
    .count{background:var(--s3);color:var(--accent);border-radius:99px;padding:0 6px;font-size:10.5px;display:inline-block}
    .count.bump{animation:bump .32s var(--ease)}
    .det{display:none;margin:2px -8px 6px;padding:8px 10px;border-radius:0 0 8px 8px;background:var(--s2);font:11.5px/1.6 var(--mono);color:var(--dim);word-break:break-all}
    .det b{color:var(--faint);font-weight:500;display:inline-block;width:64px}
    .req.open+.det{display:block}
    .req.open{border-radius:8px 8px 0 0}
    /* Timeline */
    .tl{position:relative;padding:6px 0 6px 22px}
    .tl::before{content:'';position:absolute;left:6px;top:0;bottom:0;width:1px;background:var(--line)}
    .tl::after{content:'';position:absolute;left:2px;top:12px;width:9px;height:9px;border-radius:50%;background:var(--bg);border:2px solid var(--faint)}
    .tl.done::after{border-color:var(--accent);background:var(--accent)}
    .tl.sent::after{border-color:#8ecbff}
    .tl div{display:flex;justify-content:space-between;gap:10px}
    .tl span{color:var(--tx)}
    .tl time{color:var(--faint);font:11px var(--mono);white-space:nowrap}
    /* Empty states */
    .empty{display:grid;justify-items:center;gap:6px;text-align:center;padding:42px 20px;color:var(--faint)}
    .empty svg{color:#3a414c;margin-bottom:4px}
    .empty b{color:var(--dim);font-size:13.5px;font-weight:600}
    .empty span{font-size:12.5px;max-width:260px}
    /* Keys */
    .key{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:8px 0;border-bottom:1px solid var(--line)}
    .key span{color:var(--dim)}
    .kb{display:flex;gap:3px;flex:none}
    kbd{font:11.5px var(--mono);background:var(--s2);border:1px solid #333a44;border-bottom-width:2px;border-radius:5px;padding:1px 6px;color:var(--tx)}
    .sec{font-size:10.5px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--faint);margin:14px 0 4px}
    .sec:first-child{margin-top:6px}
    /* Settings rows */
    .sw{display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--line);cursor:pointer}
    .sw div{flex:1;min-width:0}
    .sw b{display:block;font-weight:600;color:var(--tx)}
    .sw small{display:block;font-size:12px;color:var(--faint)}
    .sw input{appearance:none;flex:none;width:34px;height:20px;border-radius:99px;background:#2c323b;position:relative;cursor:pointer;transition:background .2s}
    .sw input::after{content:'';position:absolute;left:3px;top:3px;width:14px;height:14px;border-radius:50%;background:#c9ced6;transition:transform .25s cubic-bezier(.34,1.56,.64,1),background .2s}
    .sw input:checked{background:var(--accent)}
    .sw input:checked::after{transform:translateX(14px);background:#0d1512}
    .sw input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
    .card{background:var(--s1);border:1px solid var(--line);border-radius:10px;padding:12px;margin:8px 0}
    .card p{color:var(--faint);font-size:12.5px;margin:3px 0 10px}
    .btn{background:var(--s3);color:var(--tx);border:1px solid #333a44;border-radius:8px;padding:7px 12px;font-size:12.5px;transition:background .15s,border-color .15s,transform .15s var(--ease)}
    .btn:hover{background:#2b3139;border-color:#414854}
    .btn:active{transform:scale(.96)}
    .btn.primary{background:var(--accent);color:#0d1512;border-color:transparent;font-weight:650}
    .btn.primary:hover{filter:brightness(1.07);background:var(--accent)}
    .btns{display:flex;gap:6px;flex-wrap:wrap}
    /* Notes + prompts */
    textarea{width:100%;background:var(--s1);color:var(--tx);border:1px solid var(--line);border-radius:10px;outline:none;resize:none;padding:10px 12px;font:12.5px/1.55 var(--mono);transition:border-color .18s,box-shadow .18s}
    textarea:focus,.field:focus{border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 16%,transparent)}
    #pad{height:calc(100% - 6px);margin-top:4px}
    .field{width:100%;background:var(--s1);color:var(--tx);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font:12.5px var(--ui);outline:none}
    .snippet{position:relative;background:var(--s1);border:1px solid var(--line);border-radius:10px;padding:10px 34px 10px 12px;margin-bottom:8px;cursor:pointer;transition:border-color .18s,transform .18s var(--ease),background .18s}
    .snippet:hover{border-color:color-mix(in srgb,var(--accent) 60%,transparent);background:var(--s2);transform:translateX(-2px)}
    .snippet:active{transform:scale(.985)}
    .snippet b{display:block;color:var(--tx);font-weight:600;margin-bottom:2px}
    .snippet span{color:var(--faint);font-size:12px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
    .snippet .del{position:absolute;right:8px;top:8px;width:22px;height:22px;display:grid;place-items:center;border-radius:6px;color:var(--faint);font-size:12px;transition:background .15s,color .15s}
    .snippet .del:hover{background:#3a1f24;color:#ffb3b3}
    /* Footer actions */
    .foot{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;padding:8px 10px 10px;border-top:1px solid var(--line);background:var(--s1)}
    .act{display:grid;justify-items:center;gap:3px;background:none;border:0;border-radius:8px;padding:7px 2px 6px;color:var(--dim);font-size:11px;transition:background .15s,color .15s,transform .15s var(--ease)}
    .act:hover{background:var(--s3);color:var(--tx)}
    .act:active{transform:scale(.94)}
    .act.danger:hover{color:#ffb3b3}
    @media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}}
    :host(.rm) *,:host(.rm) *::before,:host(.rm) *::after{animation:none!important;transition:none!important}
  </style>
  <div class="panel" style="--accent:${state.accent}" role="complementary" aria-label="Aria Inspector">
    <header class="head">
      <img class="logo" src="${ARIA_ICON}" alt="">
      <div class="ttl"><b>Inspector</b><span id="ver">Aria Desktop</span></div>
      <span class="live" title="Aria is replying"><i></i>Live</span>
      <button class="ib" id="upd" title="Check for updates" aria-label="Check for updates">${IC.refresh}</button>
      <button class="ib" id="gear" title="Aria Settings (Ctrl+,)" aria-label="Aria Settings">${IC.gear}</button>
      <button class="ib close" id="close" title="Close (Esc)" aria-label="Close Inspector">${IC.close}</button>
    </header>
    <div class="updbar" id="updbarwrap"><div><div id="updbar"></div></div></div>
    <section class="over">
      <div class="stats" id="stats"></div>
      <div class="spark"><div class="sp-h">Response latency <b id="lat">—</b></div><canvas id="spark"></canvas><div class="sp-empty" id="sp-empty">Waiting for requests…</div></div>
    </section>
    <nav class="tabs" id="tabs" role="tablist">
      <span class="ind" id="ind"></span>
      ${TABS.map(([id, label], i) => `<button class="tab${i ? '' : ' on'}" role="tab" data-tab="${id}">${label}${id === 'activity' || id === 'timeline' ? `<span class="n" id="n-${id}"></span>` : ''}</button>`).join('')}
    </nav>
    <div class="tools" id="tools">
      <label class="search">${IC.search}<input id="filter" placeholder="Filter requests…" spellcheck="false"></label>
      <button class="chip" id="errs" title="Show only failed requests">Errors</button>
      <button class="chip${state.hideTelemetry ? ' on' : ''}" id="telemetry" title="Hide analytics and logging calls">No telemetry</button>
      <button class="chip" id="pause" title="Pause live updates" aria-label="Pause">${IC.pause}</button>
    </div>
    <div class="body" id="body"></div>
    <footer class="foot">
      <button class="act" id="export" title="Export this chat as Markdown">${IC.export}Export</button>
      <button class="act" id="shot" title="Screenshot to chat (Ctrl+Shift+S)">${IC.camera}Screenshot</button>
      <button class="act" id="mini" title="Mini always-on-top panel (Ctrl+Shift+M)">${IC.mini}Mini</button>
      <button class="act" id="focus" title="Hide Muse's sidebar">${IC.focus}Focus</button>
      <button class="act danger" id="clear" title="Clear the activity and timeline logs">${IC.trash}Clear</button>
    </footer>
  </div>`;
  document.documentElement.appendChild(host);
  bodyEl = root.getElementById('body');
  statsEl = root.getElementById('stats');
  const $ = (id) => root.getElementById(id);
  root.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => switchTab(tab.dataset.tab)));
  $('tabs').addEventListener('scroll', moveIndicator, { passive: true });
  $('export').addEventListener('click', exportChat);
  $('upd').addEventListener('click', () => checkUpdates(true));
  $('gear').addEventListener('click', () => ipcRenderer.send('aria:open-settings'));
  $('close').addEventListener('click', () => setOpen(false));
  checkUpdates(false);
  $('shot').addEventListener('click', () => ipcRenderer.send('aria:screenshot'));
  $('mini').addEventListener('click', () => ipcRenderer.send('aria:mini'));
  $('focus').addEventListener('click', toggleFocus);
  $('clear').addEventListener('click', () => { state.net = []; state.timeline = []; state.expanded.clear(); renderStats(); drawSpark(); render(currentTab()); });
  $('filter').addEventListener('input', (e) => { state.filter = e.target.value.toLowerCase(); render(currentTab()); });
  $('errs').addEventListener('click', (e) => { state.onlyErrors = !state.onlyErrors; e.currentTarget.classList.toggle('on', state.onlyErrors); render(currentTab()); });
  $('telemetry').addEventListener('click', (e) => { state.hideTelemetry = !state.hideTelemetry; e.currentTarget.classList.toggle('on', state.hideTelemetry); render(currentTab()); });
  $('pause').addEventListener('click', (e) => {
    state.paused = !state.paused;
    const b = e.currentTarget;
    b.classList.toggle('on', state.paused);
    b.innerHTML = state.paused ? IC.play : IC.pause;
    b.title = state.paused ? 'Resume live updates' : 'Pause live updates';
    if (!state.paused) render(currentTab());
  });
  // Click a request to see its details.
  bodyEl.addEventListener('click', (e) => {
    const row = e.target.closest('.req');
    if (!row) return;
    const id = +row.dataset.id;
    if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id);
    row.classList.toggle('open');
  });
  // Esc closes the drawer (unless you're typing in it).
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const t = e.composedPath()[0];
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT') && t.value) { t.blur(); return; }
    setOpen(false);
  });
  renderStats(); render('activity');
  setInterval(() => { if (state.open) { renderStats(); drawSpark(); } }, 4000);
}

const reducedMotion = () => state.reduceMotion || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function applyAccent(c) {
  if (!c || c === state.accent) return;
  state.accent = c;
  localStorage.setItem('aria-accent', c);
  root?.querySelector('.panel')?.style.setProperty('--accent', c);
  drawSpark();
}
function applyWrapperSettings(s) {
  if (!s) return;
  applyAccent(s.accent);
  state.reduceMotion = !!s.reduceMotion;
  host?.classList.toggle('rm', state.reduceMotion);
  dockEnabled = s.showDock !== false;
  railWanted = s.sidebarButton !== false;
  placeRail();
  if (typeof s.inspectorWidth === 'number' && s.inspectorWidth !== state.width) {
    state.width = s.inspectorWidth;
    if (host) { host.style.width = state.width + 'px'; requestAnimationFrame(() => { moveIndicator(); drawSpark(); }); }
  }
  if (typeof s.hideTelemetry === 'boolean' && !applyWrapperSettings.seen) {
    applyWrapperSettings.seen = true;
    state.hideTelemetry = s.hideTelemetry;
    root?.getElementById('telemetry')?.classList.toggle('on', s.hideTelemetry);
  }
  updateDock();
}

// ---- Aria Settings in Muse's left sidebar ----
// Sits just above "Get the Muse app" / Settings at the bottom of Muse's dock, built with Muse's
// own classes so it hovers like its neighbours, with its own animated gear icon. If Muse changes
// its sidebar and the spot can't be found, nothing is added (the round Aria button still works).
let railWanted = true, railTip = null;
// The Aria Desktop "A" mark; on hover it spins away into a gear (this opens Aria's settings).
const RAIL_CSS = `
  [data-aria-rail] .aria-icon{overflow:visible;transition:transform .2s cubic-bezier(.2,.8,.2,1)}
  [data-aria-rail] .aria-a,[data-aria-rail] .aria-gear{transform-origin:16px 16px;transition:transform .55s cubic-bezier(.34,1.56,.64,1),opacity .28s cubic-bezier(.2,.8,.2,1)}
  [data-aria-rail] .aria-gear{opacity:0;transform:rotate(-120deg) scale(.4)}
  [data-aria-rail] .aria-star{transform-origin:16px 18.6px;transition:transform .5s cubic-bezier(.34,1.56,.64,1)}
  [data-aria-rail]:hover .aria-a,[data-aria-rail]:focus-visible .aria-a{opacity:0;transform:rotate(120deg) scale(.4)}
  [data-aria-rail]:hover .aria-gear,[data-aria-rail]:focus-visible .aria-gear{opacity:1;transform:rotate(0) scale(1)}
  [data-aria-rail]:hover .aria-gear-in{animation:aria-turn 2.4s linear .55s infinite}
  [data-aria-rail]:active .aria-icon{transform:scale(.86)}
  [data-aria-rail].aria-pop .aria-gear-in{animation:aria-spin .8s cubic-bezier(.34,1.56,.64,1)}
  [data-aria-rail] .aria-gear-in{transform-origin:16px 16px}
  @keyframes aria-turn{to{transform:rotate(360deg)}}
  @keyframes aria-spin{from{transform:rotate(0)}to{transform:rotate(240deg)}}
  @media (prefers-reduced-motion:reduce){[data-aria-rail] *{transition-duration:.01ms!important;animation:none!important}}`;
const RAIL_SVG = `<svg class="aria-icon" width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true">
  <defs><linearGradient id="aria-rail-g" x1="6" y1="26" x2="26" y2="6" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#b8f5d0"/><stop offset=".55" stop-color="#8ecbff"/><stop offset="1" stop-color="#f7a8c4"/></linearGradient></defs>
  <g class="aria-a">
    <path d="M8.6 25.2 16 6.6l7.4 18.6" stroke="url(#aria-rail-g)" stroke-width="3.3" stroke-linecap="round" stroke-linejoin="round"/>
    <path class="aria-star" fill="currentColor" d="M16 15.4c.27 2.2 1 2.92 3.2 3.2-2.2.28-2.93 1-3.2 3.2-.27-2.2-1-2.92-3.2-3.2 2.2-.28 2.93-1 3.2-3.2z"/>
  </g>
  <g class="aria-gear"><g class="aria-gear-in" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round">
    <path d="M14.2 5.5h3.6l.6 2.6a8 8 0 0 1 2.1 1.2l2.5-.8 1.8 3.1-2 1.8a8 8 0 0 1 0 2.4l2 1.8-1.8 3.1-2.5-.8a8 8 0 0 1-2.1 1.2l-.6 2.6h-3.6l-.6-2.6a8 8 0 0 1-2.1-1.2l-2.5.8-1.8-3.1 2-1.8a8 8 0 0 1 0-2.4l-2-1.8 1.8-3.1 2.5.8a8 8 0 0 1 2.1-1.2z"/>
    <circle cx="16" cy="16" r="3.1"/>
  </g></g>
</svg>`;
function railTooltip(btn, show) {
  if (!railTip) {
    const h = document.createElement('div');
    h.setAttribute('data-aria-ui', '');
    h.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;top:0;left:0';
    const sh = h.attachShadow({ mode: 'closed' });
    sh.innerHTML = `<style>.t{font:500 14px/1.2 var(--f);color:#fff;background:#2c2d30;border-radius:10px;padding:8px 12px;white-space:nowrap;box-shadow:0 6px 20px rgba(0,0,0,.35);
      opacity:0;transform:translateX(-4px) scale(.97);transform-origin:left center;transition:opacity .14s,transform .18s cubic-bezier(.2,.8,.2,1)}.t.on{opacity:1;transform:none}</style><div class="t">Aria Settings</div>`;
    document.documentElement.appendChild(h);
    railTip = { host: h, el: sh.querySelector('.t') };
  }
  const { host: h, el } = railTip;
  if (!h.isConnected) document.documentElement.appendChild(h);
  if (!show) { el.classList.remove('on'); return; }
  el.style.setProperty('--f', getComputedStyle(document.body).fontFamily);
  const r = btn.getBoundingClientRect();
  h.style.transform = `translate(${Math.round(r.right + 4)}px, ${Math.round(r.top + r.height / 2 - 17)}px)`;
  el.classList.add('on');
}
function railButton() {
  const wrap = document.createElement('div');
  wrap.className = 'hatch-dock-reveal-item';
  wrap.setAttribute('data-aria-rail-wrap', '');
  wrap.innerHTML = `<button type="button" aria-label="Aria Settings" data-aria-rail class="group relative flex w-full shrink-0 cursor-pointer items-center justify-center text-text-primary" style="min-height:56px;padding-block:5px;background:none;border:0;color:inherit">
    <div class="relative flex shrink-0 items-center justify-center rounded-full transition-[background-color,opacity] duration-200 group-hover:bg-fill-secondary group-focus-visible:bg-fill-secondary group-active:bg-fill-secondary" style="width:44px;height:44px">${RAIL_SVG}</div></button>`;
  const btn = wrap.firstElementChild;
  let tipTimer = null;
  btn.addEventListener('mouseenter', () => { clearTimeout(tipTimer); tipTimer = setTimeout(() => railTooltip(btn, true), 250); });
  btn.addEventListener('mouseleave', () => { clearTimeout(tipTimer); railTooltip(btn, false); });
  btn.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    railTooltip(btn, false);
    btn.classList.remove('aria-pop'); void btn.offsetWidth; btn.classList.add('aria-pop');
    ipcRenderer.send('aria:open-settings');
  });
  return wrap;
}
function placeRail() {
  if (window.top !== window || location.protocol !== 'https:') return;
  const mine = document.querySelector('[data-aria-rail-wrap]');
  if (!railWanted) { if (mine) mine.remove(); return; }
  // The bottom of Muse's dock: the column that holds Muse's own Settings button.
  const museSettings = [...document.querySelectorAll('button[aria-label="Settings"], [role="button"][aria-label="Settings"]')]
    .find((b) => { const r = b.getBoundingClientRect(); return r.left < 100 && r.width > 0 && r.width < 120; });
  if (!museSettings) { if (mine) mine.remove(); return; }
  const group = museSettings.parentElement;
  const first = group && group.firstElementChild;
  if (!first || first === mine) return;
  if (!document.getElementById('aria-rail-style')) {
    const st = document.createElement('style'); st.id = 'aria-rail-style'; st.textContent = RAIL_CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  group.insertBefore(mine || railButton(), first);
}
let railQueued = false;
new MutationObserver(() => { if (railQueued) return; railQueued = true; setTimeout(() => { railQueued = false; placeRail(); }, 400); })
  .observe(document, { childList: true, subtree: true }); // the page has no <html> yet when this runs
ipcRenderer.invoke('aria:get-settings').then(applyWrapperSettings).catch(() => {});
ipcRenderer.on('aria:settings-changed', (_e, s) => {
  applyWrapperSettings(s);
  if (state.open && currentTab() === 'settings') renderSettings();
});
ipcRenderer.on('aria:welcome', () => window.__ariaWelcome());

// Slide the drawer in or out. Opening eases out fast; closing accelerates away.
function setOpen(open) {
  if (!host) build();
  state.open = open;
  const rm = reducedMotion();
  if (open) {
    host.style.transition = rm ? 'none'
      : 'transform .32s cubic-bezier(.22,1,.36,1),opacity .2s ease,visibility 0s';
    host.style.visibility = 'visible';
    host.style.pointerEvents = 'auto';
    host.style.transform = 'none';
    host.style.opacity = '1';
    renderStats(); render(currentTab(), true); drawSpark();
    requestAnimationFrame(moveIndicator);
  } else {
    if (host.matches(':focus-within')) document.activeElement?.blur?.();
    host.style.transition = rm ? 'none'
      : 'transform .2s cubic-bezier(.4,0,1,1),opacity .2s ease,visibility 0s linear .2s';
    host.style.transform = 'translateX(104%)';
    host.style.opacity = '0';
    host.style.visibility = 'hidden';
    host.style.pointerEvents = 'none';
  }
  placeDock();
}

function moveIndicator() {
  const ind = root?.getElementById('ind');
  const tab = root?.querySelector('.tab.on');
  if (!ind || !tab) return;
  ind.style.opacity = '1';
  ind.style.width = tab.offsetWidth + 'px';
  ind.style.height = tab.offsetHeight + 'px';
  ind.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
}

let updHideTimer = null;
function showUpdBar(html) {
  const wrap = root.getElementById('updbarwrap');
  root.getElementById('updbar').innerHTML = html;
  wrap.classList.add('show');
  clearTimeout(updHideTimer);
}

async function checkUpdates(manual) {
  const ver = root?.getElementById('ver');
  const btn = root?.getElementById('upd');
  if (!ver) return;
  if (manual && btn) btn.classList.add('busy');
  let r;
  try { r = await ipcRenderer.invoke('aria:check-updates'); } catch { r = { error: true, current: '' }; }
  if (btn) btn.classList.remove('busy');
  if (r.current) ver.textContent = 'Aria Desktop v' + r.current;
  if (r.newer) {
    showUpdBar(`<span style="color:var(--accent);font-weight:600">v${esc(r.latest)} is available</span><button class="btn primary" id="upd-dl">Update</button>`);
    root.getElementById('upd-dl').addEventListener('click', () => ipcRenderer.send('aria:open-updater'));
  } else if (manual) {
    showUpdBar(r.error
      ? '<span class="bad">Couldn\'t check for updates. Are you offline?</span>'
      : `<span class="ok">You're up to date (v${esc(r.current)}).</span>`);
    updHideTimer = setTimeout(() => root.getElementById('updbarwrap').classList.remove('show'), 5000);
  }
}

function switchTab(name) {
  if (!host) build();
  const changed = currentTab() !== name;
  root.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === name));
  if (!state.open) setOpen(true);
  else render(name, changed);
  root.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  requestAnimationFrame(moveIndicator);
}
const currentTab = () => root?.querySelector('.tab.on')?.dataset.tab || 'activity';

function cycleAccent() {
  const colors = ['#b8f5d0', '#f7a8c4', '#8ecbff', '#ffd479', '#c4a8ff'];
  const next = colors[(colors.indexOf(state.accent) + 1) % colors.length];
  applyAccent(next);
  ipcRenderer.invoke('aria:set-setting', 'accent', next); // shared with Aria Settings
}

function renderStats() {
  if (!statsEl) return;
  const mins = Math.max(1, Math.round((Date.now() - state.sessionStart) / 60000));
  const tps = state.streaming && state.turnStart
    ? Math.round((state.streamChars / 4) / Math.max(1, (Date.now() - state.turnStart) / 1000)) : 0;
  const tele = state.net.filter(e => TELEMETRY.test(e.path)).length;
  const fails = state.net.filter(e => !TELEMETRY.test(e.path) && (e.status >= 400 || e.status === 0)).length;
  const cells = [
    [state.turns, 'Turns', 1],
    ['~' + state.estTokensOut.toLocaleString(), 'Est. tokens', 1],
    [state.streaming ? tps + '/s' : '—', 'Speed'],
    [(state.net.length - tele).toLocaleString(), 'Requests'],
    [fails, 'Failed'],
    [mins < 60 ? mins + 'm' : Math.floor(mins / 60) + 'h ' + (mins % 60) + 'm', 'Session'],
  ];
  if (!statsEl.children.length) {
    statsEl.innerHTML = cells.map(([, l, hl]) => `<div class="stat${hl ? ' hl' : ''}"><span>${l}</span><b></b></div>`).join('');
  }
  // Update values in place; a changed value gets a short bump.
  cells.forEach(([v], i) => {
    const b = statsEl.children[i].querySelector('b');
    const s = String(v);
    if (b.textContent === s) return;
    const first = b.textContent === '';
    b.textContent = s;
    if (i === 4) b.className = fails ? 'bad' : '';
    if (first || i === 2 || i === 3) return; // fast-moving counters stay calm
    b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
  });
  root.querySelector('.panel')?.classList.toggle('isLive', state.streaming);
  const na = root.getElementById('n-activity'), nt = root.getElementById('n-timeline');
  if (na) na.textContent = state.net.length ? (state.net.length - (state.hideTelemetry ? tele : 0)) : '';
  if (nt) nt.textContent = state.timeline.length || '';
}

function drawSpark() {
  const c = root?.getElementById('spark');
  if (!c) return;
  const pts = state.net.filter(e => e.ms != null && !TELEMETRY.test(e.path)).slice(-60);
  const empty = root.getElementById('sp-empty'), lat = root.getElementById('lat');
  c.style.display = pts.length < 2 ? 'none' : 'block';
  empty.style.display = pts.length < 2 ? 'flex' : 'none';
  if (pts.length) {
    const avg = Math.round(pts.reduce((a, p) => a + p.ms, 0) / pts.length);
    lat.textContent = `${pts[pts.length - 1].ms}ms · avg ${avg}ms`;
  } else lat.textContent = '—';
  if (pts.length < 2) return;
  // Match the canvas to its CSS size so the line stays crisp.
  const dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight;
  if (!W) return;
  if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const max = Math.max(...pts.map(p => p.ms), 100);
  const xy = pts.map((p, i) => [3 + (i / (pts.length - 1)) * (W - 6), H - 3 - (p.ms / max) * (H - 8)]);
  ctx.beginPath();
  xy.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.lineJoin = 'round';
  ctx.strokeStyle = state.accent; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.lineTo(W - 3, H); ctx.lineTo(3, H); ctx.closePath();
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, state.accent + '40'); g.addColorStop(1, state.accent + '00');
  ctx.fillStyle = g; ctx.fill();
  const avgMs = pts.reduce((a, p) => a + p.ms, 0) / pts.length, ay = H - 3 - (avgMs / max) * (H - 8);
  ctx.save(); ctx.setLineDash([3, 4]); ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(3, ay); ctx.lineTo(W - 3, ay); ctx.stroke(); ctx.restore();
  const [lx, ly] = xy[xy.length - 1];
  ctx.beginPath(); ctx.arc(lx, ly, 2.6, 0, Math.PI * 2); ctx.fillStyle = state.accent; ctx.fill();
}

// Log rows: each event gets a monotonic id, so a re-render can tell which rows
// are new (animate those) and which collapsed rows grew (bump the badge).
let seq = 0;
const seen = { activity: 0, timeline: 0 };
let prevCounts = new Map();
let renderQueued = false;
function scheduleRender(tab) {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; if (currentTab() === tab) render(tab); });
}

function render(tab, swap) {
  if (!bodyEl) return;
  const logTab = tab === 'activity' || tab === 'timeline';
  root.getElementById('tools').style.display = logTab ? 'flex' : 'none';
  if (logTab) {
    root.getElementById('filter').placeholder = tab === 'activity' ? 'Filter requests…' : 'Filter events…';
    root.getElementById('errs').style.display = root.getElementById('telemetry').style.display = tab === 'activity' ? '' : 'none';
  }
  // Tab switch: content rises in. Live log updates animate only new rows.
  bodyEl.classList.remove('swap');
  if (swap) { void bodyEl.offsetWidth; bodyEl.classList.add('swap'); bodyEl.scrollTop = 0; }
  if (tab === 'activity' || tab === 'timeline') return renderLog(tab, swap);
  if (tab === 'notes') {
    bodyEl.innerHTML = '<textarea id="pad" placeholder="Jot anything here. Notes are saved on this PC and never sent to Muse."></textarea>';
    const pad = root.getElementById('pad');
    pad.value = localStorage.getItem('aria-scratchpad') || '';
    pad.addEventListener('input', () => localStorage.setItem('aria-scratchpad', pad.value));
    return;
  }
  if (tab === 'keys') {
    const groups = [
      ['Anywhere in Windows', [['Ctrl+Shift+A', 'Show or hide Aria'], ['Alt+Space', 'Quick chat'], ['Ctrl+Shift+S', 'Screenshot to chat'],
        ['Ctrl+Shift+M', 'Mini panel'], ['Ctrl+Shift+Q', 'Paste clipboard into chat'], ['Ctrl+Shift+P', 'Always on top']]],
      ['Inside Aria', [['Ctrl+Shift+T', 'Inspector'], ['Ctrl+Shift+K', 'Command palette'], ['Ctrl+,', 'Aria Settings'],
        ['Ctrl+/', 'Shortcut cheat sheet'], ['Ctrl+F', 'Find in page'], ['Ctrl+=', 'Zoom in'], ['Ctrl+-', 'Zoom out'], ['Ctrl+0', 'Reset zoom'], ['Esc', 'Close Inspector']]],
    ];
    const kb = (k) => `<span class="kb">${k.split(/\+(?=.)/).map(p => `<kbd>${esc(p)}</kbd>`).join('')}</span>`;
    bodyEl.innerHTML = groups.map(([g, rows]) => `<div class="sec">${g}</div>` + rows.map(([k, d]) => `<div class="key"><span>${d}</span>${kb(k)}</div>`).join('')).join('');
    return;
  }
  if (tab === 'prompts') return renderPrompts();
  if (tab === 'settings') return renderSettings();
}

function renderLog(tab, swap) {
  const nearBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 40;
  const since = swap ? Infinity : seen[tab];
  let maxId = seen[tab];
  if (tab === 'timeline') {
    const rows = state.timeline.filter(e => !state.filter || e.text.toLowerCase().includes(state.filter));
    bodyEl.innerHTML = rows.length
      ? rows.slice(-150).map(e => {
          maxId = Math.max(maxId, e.id);
          const kind = /finished/i.test(e.text) ? ' done' : /sent/i.test(e.text) ? ' sent' : '';
          return `<div class="tl${kind}${e.id > since ? ' new' : ''}"><div><span>${esc(e.text)}</span><time>${fmtTime(e.t)}</time></div></div>`;
        }).join('')
      : (state.filter ? `<div class="empty">${IC.search}<b>No matching events</b><span>Nothing in the timeline matches “${esc(state.filter)}”.</span></div>`
        : `<div class="empty">${IC.list}<b>No events yet</b><span>Send Aria a message. Each turn, and how long it took, shows up here.</span></div>`);
  } else {
    let rows = state.net.filter(e =>
      (!state.hideTelemetry || !TELEMETRY.test(e.path)) &&
      (!state.onlyErrors || e.status >= 400 || e.status === 0) &&
      (!state.filter || (e.method + e.host + e.path).toLowerCase().includes(state.filter)));
    // Collapse consecutive repeats.
    const collapsed = [];
    for (const e of rows) {
      const last = collapsed[collapsed.length - 1];
      if (last && last.method === e.method && last.path === e.path && last.status === e.status) { last.count++; last.t = e.t; last.ms = e.ms; last.lastId = e.id; }
      else collapsed.push({ ...e, count: 1, lastId: e.id });
    }
    const counts = new Map();
    bodyEl.innerHTML = collapsed.length
      ? collapsed.slice(-180).map(e => {
          maxId = Math.max(maxId, e.lastId);
          counts.set(e.id, e.count);
          const grew = !swap && prevCounts.has(e.id) && prevCounts.get(e.id) < e.count;
          const cls = e.status >= 400 || e.status === 0 ? 'bad' : e.status >= 300 ? 'warn' : 'ok';
          const path = e.path || '/';
          const short = path.length > 1 ? path.replace(/\?.*$/, '') : path;
          const open = state.expanded.has(e.id) ? ' open' : '';
          return `<div class="req${open}${e.id > since ? ' new' : ''}" data-id="${e.id}" title="${esc(e.host + path)}">`
            + `<span class="st ${cls}">${e.status || 'ERR'}</span><span class="m">${esc(e.method)}</span><span class="p">${esc(short)}</span>`
            + `<span class="ms${e.ms > 1500 ? ' slow' : ''}">${e.count > 1 ? `<span class="count${grew ? ' bump' : ''}">×${e.count}</span>` : ''}${e.ms != null ? e.ms + 'ms' : ''}</span></div>`
            + `<div class="det"><b>URL</b>${esc(e.host + path)}<br><b>Status</b>${e.status || 'network error'}<br><b>Time</b>${e.ms != null ? e.ms + ' ms' : '—'}<br><b>When</b>${fmtTime(e.t)}${e.count > 1 ? `<br><b>Repeats</b>${e.count}×` : ''}</div>`;
        }).join('')
      : (state.filter || state.onlyErrors
        ? `<div class="empty">${IC.search}<b>Nothing matches</b><span>${state.onlyErrors ? 'No failed requests so far. Good news.' : `No requests match “${esc(state.filter)}”.`}</span></div>`
        : `<div class="empty">${IC.pulse}<b>Listening for activity</b><span>Requests Muse makes while you chat appear here.${state.hideTelemetry ? ' Telemetry is hidden.' : ''}</span></div>`);
    prevCounts = counts;
  }
  seen[tab] = maxId;
  // Follow new output only if the user hasn't scrolled up to read.
  if (swap || nearBottom) bodyEl.scrollTop = bodyEl.scrollHeight;
}

async function renderSettings() {
  const s = await ipcRenderer.invoke('aria:get-settings');
  if (currentTab() !== 'settings') return; // user switched tabs while we waited
  const row = (key, label, desc) => `
    <label class="sw"><div><b>${label}</b><small>${desc}</small></div><input type="checkbox" data-set="${key}" ${s[key] ? 'checked' : ''}></label>`;
  bodyEl.innerHTML = `
    <div class="card">
      <b>Aria Desktop v${esc(s.version)}</b>
      <p>These settings change only this app, are stored on this PC, and never touch your Muse account. The full list is in Aria Settings.</p>
      <div class="btns"><button class="btn primary" id="set-open-app">Open Aria Settings</button><button class="btn" id="set-welcome">Replay tour</button></div>
    </div>
    <div class="sec">Quick toggles</div>
    ${row('alwaysOnTop', 'Always on top', 'Keep Aria above other windows')}
    ${row('floatingButton', 'Floating button', 'A button on your desktop that opens Aria')}
    ${row('showDock', 'Aria button in Muse', 'The round button in the bottom-right corner')}
    ${row('sidebarButton', 'Aria Settings in the sidebar', 'An Aria Settings button at the bottom of Muse\'s left sidebar')}
    ${row('keepAwake', 'Keep screen awake', 'Stop the display sleeping during long replies')}
    ${row('notifyTurnDone', 'Reply notifications', 'Notify when a reply finishes while Aria is hidden')}
    ${row('reduceMotion', 'Reduce motion', 'Turn off animations in Aria\'s own screens')}
    <div class="card" style="margin-top:14px">
      <b>Muse's own settings</b>
      <p>Your account, connectors, usage and Aria's personality live in Muse, at the bottom of its left sidebar.</p>
      <button class="btn" id="set-open-muse">Close Inspector to reach them</button>
    </div>`;
  bodyEl.querySelectorAll('[data-set]').forEach(cb => cb.addEventListener('change', async () => {
    await ipcRenderer.invoke('aria:set-setting', cb.dataset.set, cb.checked);
  }));
  root.getElementById('set-open-app').addEventListener('click', () => ipcRenderer.send('aria:open-settings'));
  root.getElementById('set-welcome').addEventListener('click', () => window.__ariaWelcome());
  root.getElementById('set-open-muse').addEventListener('click', () => setOpen(false));
}

function getSnippets() {
  try { return JSON.parse(localStorage.getItem('aria-snippets') || '[]'); } catch { return []; }
}
function renderPrompts() {
  const snips = getSnippets();
  bodyEl.innerHTML = `
    <div class="sec">Saved prompts · click to insert</div>
    ${snips.map((s, i) => `<div class="snippet" data-i="${i}" title="Insert into the chat box"><span class="del" data-del="${i}" title="Delete">✕</span><b>${esc(s.title)}</b><span>${esc(s.text.slice(0, 200))}</span></div>`).join('') || `<div class="empty" style="padding:22px 10px">${IC.list}<b>No saved prompts</b><span>Save prompts you reuse, then drop them into the chat in one click.</span></div>`}
    <div class="sec">New prompt</div>
    <div style="display:grid;gap:6px">
      <input id="snip-title" class="field" placeholder="Title">
      <textarea id="snip-text" placeholder="Prompt text…" style="height:80px"></textarea>
      <div><button class="btn primary" id="snip-add">Save prompt</button></div>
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
  state.timeline.push({ t: now, text, id: ++seq });
  if (state.timeline.length > 1500) state.timeline.splice(0, state.timeline.length - 1500);
  if (state.open && currentTab() === 'timeline' && !state.paused) scheduleRender('timeline');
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
  if (paletteEl) return closePalette();
  const accent = state.accent;
  paletteEl = document.createElement('div');
  paletteEl.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
  const sr = paletteEl.attachShadow({ mode: 'open' });
  sr.innerHTML = `<style>
    *{box-sizing:border-box;font-family:Consolas,'Cascadia Code',monospace}
    .bg{position:fixed;inset:0;background:rgba(4,6,8,.5);backdrop-filter:blur(6px);display:flex;justify-content:center;padding-top:12vh;opacity:0;transition:opacity .2s ease}
    .box{width:480px;max-width:92vw;height:fit-content;background:#171a1f;border:1px solid #333943;border-radius:14px;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,.6);transform:translateY(-8px) scale(.97);opacity:0;transition:transform .28s cubic-bezier(.22,1,.36,1),opacity .2s ease}
    .open .bg{opacity:1}.open .box{transform:none;opacity:1}
    .closing .bg{transition-duration:.14s}.closing .box{transition:transform .14s cubic-bezier(.4,0,1,1),opacity .14s ease;transform:scale(.98)}
    input{width:100%;background:#101216;color:#fff;border:none;border-bottom:1px solid #22262e;outline:none;padding:14px 16px;font-size:14px;font-family:inherit}
    .list{padding:6px;max-height:50vh;overflow:auto}
    .item{position:relative;padding:9px 12px;color:#aeb6c0;cursor:pointer;font-size:13px;border-radius:8px;transition:background .14s ease,color .14s ease,padding-left .2s cubic-bezier(.22,1,.36,1);animation:in .24s cubic-bezier(.22,1,.36,1) both}
    .item::before{content:'';position:absolute;left:4px;top:50%;width:3px;height:14px;margin-top:-7px;border-radius:2px;background:${accent};transform:scaleY(0);transition:transform .2s cubic-bezier(.22,1,.36,1)}
    .item.sel{background:#22262e;color:#fff;padding-left:16px}.item.sel::before{transform:scaleY(1)}
    .empty{padding:12px;color:#6b7380;font-size:13px}
    .hint{padding:8px 14px;border-top:1px solid #22262e;color:#5f6873;font-size:11px}
    kbd{background:#22262e;border:1px solid #333943;border-radius:4px;padding:0 4px}
    @keyframes in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
    @media (prefers-reduced-motion:reduce){*{transition-duration:.01ms!important;animation:none!important}}
  </style>
  <div class="wrap"><div class="bg"><div class="box">
    <input placeholder="Type a command…"><div class="list"></div>
    <div class="hint"><kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to run · <kbd>Esc</kbd> to close</div>
  </div></div></div>`;
  document.documentElement.appendChild(paletteEl);
  const wrap = sr.querySelector('.wrap');
  const input = sr.querySelector('input');
  const list = sr.querySelector('.list');
  let sel = 0, items = [];
  const select = (i) => {
    if (!items.length) return;
    sel = (i + items.length) % items.length;
    items.forEach((d, j) => d.classList.toggle('sel', j === sel));
    items[sel].scrollIntoView({ block: 'nearest' });
  };
  const run = (d) => { const fn = ACTIONS[+d.dataset.i][1]; closePalette(); fn(); };
  const draw = () => {
    const q = input.value.toLowerCase();
    const matches = ACTIONS.map((a, i) => [a[0], i]).filter(([n]) => n.toLowerCase().includes(q));
    list.innerHTML = matches.length
      ? matches.map(([n, i], k) => `<div class="item" data-i="${i}" style="animation-delay:${Math.min(k, 8) * 18}ms">${esc(n)}</div>`).join('')
      : '<div class="empty">No matching command</div>';
    items = [...list.querySelectorAll('.item')];
    items.forEach((d, j) => {
      d.addEventListener('mousemove', () => { if (sel !== j) select(j); });
      d.addEventListener('click', () => run(d));
    });
    select(0);
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePalette();
    else if (e.key === 'ArrowDown') { e.preventDefault(); select(sel + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(sel - 1); }
    else if (e.key === 'Enter' && items[sel]) run(items[sel]);
  });
  sr.querySelector('.bg').addEventListener('click', (e) => { if (e.target === e.currentTarget) closePalette(); });
  draw();
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('open')));
  input.focus();
}
function closePalette() {
  const el = paletteEl;
  if (!el) return;
  paletteEl = null;
  const wrap = el.shadowRoot.querySelector('.wrap');
  wrap.classList.add('closing');
  wrap.classList.remove('open');
  setTimeout(() => el.remove(), reducedMotion() ? 0 : 160);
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
  ev.id = ++seq;
  state.net.push(ev);
  if (state.net.length > 1500) state.net.splice(0, state.net.length - 1500);
  if (state.open && currentTab() === 'activity' && !state.paused) scheduleRender('activity');
});
// Aria asks before freeing this page in the tray: has the chat text grown lately?
// A reply coming in only ever adds text; Muse's rotating home page cards don't add any.
let textMax = 0, grewAt = Date.now();
ipcRenderer.on('aria:idle-query', () => {
  const n = ((document.querySelector('main') || document.body || {}).innerText || '').length;
  if (n > textMax + 10) { textMax = n; grewAt = Date.now(); }
  ipcRenderer.send('aria:idle-reply', { quietMs: Date.now() - grewAt, streaming: !!state.streaming });
});
ipcRenderer.on('aria:toggle-inspector', () => {
  if (!host) build();
  setOpen(!state.open);
});
ipcRenderer.on('aria:palette', togglePalette);
ipcRenderer.on('aria:insert-text', (_e, text) => insertText(text));

// The one-time setup message (and update notes) for Aria, sent only because the user ticked
// "Teach Aria about this app". Never sends if the user has their own text in the box.
ipcRenderer.on('aria:auto-send', async (_e, d) => {
  if (!d || typeof d.id !== 'string' || typeof d.text !== 'string') return;
  const reply = (ok, reason) => ipcRenderer.send('aria:auto-send-result', d.id, { ok, reason });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  if (window.top !== window || location.protocol !== 'https:' || !/(^|\.)muse\.ai$/i.test(location.hostname)) return reply(false, 'not-muse');
  if (!navigator.onLine) return reply(false, 'offline');
  let el = null;
  for (let i = 0; i < 120 && !(el = composerInput()); i++) await wait(500); // up to a minute, e.g. while signing in
  if (!el) return reply(false, 'no-composer');
  const read = () => (el.tagName === 'TEXTAREA' ? el.value : el.innerText || '').trim();
  if (read()) return reply(false, 'draft');
  insertText(d.text);
  await wait(500);
  if (!read()) return reply(false, 'insert-failed');
  const scope = el.closest('form') || el.closest('[data-hatch-composer-chrome]') || el.parentElement;
  const findSend = () => [...scope.querySelectorAll('button')].find((b) => b.type === 'submit' || /send/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.dataset.testid || '') + ' ' + (b.title || '')));
  let btn = null;
  for (let i = 0; i < 20; i++) { btn = findSend(); if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') break; await wait(250); }
  if (btn && !btn.disabled) btn.click();
  else { el.focus(); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })); }
  for (let i = 0; i < 20; i++) { await wait(250); if (!read()) return reply(true, 'sent'); }
  // Didn't go: take the text back out so the user isn't left with it half-sent.
  el.focus();
  if (el.tagName === 'TEXTAREA') { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ''); el.dispatchEvent(new Event('input', { bubbles: true })); }
  else { document.execCommand('selectAll'); document.execCommand('delete'); }
  reply(false, 'send-failed');
});

// ---- Attaching files to the message box ----
// Muse takes attachments the way a browser pastes them, so Aria hands files over as
// a paste into the message box (or its file picker if the paste isn't taken).
let attaching = false;
function composerInput() {
  return document.querySelector('[data-hatch-composer-chrome] textarea, [data-hatch-composer-chrome] [contenteditable="true"]')
    || document.querySelector('textarea, [contenteditable="true"]');
}
function attachFiles(list) {
  const el = composerInput();
  if (!el || !Array.isArray(list) || !list.length) return false;
  const dt = new DataTransfer();
  for (const f of list) dt.items.add(new File([f.bytes], f.name, { type: f.type, lastModified: Date.now() }));
  el.focus();
  attaching = true;
  let taken = false;
  try {
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    taken = ev.defaultPrevented;
  } finally { attaching = false; }
  if (!taken) {
    const scope = el.closest('form') || el.closest('[data-hatch-composer-chrome]') || document;
    const input = scope.querySelector('input[type="file"]') || document.querySelector('input[type="file"]');
    if (input) { input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true })); }
  }
  return true;
}
ipcRenderer.on('aria:attach', (_e, files) => {
  if (!attachFiles(files)) insertText((files || []).map((f) => f.name).join('\n'));
});
// Ctrl+V with files copied in Explorer: the page only sees their file:// links, so
// Muse would paste the names. Swap in the real files.
document.addEventListener('paste', (e) => {
  if (attaching || !e.isTrusted) return;
  const cd = e.clipboardData;
  if (!cd || cd.files.length || !cd.types.includes('text/uri-list')) return;
  if (!/^file:/im.test(cd.getData('text/uri-list'))) return;
  if (!(e.target instanceof Element) || !e.target.closest('textarea, [contenteditable="true"]')) return;
  const plain = cd.getData('text/plain');
  e.preventDefault();
  e.stopImmediatePropagation();
  ipcRenderer.invoke('aria:clipboard-files').then((files) => {
    if (!(files && files.length && attachFiles(files)) && plain) insertText(plain);
  }).catch(() => { if (plain) insertText(plain); });
}, true);

window.addEventListener('DOMContentLoaded', observe);
if (document.readyState !== 'loading') observe();




// ---- In-page Aria button + keyboard-shortcut sheet ----
// A small Aria button in the corner of the Muse page (after onboarding) that
// opens our own menu, so nothing depends on remembering a key combination.
const SHORTCUTS = [
  ['Anywhere on your PC', [
    [['Ctrl', 'Shift', 'A'], 'Show or hide Aria'],
    [['Alt', 'Space'], 'Quick chat over any app'],
    [['Ctrl', 'Shift', 'S'], 'Screenshot to chat'],
    [['Ctrl', 'Shift', 'Q'], 'Paste clipboard into chat'],
    [['Ctrl', 'Shift', 'M'], 'Mini panel'],
    [['Ctrl', 'Shift', 'P'], 'Always on top'],
  ]],
  ['Inside Aria', [
    [['Ctrl', 'Shift', 'K'], 'Command palette'],
    [['Ctrl', 'Shift', 'T'], 'Inspector'],
    [['Ctrl', ','], 'Aria Settings'],
    [['Ctrl', '/'], 'This shortcut list'],
    [['Ctrl', '+ / − / 0'], 'Zoom in, out, reset'],
    [['Ctrl', 'F'], 'Find in page'],
  ]],
];
const kbdHtml = (keys) => keys.map((k) => `<kbd>${k}</kbd>`).join('');
const SVG = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

let dockHost = null, dockRoot = null, dockEnabled = true, dockWanted = false;
function buildDock() {
  if (dockHost || window.top !== window || location.protocol !== 'https:' || !document.body) return;
  dockHost = document.createElement('div');
  dockHost.id = 'aria-dock-host';
  dockHost.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483645;transition:right .32s cubic-bezier(.22,1,.36,1)';
  dockRoot = dockHost.attachShadow({ mode: 'open' });
  const items = [
    ['settings', SVG('<circle cx="12" cy="12" r="3"/><path d="M12 1v3M12 20v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M1 12h3M20 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'), 'Aria Settings', ['Ctrl', ',']],
    ['inspector', SVG('<path d="M3 12h4l3-8 4 16 3-8h4"/>'), 'Inspector', ['Ctrl', 'Shift', 'T']],
    ['palette', SVG('<path d="m21 21-4.3-4.3"/><circle cx="11" cy="11" r="7"/>'), 'Command palette', ['Ctrl', 'Shift', 'K']],
    ['shot', SVG('<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3"/>'), 'Screenshot to chat', ['Ctrl', 'Shift', 'S']],
    ['keys', SVG('<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>'), 'Keyboard shortcuts', ['Ctrl', '/']],
  ];
  dockRoot.innerHTML = `<style>
    *{box-sizing:border-box;margin:0}
    :host{--a:${state.accent};--ease:cubic-bezier(.22,1,.36,1);font:13px/1.4 -apple-system,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:#eef1f4}
    .wrap{position:relative;opacity:0;transform:translateY(12px) scale(.8);transition:opacity .3s ease,transform .5s cubic-bezier(.34,1.56,.64,1);pointer-events:none}
    .wrap.show{opacity:1;transform:none;pointer-events:auto}
    .fab{width:44px;height:44px;border-radius:14px;border:1px solid rgba(255,255,255,.1);background:rgba(18,21,27,.86);backdrop-filter:blur(12px);display:grid;place-items:center;cursor:pointer;padding:0;
      box-shadow:0 8px 24px rgba(0,0,0,.45);transition:transform .25s var(--ease),border-color .2s,box-shadow .25s}
    .fab img{width:30px;height:30px;transition:transform .35s cubic-bezier(.34,1.56,.64,1)}
    .fab:hover{transform:translateY(-2px);border-color:color-mix(in srgb,var(--a) 45%,transparent);box-shadow:0 10px 28px rgba(0,0,0,.5),0 0 0 4px color-mix(in srgb,var(--a) 12%,transparent)}
    .fab:hover img{transform:rotate(-8deg) scale(1.06)}
    .fab:active{transform:scale(.94)}
    .open .fab{border-color:color-mix(in srgb,var(--a) 55%,transparent)}
    .tip{position:absolute;right:54px;top:50%;transform:translate(6px,-50%);white-space:nowrap;background:rgba(18,21,27,.92);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:4px 10px;color:#dfe4ea;font-size:12px;opacity:0;pointer-events:none;transition:opacity .2s,transform .25s var(--ease)}
    .fab:hover+.tip{opacity:1;transform:translate(0,-50%)}
    .open .tip{display:none}
    .menu{position:absolute;right:0;bottom:54px;width:310px;padding:6px;border-radius:14px;background:linear-gradient(180deg,rgba(28,32,40,.96),rgba(17,19,24,.97));backdrop-filter:blur(16px);
      border:1px solid rgba(255,255,255,.09);box-shadow:inset 0 1px 0 rgba(255,255,255,.06),0 24px 50px -10px rgba(0,0,0,.7);
      transform-origin:bottom right;transform:translateY(8px) scale(.94);opacity:0;pointer-events:none;transition:transform .3s var(--ease),opacity .18s ease}
    .open .menu{transform:none;opacity:1;pointer-events:auto}
    .head{display:flex;align-items:center;gap:8px;padding:8px 10px 10px;border-bottom:1px solid rgba(255,255,255,.06);margin-bottom:4px;font-weight:650}
    .head img{width:18px;height:18px}.head span{margin-left:auto;font:500 11px ui-monospace,Consolas,monospace;color:#6f7884}
    .item{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-radius:9px;background:none;color:#cfd5dc;cursor:pointer;font:inherit;text-align:left;white-space:nowrap;
      transition:background .15s,color .15s;opacity:0;transform:translateY(4px)}
    .open .item{animation:in .35s var(--ease) forwards}
    @keyframes in{to{opacity:1;transform:none}}
    .item:hover,.item:focus-visible{background:rgba(255,255,255,.07);color:#fff;outline:none}
    .item svg{width:16px;height:16px;flex:none;color:var(--a)}
    .item .k{margin-left:auto;display:flex;gap:3px}
    kbd{font:500 10.5px ui-monospace,'Cascadia Code',Consolas,monospace;color:#9aa3af;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);border-bottom-width:2px;border-radius:5px;padding:0 5px;line-height:16px}
    .rm *{animation:none!important;transition:none!important}.rm .item{opacity:1;transform:none}
    @media (prefers-reduced-motion:reduce){*{animation:none!important;transition-duration:.01ms!important}.item{opacity:1;transform:none}}
  </style>
  <div class="wrap" id="w">
    <div class="menu" role="menu">
      <div class="head"><img src="${ARIA_ICON}" alt="">Aria Desktop<span id="dv"></span></div>
      ${items.map(([id, ic, label, keys], i) => `<button class="item" role="menuitem" data-act="${id}" style="animation-delay:${0.03 + i * 0.03}s">${ic}${label}<span class="k">${kbdHtml(keys)}</span></button>`).join('')}
    </div>
    <button class="fab" id="fab" aria-label="Aria Desktop menu" aria-haspopup="menu"><img src="${ARIA_ICON}" alt=""></button>
    <div class="tip">Aria Desktop</div>
  </div>`;
  document.documentElement.appendChild(dockHost);
  const w = dockRoot.getElementById('w');
  const setMenu = (open) => w.classList.toggle('open', open);
  dockRoot.getElementById('fab').addEventListener('click', (e) => { e.stopPropagation(); setMenu(!w.classList.contains('open')); });
  dockRoot.querySelectorAll('.item').forEach((b) => b.addEventListener('click', () => {
    setMenu(false);
    const act = b.dataset.act;
    if (act === 'settings') ipcRenderer.send('aria:open-settings');
    else if (act === 'inspector') setOpen(!state.open);
    else if (act === 'palette') togglePalette();
    else if (act === 'shot') ipcRenderer.send('aria:screenshot');
    else if (act === 'keys') showShortcuts();
  }));
  document.addEventListener('click', (e) => { if (!e.composedPath().includes(dockHost)) setMenu(false); }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setMenu(false); });
  ipcRenderer.invoke('aria:get-settings').then((s) => { dockRoot.getElementById('dv').textContent = 'v' + s.version; }).catch(() => {});
  placeDock();
}
function placeDock() { if (dockHost) dockHost.style.right = state.open ? (state.width + 18) + 'px' : '18px'; }
function updateDock() {
  const show = dockEnabled && dockWanted && !document.getElementById('aria-welcome-host');
  if (show) buildDock();
  if (!dockRoot) return;
  dockRoot.host.style.setProperty('--a', state.accent);
  dockRoot.getElementById('w').classList.toggle('rm', !!state.reduceMotion);
  requestAnimationFrame(() => dockRoot.getElementById('w').classList.toggle('show', show));
}
function revealDock() { dockWanted = true; updateDock(); }

let sheetEl = null;
function showShortcuts() {
  if (sheetEl) return closeShortcuts();
  sheetEl = document.createElement('div');
  sheetEl.style.cssText = 'position:fixed;inset:0;z-index:2147483647';
  const sr = sheetEl.attachShadow({ mode: 'open' });
  sr.innerHTML = `<style>
    *{box-sizing:border-box;margin:0}
    :host{--a:${state.accent};font:14px/1.5 -apple-system,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:#eef1f4}
    .bg{position:fixed;inset:0;display:grid;place-items:center;padding:24px;background:rgba(5,7,10,.55);backdrop-filter:blur(10px);opacity:0;transition:opacity .25s ease}
    .card{width:min(720px,100%);max-height:calc(100vh - 48px);overflow:auto;scrollbar-width:none;padding:26px 28px 22px;border-radius:18px;background:linear-gradient(180deg,rgba(28,32,40,.96),rgba(15,17,22,.97));
      border:1px solid rgba(255,255,255,.09);box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 40px 80px -20px rgba(0,0,0,.85);transform:translateY(10px) scale(.97);transition:transform .4s cubic-bezier(.16,1,.3,1)}
    .on .bg{opacity:1}.on .card{transform:none}
    .top{display:flex;align-items:center;gap:10px;margin-bottom:18px}
    .top img{width:24px;height:24px}.top h2{font-size:18px;letter-spacing:-.01em}
    .top button{margin-left:auto;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.1);color:#cfd5dc;border-radius:8px;padding:4px 10px;cursor:pointer;font:inherit;font-size:12px}
    .cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 28px}
    h3{font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--a);margin-bottom:8px}
    .row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid rgba(255,255,255,.06);color:#cfd5dc;font-size:13.5px}
    .k{display:flex;gap:4px;flex:none}
    kbd{font:600 11.5px ui-monospace,'Cascadia Code',Consolas,monospace;color:#e6eaef;background:linear-gradient(#2a3038,#1d2228);border:1px solid rgba(255,255,255,.12);border-bottom-width:3px;border-radius:6px;padding:1px 7px;line-height:17px}
    .foot{margin-top:16px;color:#7a8391;font-size:12.5px}
    @media (max-width:620px){.cols{grid-template-columns:1fr}}
    @media (prefers-reduced-motion:reduce){*{transition:none!important}}
  </style>
  <div class="w"><div class="bg" id="bg"><div class="card" role="dialog" aria-label="Keyboard shortcuts">
    <div class="top"><img src="${ARIA_ICON}" alt=""><h2>Keyboard shortcuts</h2><button id="x">Esc</button></div>
    <div class="cols">${SHORTCUTS.map(([g, rows]) => `<div><h3>${g}</h3>${rows.map(([k, l]) => `<div class="row"><span>${l}</span><span class="k">${kbdHtml(k)}</span></div>`).join('')}</div>`).join('')}</div>
    <p class="foot">Forget one? Click the Aria button in the bottom-right corner, or press <kbd>Ctrl</kbd> <kbd>/</kbd> to bring this list back.</p>
  </div></div></div>`;
  document.documentElement.appendChild(sheetEl);
  const w = sr.querySelector('.w');
  requestAnimationFrame(() => requestAnimationFrame(() => w.classList.add('on')));
  sr.getElementById('x').addEventListener('click', closeShortcuts);
  sr.getElementById('bg').addEventListener('click', (e) => { if (e.target.id === 'bg') closeShortcuts(); });
}
function closeShortcuts() {
  const el = sheetEl;
  if (!el) return;
  sheetEl = null;
  el.shadowRoot.querySelector('.w').classList.remove('on');
  setTimeout(() => el.remove(), reducedMotion() ? 0 : 250);
}
// Ctrl+/ (or ? outside a text field) opens the list; Esc closes it.
document.addEventListener('keydown', (e) => {
  if (sheetEl && e.key === 'Escape') { closeShortcuts(); e.preventDefault(); return; }
  const el = document.activeElement;
  const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
  if ((e.ctrlKey && e.key === '/') || (e.key === '?' && !typing && !e.ctrlKey && !e.altKey)) {
    e.preventDefault(); e.stopPropagation(); showShortcuts();
  }
}, true);

// ---- Welcome screen: first launch only (replay from Settings) ----
const ARIA_ICON = 'data:image/png;base64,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'; // generated from assets/logo.svg
// teach: first launch only, shows the "Teach Aria about this app" consent box on the last slide.
function showWelcome(version, update, teach) {
  if (document.getElementById('aria-welcome-host')) return;
  const accent = state.accent || '#b8f5d0';
  const rm = reducedMotion();
  const host2 = document.createElement('div');
  host2.id = 'aria-welcome-host';
  host2.style.cssText = 'position:fixed;inset:0;z-index:2147483646';
  const sr = host2.attachShadow({ mode: 'open' });
  const kb = (keys) => keys.map((k) => `<kbd>${k}</kbd>`).join('<span class="plus">+</span>');
  const SLIDES = [
    { id: 'hero', bg: 'a' },
    { id: 'summon', bg: 'b', eyebrow: 'Summon', title: 'Aria, one keystroke away.',
      body: 'Pop a quick-chat card over whatever you’re doing, or dock a slim always-on-top panel to the edge of your screen.',
      keys: [[['Alt', 'Space'], 'Quick chat'], [['Ctrl', 'Shift', 'M'], 'Mini panel'], [['Ctrl', 'Shift', 'S'], 'Screenshot to chat']] },
    { id: 'inspect', bg: 'c', eyebrow: 'Inspector', title: 'See Aria work, live.',
      body: 'A drawer that shows network calls, a status timeline, token estimates and stream speed, with telemetry filtered out.',
      keys: [[['Ctrl', 'Shift', 'T'], 'Open the Inspector']] },
    { id: 'palette', bg: 'd', eyebrow: 'Command palette', title: 'Every action, one search away.',
      body: 'Export a chat, toggle focus mode, open a snippet or the scratchpad. Type a few letters and press Enter.',
      keys: [[['Ctrl', 'Shift', 'K'], 'Command palette']] },
    { id: 'yours', bg: 'e', eyebrow: 'Aria Settings', title: 'Make it yours.',
      body: 'Its own settings window: start with Windows, start hidden, default zoom, notifications, accent colour and reduced motion.',
      keys: [[['Ctrl', ','], 'Aria Settings']] },
    { id: 'done', bg: 'a' },
  ];
  const AURORA = { a: ['#b8f5d0', '#8ecbff'], b: ['#8ecbff', '#c4a8ff'], c: ['#b8f5d0', '#ffd479'], d: ['#c4a8ff', '#f7a8c4'], e: ['#f7a8c4', '#8ecbff'] };
  const visual = {
    summon: `<div class="vis-desk"><div class="win w-back"><i></i><i></i><i></i></div>
      <div class="win w-chat"><div class="chat-top"><img src="${ARIA_ICON}" alt=""><b>Quick chat</b><span>Esc</span></div>
      <div class="bubble b-me">Summarise this page for me</div><div class="bubble b-ai"><span class="dots"><i></i><i></i><i></i></span></div>
      <div class="composer">Ask Aria…</div></div></div>`,
    inspect: `<div class="vis-panel"><div class="vp-head"><span class="dot"></span>Aria Inspector</div>
      <div class="vp-stats"><div><b>12</b>turns</div><div><b>~4.8k</b>tokens</div><div><b>41/s</b>stream</div></div>
      <svg class="vp-spark" viewBox="0 0 300 50" preserveAspectRatio="none"><path d="M0 40 L30 34 L60 38 L90 20 L120 28 L150 12 L180 24 L210 18 L240 30 L270 10 L300 16" /></svg>
      <div class="vp-rows">${['200 POST /api/graphql 182ms', '200 GET /chat/stream 1.2s', '200 POST /api/graphql 96ms', '304 GET /static/app.js 12ms', '200 POST /api/turn 640ms']
        .map((r, i) => `<div class="vp-row" style="--i:${i}"><span class="${r.startsWith('3') ? 'w' : 'g'}">${r.slice(0, 3)}</span>${r.slice(3)}</div>`).join('')}</div></div>`,
    palette: `<div class="vis-pal"><div class="pal-in"><span class="typed">exp</span><span class="caret"></span></div>
      <div class="pal-row sel">Export chat to Markdown</div><div class="pal-row">Export inspector log (JSON)</div><div class="pal-row dim">Focus mode (hide sidebar)</div>
      <div class="pal-hint"><kbd>↑</kbd><kbd>↓</kbd> move · <kbd>Enter</kbd> run</div></div>`,
    yours: `<div class="vis-set"><div class="set-side"><i class="on"></i><i></i><i></i><i></i></div><div class="set-main">
      <div class="set-row"><span>Start with Windows</span><span class="tg on"></span></div>
      <div class="set-row"><span>Always on top</span><span class="tg"></span></div>
      <div class="set-row"><span>Reduce motion</span><span class="tg"></span></div>
      <div class="set-row"><span>Accent</span><span class="sw-row"><i style="background:#b8f5d0" class="on"></i><i style="background:#8ecbff"></i><i style="background:#c4a8ff"></i><i style="background:#f7a8c4"></i><i style="background:#ffd479"></i></span></div></div></div>`,
  };
  const slide = (s, i) => {
    if (s.id === 'hero') return `<section class="s bg-${s.bg}" data-i="${i}"><div class="hero">
      <div class="logo r"><img src="${ARIA_ICON}" alt=""></div>
      <div class="pill r"><i></i>Aria Desktop v${esc(version || '')}</div>
      <h1 class="r">Aria, on your desktop.</h1>
      <p class="lead r">Same account, same Aria, with everything a browser tab can’t do.</p>
      <button class="next r" data-go="1">Take the tour<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12l7 7 7-7"/></svg></button></div>
      <div class="scroll-hint">Scroll</div></section>`;
    if (s.id === 'done') return `<section class="s bg-${s.bg}" data-i="${i}"><div class="hero">
      <div class="logo r"><img src="${ARIA_ICON}" alt=""></div>
      <h1 class="r">You’re all set.</h1>
      <p class="lead r">Press <kbd>Ctrl</kbd><span class="plus">+</span><kbd>Shift</kbd><span class="plus">+</span><kbd>A</kbd> any time to bring Aria back.</p>
      ${update && update.newer ? `<div class="upd r"><span><b>v${esc(update.latest)}</b> is available</span><button class="ghost" id="aw-dl">Download</button></div>` : ''}
      ${teach ? `<label class="teach r"><input type="checkbox" id="aw-teach" checked><span><b>Teach Aria about this app</b>Sends one setup message so Aria knows Aria Desktop's features and how to use the GUI Bridge.</span></label>` : ''}
      <button class="go r" id="aw-go">Start using Aria</button>
      <div class="links r"><button id="aw-set">Open settings</button><span>·</span><button id="aw-upd">Check for updates</button></div>
      <div class="msg" id="aw-msg"></div></div></section>`;
    return `<section class="s bg-${s.bg}" data-i="${i}"><div class="split">
      <div class="copy"><div class="eyebrow r">${s.eyebrow}</div><h2 class="r">${s.title}</h2><p class="lead r">${s.body}</p>
        <div class="klist r">${s.keys.map(([k, l]) => `<div><span class="keys">${kb(k)}</span><span>${l}</span></div>`).join('')}</div></div>
      <div class="visual r">${visual[s.id]}</div></div></section>`;
  };
  sr.innerHTML = `
  <style>
    *{box-sizing:border-box;margin:0}
    :host{--a:${accent};--ease:cubic-bezier(.16,1,.3,1);font:15px/1.55 -apple-system,'Segoe UI Variable Text','Segoe UI',system-ui,sans-serif;color:#eef1f4}
    .root{position:fixed;inset:0;background:#07090c;opacity:0;transition:opacity .5s ease}
    .root.on{opacity:1}.root.out{opacity:0;transition-duration:.35s}
    .scroller{position:absolute;inset:0;overflow-y:auto;scroll-snap-type:y mandatory;scroll-behavior:smooth;scrollbar-width:none}
    .scroller::-webkit-scrollbar{display:none}
    .s{position:relative;height:100vh;scroll-snap-align:start;display:grid;place-items:center;padding:56px 8vw}
    /* One continuous aurora behind every slide; its colours cross-fade per slide. */
    .aurora{position:absolute;inset:0;overflow:hidden;pointer-events:none}
    .aurora i{position:absolute;border-radius:50%;filter:blur(120px);transition:background-color 1.2s ease;animation:drift 20s ease-in-out infinite alternate}
    .aurora .a1{width:60vw;height:60vw;top:-25vw;left:-15vw;opacity:.18;background-color:var(--c1,#b8f5d0)}
    .aurora .a2{width:50vw;height:50vw;bottom:-25vw;right:-15vw;opacity:.14;background-color:var(--c2,#8ecbff);animation-delay:-8s}
    @keyframes drift{to{transform:translate(6vw,4vw) scale(1.12)}}
    .grain{position:absolute;inset:0;pointer-events:none;opacity:.05;background-image:radial-gradient(rgba(255,255,255,.9) 1px,transparent 1px);background-size:3px 3px;z-index:1}
    /* Reveal on enter */
    .r{opacity:0;transform:translateY(22px);transition:opacity .8s var(--ease),transform .9s var(--ease)}
    .in .r{opacity:1;transform:none}
    .in .r:nth-child(2){transition-delay:.08s}.in .r:nth-child(3){transition-delay:.16s}.in .r:nth-child(4){transition-delay:.24s}.in .r:nth-child(5){transition-delay:.32s}.in .r:nth-child(6){transition-delay:.4s}
    .in .visual.r{transition-delay:.18s}
    /* Hero */
    .hero{position:relative;z-index:2;text-align:center;max-width:720px}
    .logo{position:relative;width:112px;height:112px;margin:0 auto 26px}
    .logo::before{content:'';position:absolute;inset:-46px;border-radius:50%;background:radial-gradient(circle,rgba(142,203,255,.4),rgba(184,245,208,.12) 45%,transparent 70%);animation:glow 3.4s ease-in-out infinite}
    .logo img{position:relative;width:112px;height:112px;display:block;filter:drop-shadow(0 18px 30px rgba(0,0,0,.6));animation:float 6s ease-in-out infinite}
    @keyframes glow{0%,100%{opacity:.55;transform:scale(.9)}50%{opacity:1;transform:scale(1.06)}}
    @keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}
    .pill{display:inline-flex;align-items:center;gap:7px;font:600 12px ui-monospace,'Cascadia Code',Consolas,monospace;color:#aab3bf;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.09);border-radius:999px;padding:4px 12px;margin-bottom:20px}
    .pill i{width:6px;height:6px;border-radius:50%;background:var(--a);box-shadow:0 0 10px var(--a)}
    h1{font-size:clamp(40px,6vw,72px);font-weight:700;letter-spacing:-.035em;line-height:1.02;background:linear-gradient(180deg,#fff 30%,#aeb7c2);-webkit-background-clip:text;background-clip:text;color:transparent}
    h2{font-size:clamp(32px,4vw,52px);font-weight:700;letter-spacing:-.03em;line-height:1.05;background:linear-gradient(180deg,#fff 40%,#b9c1cb);-webkit-background-clip:text;background-clip:text;color:transparent}
    .lead{color:#9aa3af;font-size:clamp(15px,1.4vw,18px);margin-top:16px;max-width:520px}
    .hero .lead{margin:18px auto 0}
    .next{margin-top:34px;display:inline-flex;align-items:center;gap:10px;height:46px;padding:0 22px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#fff;cursor:pointer;font:inherit;font-weight:600;backdrop-filter:blur(10px);transition:background .2s,transform .3s var(--ease)}
    .next:hover{background:rgba(255,255,255,.11);transform:translateY(-1px)}
    .next svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;animation:bob 1.8s ease-in-out infinite}
    @keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(3px)}}
    .scroll-hint{position:absolute;bottom:28px;left:50%;transform:translateX(-50%);font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#848d99;z-index:2}
    .scroll-hint::after{content:'';display:block;width:1px;height:34px;margin:10px auto 0;background:linear-gradient(#5d6672,transparent);animation:line 2s ease-in-out infinite;transform-origin:top}
    @keyframes line{0%{transform:scaleY(0)}50%{transform:scaleY(1)}100%{transform:scaleY(1);opacity:0}}
    /* Feature split */
    .split{position:relative;z-index:2;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:6vw;align-items:center;width:100%;max-width:1180px}
    .eyebrow{font-size:12px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:var(--a);margin-bottom:14px}
    .klist{margin-top:28px;display:grid;gap:10px}
    .klist>div{display:flex;align-items:center;gap:14px;color:#c4cbd4;font-size:14px}
    .keys{display:inline-flex;align-items:center;min-width:150px}
    kbd{font:600 12px ui-monospace,'Cascadia Code',Consolas,monospace;color:#e6eaef;background:linear-gradient(#2a3038,#1d2228);border:1px solid rgba(255,255,255,.12);border-bottom-width:3px;border-radius:7px;padding:3px 8px;line-height:16px;display:inline-block}
    .plus{color:#7a838f;margin:0 5px;font-size:12px}
    .visual{position:relative}
    /* Shared mock chrome */
    .win,.vis-panel,.vis-pal,.vis-set{background:linear-gradient(180deg,rgba(28,32,40,.92),rgba(16,18,23,.95));border:1px solid rgba(255,255,255,.09);border-radius:16px;box-shadow:inset 0 1px 0 rgba(255,255,255,.07),0 40px 80px -20px rgba(0,0,0,.8)}
    /* Summon */
    .vis-desk{position:relative;height:380px}
    .w-back{position:absolute;inset:0 18% 12% 0;padding:18px;display:grid;gap:12px;align-content:start;opacity:.55}
    .w-back i{display:block;height:12px;border-radius:6px;background:rgba(255,255,255,.07)}.w-back i:nth-child(1){width:60%}.w-back i:nth-child(2){width:85%}.w-back i:nth-child(3){width:40%}
    .w-chat{position:absolute;right:0;bottom:0;width:62%;padding:14px;display:grid;gap:10px}
    .in .w-chat{animation:pop .8s .35s var(--ease) backwards}
    @keyframes pop{from{opacity:0;transform:translateY(30px) scale(.94)}}
    .chat-top{display:flex;align-items:center;gap:8px;font-size:13px}.chat-top img{width:20px;height:20px}.chat-top span{margin-left:auto;font-size:11px;color:#6b7480}
    .bubble{padding:9px 12px;border-radius:12px;font-size:13px;max-width:85%}
    .b-me{justify-self:end;background:color-mix(in srgb,var(--a) 20%,#1d2228);color:#e9fff2}
    .b-ai{background:rgba(255,255,255,.06)}
    .dots{display:inline-flex;gap:4px}.dots i{width:6px;height:6px;border-radius:50%;background:#aab3bf;animation:dot 1.2s ease-in-out infinite}.dots i:nth-child(2){animation-delay:.15s}.dots i:nth-child(3){animation-delay:.3s}
    @keyframes dot{0%,100%{opacity:.3;transform:translateY(0)}50%{opacity:1;transform:translateY(-3px)}}
    .composer{margin-top:4px;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,.08);color:#6b7480;font-size:13px}
    /* Inspector */
    .vis-panel{max-width:420px;margin-left:auto;padding:16px;font:12px ui-monospace,'Cascadia Code',Consolas,monospace}
    .vp-head{display:flex;align-items:center;gap:8px;color:#fff;font-weight:700;padding-bottom:12px;border-bottom:1px solid rgba(255,255,255,.07)}
    .vp-head .dot{width:9px;height:9px;border-radius:3px;background:var(--a);animation:pulse 1.6s ease-in-out infinite}
    @keyframes pulse{50%{box-shadow:0 0 0 5px transparent,0 0 12px var(--a)}}
    .vp-stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:12px 0;color:#7d8590}
    .vp-stats b{display:block;color:var(--a);font-size:17px}
    .vp-spark{width:100%;height:50px;display:block}
    .vp-spark path{fill:none;stroke:var(--a);stroke-width:2;stroke-dasharray:500;stroke-dashoffset:500;vector-effect:non-scaling-stroke}
    .in .vp-spark path{animation:draw 1.6s .4s var(--ease) forwards}
    @keyframes draw{to{stroke-dashoffset:0}}
    .vp-rows{margin-top:10px;display:grid;gap:2px}
    .vp-row{padding:6px 0;border-bottom:1px solid rgba(255,255,255,.05);color:#aab3bf;opacity:0;transform:translateX(14px)}
    .in .vp-row{animation:row .5s calc(.5s + var(--i) * .12s) var(--ease) forwards}
    @keyframes row{to{opacity:1;transform:none}}
    .vp-row .g{color:#7ee2a8}.vp-row .w{color:#ffd479}
    /* Palette */
    .vis-pal{max-width:460px;margin-left:auto;overflow:hidden;font:14px ui-monospace,'Cascadia Code',Consolas,monospace}
    .pal-in{padding:16px 18px;border-bottom:1px solid rgba(255,255,255,.07);color:#fff;font-size:15px}
    .typed{display:inline-block;overflow:hidden;white-space:nowrap;vertical-align:bottom;width:0}
    .in .typed{animation:type .9s .4s steps(3) forwards}
    @keyframes type{to{width:3ch}}
    .caret{display:inline-block;width:2px;height:18px;vertical-align:-3px;background:var(--a);margin-left:2px;animation:blink 1s step-end infinite}
    @keyframes blink{50%{opacity:0}}
    .pal-row{position:relative;margin:6px;padding:10px 14px;border-radius:9px;color:#aab3bf;font-size:13px}
    .pal-row.sel{background:rgba(255,255,255,.07);color:#fff;padding-left:20px}
    .pal-row.sel::before{content:'';position:absolute;left:7px;top:50%;width:3px;height:14px;margin-top:-7px;border-radius:2px;background:var(--a)}
    .pal-row.dim{opacity:.45}
    .pal-hint{padding:10px 16px;border-top:1px solid rgba(255,255,255,.07);color:#5f6873;font-size:11px}.pal-hint kbd{font-size:10px;padding:1px 5px;border-bottom-width:2px;margin-right:3px}
    /* Settings */
    .vis-set{max-width:480px;margin-left:auto;display:grid;grid-template-columns:70px 1fr;overflow:hidden;font-size:13px}
    .set-side{background:rgba(0,0,0,.2);padding:16px 12px;display:grid;gap:10px;align-content:start;border-right:1px solid rgba(255,255,255,.06)}
    .set-side i{display:block;height:10px;border-radius:5px;background:rgba(255,255,255,.08)}.set-side i.on{background:var(--a)}
    .set-main{padding:8px 0}
    .set-row{display:flex;align-items:center;justify-content:space-between;padding:13px 18px;color:#d5dae0}
    .set-row+.set-row{border-top:1px solid rgba(255,255,255,.06)}
    .tg{width:36px;height:20px;border-radius:20px;background:#2a2f37;position:relative;transition:background .3s}
    .tg::after{content:'';position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#cfd5dc;transition:transform .5s cubic-bezier(.34,1.56,.64,1)}
    .in .tg.on{background:var(--a);transition-delay:.6s}.in .tg.on::after{transform:translateX(16px);background:#0d1512;transition-delay:.6s}
    .sw-row{display:flex;gap:6px}.sw-row i{width:16px;height:16px;border-radius:50%}.sw-row i.on{box-shadow:0 0 0 2px #14171c,0 0 0 3.5px #b8f5d0}
    /* Final */
    .upd{display:flex;align-items:center;justify-content:space-between;gap:14px;margin:26px auto 0;max-width:380px;padding:10px 12px 10px 16px;border-radius:12px;background:color-mix(in srgb,var(--a) 9%,transparent);border:1px solid color-mix(in srgb,var(--a) 28%,transparent);font-size:14px}
    .upd b{color:var(--a)}
    .ghost{border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.06);color:#fff;border-radius:8px;padding:5px 12px;cursor:pointer;font:inherit;font-size:13px;font-weight:600}
    .go{margin-top:34px;height:52px;padding:0 34px;border:0;border-radius:999px;cursor:pointer;font:inherit;font-size:16px;font-weight:650;color:#07140d;
      background:linear-gradient(180deg,color-mix(in srgb,var(--a) 100%,#fff 20%),var(--a));box-shadow:0 0 0 1px rgba(255,255,255,.15) inset,0 16px 40px -10px color-mix(in srgb,var(--a) 65%,transparent);transition:transform .3s var(--ease),filter .2s,box-shadow .3s}
    .go:hover{transform:translateY(-2px);filter:brightness(1.05)}
    .go:active{transform:scale(.98);transition-duration:.08s}
    .go:focus{outline:none}.go:focus-visible{box-shadow:0 0 0 4px color-mix(in srgb,var(--a) 35%,transparent)}
    .teach{display:flex;gap:11px;align-items:flex-start;text-align:left;max-width:440px;margin:26px auto 22px;padding:12px 14px;border-radius:10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);cursor:pointer;font-size:13px;color:#98a1ad;line-height:1.45}
    .teach b{display:block;color:#e8ecef;font-weight:600;margin-bottom:2px}
    .teach input{accent-color:var(--a);width:16px;height:16px;margin:2px 0 0;flex:none;cursor:pointer}
    .links{display:flex;justify-content:center;gap:8px;margin-top:18px;color:#5d6672;font-size:13px}
    .links button{background:none;border:0;color:#98a1ad;cursor:pointer;font:inherit;transition:color .15s}.links button:hover{color:#fff}
    .msg{min-height:20px;margin-top:8px;font-size:13px;color:#98a1ad}.ok{color:#7ee2a8}.bad{color:#ff8f8f}
    /* Chrome: skip + progress dots */
    .bar{position:absolute;top:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;padding:18px 24px;z-index:5;pointer-events:none}
    .brand{display:flex;align-items:center;gap:9px;font-weight:650;font-size:14px;color:#cfd5dc}.brand img{width:22px;height:22px}
    .skip{pointer-events:auto;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);color:#cfd5dc;border-radius:999px;padding:6px 14px;cursor:pointer;font:inherit;font-size:13px;transition:background .2s,color .2s}
    .skip:hover{background:rgba(255,255,255,.1);color:#fff}
    .nav{position:absolute;right:26px;top:50%;transform:translateY(-50%);display:grid;gap:10px;z-index:5}
    .nav{gap:4px}
    .nav button{position:relative;width:24px;height:22px;padding:0;border:0;background:none;cursor:pointer;display:grid;place-items:center}
    .nav button::before{content:'';width:8px;height:8px;border-radius:8px;background:rgba(255,255,255,.25);transition:height .4s var(--ease),background .3s}
    .nav button:hover::before{background:rgba(255,255,255,.55)}
    .nav button.on::before{height:22px;background:var(--a)}
    .nav button::after{content:attr(data-label);position:absolute;right:30px;top:50%;transform:translate(6px,-50%);white-space:nowrap;font-size:12px;color:#dfe4ea;background:rgba(20,23,29,.9);border:1px solid rgba(255,255,255,.1);border-radius:7px;padding:3px 9px;opacity:0;pointer-events:none;transition:opacity .2s,transform .25s var(--ease)}
    .nav button:hover::after{opacity:1;transform:translate(0,-50%)}
    .progress{position:absolute;left:0;top:0;height:2px;background:linear-gradient(90deg,#b8f5d0,#8ecbff,#f7a8c4);z-index:6;transform-origin:left;transform:scaleX(0);transition:transform .5s var(--ease)}
    @media (max-width:820px){.split{grid-template-columns:1fr;gap:34px}.visual{max-width:440px}.s{padding:72px 28px}.vis-desk{height:300px}}
    .rm *,.rm *::before,.rm *::after{animation:none!important;transition:none!important}
    .rm .r,.rm .vp-row{opacity:1;transform:none}.rm .typed{width:3ch}.rm .vp-spark path{stroke-dashoffset:0}
    @media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition-duration:.01ms!important}.r,.vp-row{opacity:1!important;transform:none!important}.typed{width:3ch}.vp-spark path{stroke-dashoffset:0}.scroller{scroll-behavior:auto}}
  </style>
  <div class="root${rm ? ' rm' : ''}" role="dialog" aria-label="Welcome to Aria Desktop">
    <div class="progress" id="prog"></div>
    <div class="bar"><div class="brand"><img src="${ARIA_ICON}" alt="">Aria Desktop</div><button class="skip" id="aw-skip">Skip tour</button></div>
    <nav class="nav" id="dots">${SLIDES.map((sl, i) => { const l = sl.eyebrow || (i ? 'Get started' : 'Welcome'); return `<button data-go="${i}" data-label="${l}" aria-label="${l}"></button>`; }).join('')}</nav>
    <div class="aurora" id="aur"><i class="a1"></i><i class="a2"></i></div>
    <div class="scroller" id="sc">${SLIDES.map(slide).join('')}</div>
    <div class="grain"></div>
  </div>`;
  document.documentElement.appendChild(host2);
  const root2 = sr.querySelector('.root');
  const sc = sr.getElementById('sc');
  const sections = [...sr.querySelectorAll('section')];
  const dots = [...sr.querySelectorAll('#dots button')];
  let cur = 0;
  const goTo = (i) => sections[Math.max(0, Math.min(sections.length - 1, i))].scrollIntoView({ behavior: rm ? 'auto' : 'smooth' });
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      cur = +e.target.dataset.i;
      const [c1, c2] = AURORA[SLIDES[cur].bg];
      const aur = sr.getElementById('aur');
      aur.style.setProperty('--c1', c1); aur.style.setProperty('--c2', c2);
      dots.forEach((d, j) => d.classList.toggle('on', j === cur));
      sr.getElementById('prog').style.transform = `scaleX(${cur / (sections.length - 1)})`;
      sr.getElementById('aw-skip').style.visibility = cur === sections.length - 1 ? 'hidden' : 'visible';
      if (cur === sections.length - 1) { sawTeach = true; sr.getElementById('aw-go').focus({ preventScroll: true }); }
    }
  }, { root: sc, threshold: 0.55 });
  sections.forEach((s) => io.observe(s));
  sr.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => goTo(+b.dataset.go)));
  requestAnimationFrame(() => requestAnimationFrame(() => root2.classList.add('on')));
  const onKey = (e) => {
    const k = e.key;
    if (k === ' ' && e.composedPath()[0] && e.composedPath()[0].id === 'aw-teach') return; // let Space tick the box
    if (k === 'Escape') close();
    else if (k === 'ArrowDown' || k === 'PageDown' || k === ' ' || (k === 'Enter' && cur < sections.length - 1)) goTo(cur + 1);
    else if (k === 'ArrowUp' || k === 'PageUp') goTo(cur - 1);
    else if (k === 'Enter') close();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  let sawTeach = false;
  const close = () => {
    // Consent counts only if the box was on screen and ticked. Skipping the tour sends nothing.
    if (teach) { const box = sr.getElementById('aw-teach'); ipcRenderer.send('aria:teach-consent', !!(sawTeach && box && box.checked)); teach = false; }
    document.removeEventListener('keydown', onKey, true);
    io.disconnect();
    root2.classList.add('out'); root2.classList.remove('on');
    setTimeout(() => { host2.remove(); revealDock(); }, rm ? 0 : 380);
  };
  document.addEventListener('keydown', onKey, true);
  sr.getElementById('aw-skip').addEventListener('click', close);
  sr.getElementById('aw-go').addEventListener('click', close);
  sr.getElementById('aw-set').addEventListener('click', () => { close(); ipcRenderer.send('aria:open-settings'); });
  const dl = sr.getElementById('aw-dl');
  if (dl) dl.addEventListener('click', () => ipcRenderer.send('aria:open-url', update.url));
  sr.getElementById('aw-upd').addEventListener('click', async (e) => {
    const btn = e.currentTarget, msg = sr.getElementById('aw-msg');
    btn.textContent = 'Checking…';
    const r = await ipcRenderer.invoke('aria:check-updates');
    btn.textContent = 'Check for updates';
    msg.innerHTML = r.newer
      ? `<span class="ok">v${esc(r.latest)} is available.</span> Download it from Aria Settings.`
      : r.error ? '<span class="bad">Update check failed. Are you offline?</span>' : '<span class="ok">You’re on the latest version.</span>';
  });
}

// The tour shows once, the first time Aria opens after it's installed. It can be
// replayed from Settings. New versions are announced by the updater instead.
async function maybeWelcome() {
  if (window.top !== window || location.protocol !== 'https:') return; // not on our offline page
  let s = {};
  try { s = await ipcRenderer.invoke('aria:get-settings'); } catch {}
  const before = s.welcomeSeen || !!localStorage.getItem('aria-seen-version'); // 1.7 and older kept it here
  if (!before && s.version) showWelcome(s.version, null, true);
  if (s.version && !s.welcomeSeen) ipcRenderer.invoke('aria:set-setting', 'welcomeSeen', true).catch(() => {});
  revealDock(); // stays hidden while the tour is open, appears when it closes
}
window.__ariaWelcome = async () => {
  let version = '';
  try { version = (await ipcRenderer.invoke('aria:get-settings')).version; } catch {}
  showWelcome(version, null);
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(maybeWelcome, 1800));
else setTimeout(maybeWelcome, 1800);
