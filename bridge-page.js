// Script for bridge.html: one page, three small windows (#approve, #setup, #overlay).
const $ = (s) => document.querySelector(s);
const b = window.bridge;
const view = location.hash.slice(1);
document.body.dataset.view = view;
document.title = { approve: 'Aria approval', overlay: 'Aria activity', setup: 'Set up GUI Bridge' }[view] || 'Aria';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- approval prompt
if (view === 'approve') {
  let cur = null, tick = null;
  const MODE = { ask: 'Ask every action', session: 'Ask once per session' };
  function render(d) {
    if (!d) return;
    cur = d;
    $('#a-what').textContent = d.summary;
    $('#a-detail').hidden = !d.detail;
    $('#a-detail').textContent = d.detail ? '“' + d.detail + '”' : '';
    $('#a-mode').textContent = MODE[d.mode] || '';
    $('#a-from').textContent = d.mode === 'session'
      ? 'Allow lets Aria act without asking until the bridge is turned off.'
      : 'From ' + (d.from || 'Aria') + ' over Tailscale';
    $('#a-allow').textContent = d.mode === 'session' ? 'Allow for session' : 'Allow';
    document.querySelector('#approve .card').style.animation = 'none';
    void document.body.offsetWidth;
    document.querySelector('#approve .card').style.animation = '';
    clearInterval(tick);
    const total = d.endsAt - Date.now();
    const step = () => {
      const left = Math.max(0, d.endsAt - Date.now());
      $('#a-secs').textContent = Math.ceil(left / 1000) + 's';
      $('#a-bar').style.transform = `scaleX(${total > 0 ? left / total : 0})`;
      if (!left) clearInterval(tick);
    };
    step(); tick = setInterval(step, 200);
  }
  const answer = (allow) => { if (cur) { b.answer(cur.id, allow); cur = null; clearInterval(tick); } };
  $('#a-allow').addEventListener('click', () => answer(true));
  $('#a-deny').addEventListener('click', () => answer(false));
  b.onApproval(render);
  b.approvalData().then(render);
}

// ---------------------------------------------------------------- setup guide
if (view === 'setup') {
  let closing = null;
  const icon = {
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M20 6 9 17l-5-5"/></svg>',
  };
  function steps(st) {
    const order = { 'no-tailscale': 1, 'tailscale-off': 2, error: 2, off: 2, waiting: 3, connected: 4 }[st.state] || 1;
    ['#st1', '#st2', '#st3'].forEach((id, i) => {
      $(id).classList.toggle('done', i + 1 < order);
      $(id).classList.toggle('now', i + 1 === order);
    });
  }
  function render(st) {
    if (!st) return;
    steps(st);
    if (st.state !== 'connected') clearTimeout(closing);
    $('#s-hide').checked = !!st.hideSetup;
    const p = $('#s-panel');
    let h = '';
    if (st.state === 'no-tailscale') {
      h = `<h2>Tailscale isn't installed</h2>
        <p>Tailscale is a free app that links your PC and Aria's computer in a private network, like a cable only the two of you can use.</p>
        <div class="row"><button class="btn primary" data-a="download-tailscale">Download Tailscale</button><button class="btn" data-a="recheck">I've installed it</button></div>`;
    } else if (st.state === 'tailscale-off') {
      h = `<h2>Tailscale isn't connected</h2>
        <p>Open Tailscale and sign in with the same account Aria's computer uses. The bridge starts by itself once it connects.</p>
        <div class="row"><button class="btn primary" data-a="open-tailscale">Open Tailscale</button><button class="btn" data-a="recheck">Check again</button></div>`;
    } else if (st.state === 'waiting') {
      h = `<h2>The bridge is on. Tell Aria where it is</h2>
        <p>Aria needs this address and the token. Send her the setup message, then paste the token to her yourself.</p>
        <div class="field"><label>Address</label><code>${esc(st.address)}</code><button class="btn" data-a="copy-address">${icon.copy}Copy</button></div>
        <div class="field"><label>Token</label><code>${st.token ? esc(st.token) : 'Hidden. Make a new one in Settings to see it'}</code>${st.token ? `<button class="btn" data-a="copy-token">${icon.copy}Copy</button>` : ''}</div>
        <p class="hint">Keep the token private: with it, anyone on your Tailscale network could ask to control this PC.</p>
        <div class="row"><button class="btn primary" data-a="send-setup">Send setup message to Aria</button></div>
        <p class="hint" style="margin:8px 0 0">Puts a message in your chat box for you to check and send. The token isn't in it.</p>
        <div class="wait"><span class="dot"></span>Waiting for Aria to connect…</div>`;
    } else if (st.state === 'connected') {
      h = `<div class="ok-badge">${icon.ok}Aria is connected</div><p style="margin:8px 0 0">You'll be asked before each action. Stop any time with Ctrl+Alt+Shift+B.</p>`;
      clearTimeout(closing);
      closing = setTimeout(() => b.action('close'), 2600);
    } else if (st.state === 'off') {
      h = `<h2>The bridge is off</h2><p>Turn it on in Aria Settings → GUI Bridge.</p>`;
    } else {
      h = `<h2>The bridge couldn't start</h2><p>${esc(st.error || 'Unknown problem.')}</p><div class="row"><button class="btn" data-a="recheck">Check again</button></div>`;
    }
    p.innerHTML = `<div class="panel">${h}</div>`;
  }
  $('#s-panel').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-a]');
    if (!btn) return;
    const a = btn.dataset.a;
    if (a === 'copy-token' || a === 'copy-address') { await b.action(a); const t = btn.innerHTML; btn.textContent = 'Copied'; setTimeout(() => { btn.innerHTML = t; }, 1400); return; }
    if (a === 'send-setup') { await b.action(a); btn.textContent = 'Added to your chat box'; return; }
    btn.textContent = a === 'recheck' ? 'Checking…' : btn.textContent;
    render(await b.action(a));
  });
  $('#s-hide').addEventListener('change', (e) => b.action('hide-setup', e.target.checked));
  $('#s-close').addEventListener('click', () => b.action('close'));
  $('#s-settings').addEventListener('click', () => b.action('settings'));
  b.onChange(render);
  b.status().then(render);
  // Tailscale may come up while this is open.
  setInterval(async () => { const st = await b.status(); if (st && (st.state === 'no-tailscale' || st.state === 'tailscale-off')) render(await b.action('recheck')); }, 8000);
}

// ---------------------------------------------------------------- overlay
if (view === 'overlay') {
  const pill = $('#o-pill');
  const report = () => { const r = pill.getBoundingClientRect(); b.pill({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }); };
  b.onOverlay((d) => {
    $('#overlay').classList.toggle('on', !!d.on);
    if (d.summary) $('#o-last').textContent = '· ' + d.summary;
    requestAnimationFrame(report);
  });
  $('#o-stop').addEventListener('click', () => b.kill());
  window.addEventListener('resize', report);
}
