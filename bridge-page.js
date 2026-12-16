// Script for bridge.html: one page, four small windows (#approve, #setup, #overlay, #live).
const $ = (s) => document.querySelector(s);
const b = window.bridge;
const view = location.hash.slice(1);
document.body.dataset.view = view;
document.title = { approve: 'Aria approval', overlay: 'Aria activity', setup: 'Set up GUI Bridge', live: "Aria's view" }[view] || 'Aria';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- approval prompt
if (view === 'approve') {
  let cur = null, tick = null;
  const MODE = { ask: 'Ask every action', session: 'Ask once per session' };
  const KIND = { look: 'screen', pointer: 'mouse', keyboard: 'keyboard', clipboard: 'clipboard', open: 'apps & links' };
  // A soft two-note chime, made on the spot (no sound files).
  function chime() {
    try {
      const ac = new AudioContext(), t = ac.currentTime;
      [[660, 0], [880, 0.09]].forEach(([f, d]) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.12, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + d + 0.35);
        o.connect(g).connect(ac.destination); o.start(t + d); o.stop(t + d + 0.4);
      });
      setTimeout(() => ac.close(), 800);
    } catch {}
  }
  function render(d) {
    if (!d) return;
    const prev = cur;
    cur = d;
    $('#a-what').textContent = d.summary;
    $('#a-detail').hidden = !d.detail;
    $('#a-detail').textContent = d.detail ? '“' + d.detail + '”' : '';
    $('#a-mode').textContent = d.risk ? 'Always asks' : (MODE[d.mode] || '') + (d.kinds && d.kinds.length ? ' · ' + d.kinds.map((k) => KIND[k] || k).join(', ') : '');
    $('#approve').classList.toggle('risky', !!d.risk);
    $('#a-risk').hidden = !d.risk;
    $('#a-risk-t').textContent = d.risk ? d.risk + '. Check this one carefully.' : '';
    if (d.sound && (!prev || prev.id !== d.id)) chime();
    $('#a-from').textContent = d.mode === 'session' && !d.risk
      ? 'Allow lets Aria do this kind of thing without asking until the bridge is turned off.'
      : 'From ' + (d.from || 'Aria') + ' over Tailscale';
    $('#a-allow').textContent = d.mode === 'session' && !d.risk ? 'Allow for session' : 'Allow';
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
    const order = { 'no-tailscale': 1, 'tailscale-off': 2, ready: 3, error: 3, waiting: 3, connected: 4 }[st.setupState || st.state] || 1;
    ['#st1', '#st2', '#st3'].forEach((id, i) => {
      $(id).classList.toggle('done', i + 1 < order);
      $(id).classList.toggle('now', i + 1 === order);
    });
  }
  function render(st) {
    if (!st) return;
    steps(st);
    if ((st.setupState || st.state) !== 'connected') clearTimeout(closing);
    $('#s-hide').checked = !!st.hideSetup;
    const p = $('#s-panel');
    let h = '';
    const state = st.setupState || st.state;
    const ti = st.tailscaleInstall;
    if (ti) {
      const pct = ti.total ? Math.round((ti.got / ti.total) * 100) : 0;
      const what = { download: ti.total ? `Downloading Tailscale… ${pct}% of ${Math.round(ti.total / 1048576)} MB` : 'Downloading Tailscale…', verify: 'Checking it is signed by Tailscale Inc.…', install: 'Installing. Windows will ask for permission.' }[ti.phase] || 'Working…';
      h = `<h2>Installing Tailscale</h2><p>${esc(what)}</p><div class="meter"><i style="width:${ti.phase === 'download' ? pct : 100}%"></i></div>
        ${ti.phase === 'download' ? '<div class="row"><button class="btn" data-a="cancel-tailscale">Cancel</button></div>' : ''}`;
    } else if (state === 'no-tailscale') {
      h = `<h2>Tailscale isn't installed</h2>
        <p>Tailscale is a free app that links your PC and Aria's computer in a private network, like a cable only the two of you can use. Aria downloads the official installer from tailscale.com and checks its signature first.</p>
        <div class="row"><button class="btn primary" data-a="install-tailscale">Install Tailscale</button><button class="btn" data-a="download-tailscale">Get it from tailscale.com</button><button class="btn quiet" data-a="recheck">I've installed it</button></div>`;
    } else if (state === 'tailscale-off') {
      h = `<h2>Sign in to Tailscale</h2>
        <p>Tailscale is installed but not connected. Open it from the tray, sign in with the same account Aria's computer uses, then check again.</p>
        <div class="row"><button class="btn primary" data-a="open-tailscale">Open Tailscale</button><button class="btn" data-a="recheck">Check again</button></div>`;
    } else if (state === 'ready') {
      h = `<h2>Tailscale is ready</h2><p>Turn on the bridge to let Aria ask to use this PC. Nothing happens without your approval.</p>
        <div class="row"><button class="btn primary" data-a="turn-on">Turn on GUI Bridge</button></div>`;
    } else if (state === 'waiting') {
      h = `<h2>The bridge is on. Tell Aria where it is</h2>
        <p>Aria needs this address and the token. Send her the setup message, then paste the token to her yourself.</p>
        <div class="field"><label>Address</label><code>${esc(st.address)}</code><button class="btn" data-a="copy-address">${icon.copy}Copy</button></div>
        <div class="field"><label>Token</label><code>${st.token ? esc(st.token) : 'Hidden. Make a new one in Settings to see it'}</code>${st.token ? `<button class="btn" data-a="copy-token">${icon.copy}Copy</button>` : ''}</div>
        <p class="hint">Keep the token private: with it, anyone on your Tailscale network could ask to control this PC.</p>
        <div class="row"><button class="btn primary" data-a="send-setup">Send setup message to Aria</button></div>
        <p class="hint" style="margin:8px 0 0">Puts a message in your chat box for you to check and send. The token isn't in it.</p>
        <div class="wait"><span class="dot"></span>Waiting for Aria to connect…</div>`;
    } else if (state === 'connected') {
      h = `<div class="ok-badge">${icon.ok}Aria is connected</div><p style="margin:8px 0 0">You'll be asked before she acts. Stop any time with Ctrl+Alt+Shift+B.</p>`;
      clearTimeout(closing);
      closing = setTimeout(() => b.action('close'), 2600);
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
  setInterval(async () => { const st = await b.status(); if (st && !st.tailscaleInstall && (st.setupState === 'no-tailscale' || st.setupState === 'tailscale-off')) render(await b.action('recheck')); }, 8000);
}

// ---------------------------------------------------------------- overlay
if (view === 'overlay') {
  const pill = $('#o-pill');
  let isPaused = false;
  const report = () => { const r = pill.getBoundingClientRect(); b.pill({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }); };
  b.onOverlay((d) => {
    $('#overlay').classList.toggle('on', !!d.on);
    if (!d.on) return;
    if ('paused' in d) isPaused = !!d.paused;
    $('#overlay').classList.toggle('paused', isPaused);
    $('#overlay').classList.toggle('waiting', !!d.waiting && !isPaused);
    $('#o-title').textContent = isPaused ? 'Aria is paused' : d.waiting ? 'You took over. Aria is waiting' : 'Aria is using your computer';
    $('#o-pause').textContent = isPaused ? 'Resume' : 'Pause';
    if (d.recent) $('#o-recent').innerHTML = isPaused ? '' : d.recent.map((r) => `<div>${esc(r)}</div>`).join('');
    if (d.ripple && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const r = document.createElement('div');
      r.className = 'ripple'; r.style.left = d.ripple.x + 'px'; r.style.top = d.ripple.y + 'px';
      $('#o-ripples').appendChild(r);
      setTimeout(() => r.remove(), 800);
    }
    requestAnimationFrame(report);
  });
  $('#o-stop').addEventListener('click', () => b.kill());
  $('#o-pause').addEventListener('click', () => b.pause(!isPaused));
  window.addEventListener('resize', report);
}

// ---------------------------------------------------------------- live "Aria's view"
if (view === 'live') {
  let at = 0;
  const age = () => { if (!at) return; const s = Math.round((Date.now() - at) / 1000); $('#l-age').textContent = s < 5 ? 'just now' : s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'; };
  const show = (d) => {
    if (!d || !d.image) return;
    at = d.at; $('#l-empty').hidden = true; $('#l-img').hidden = false;
    $('#l-img').style.backgroundImage = `url("${d.image}")`;
    age();
  };
  b.onLive(show);
  b.liveData().then(show);
  setInterval(age, 1000);
  $('#l-close').addEventListener('click', () => b.closeLive());
}
