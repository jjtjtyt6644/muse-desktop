// Setup / update / uninstall window. One page set per mode; the main process
// streams progress over window.flow.onProgress.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pagesEl = $('#pages');
let S = null;

const ICON = {
  folder: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  check: '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6.2 5 8.6l4.5-5"/></svg>',
  bigCheck: '<svg width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M11 20.5l6 6 12-13"/></svg>',
  arrow: '<svg class="arrow" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
};

const STEPS = {
  install: [['close', 'Closing Aria if it’s open'], ['copy', 'Copying files'], ['shortcuts', 'Creating shortcuts'], ['register', 'Adding Aria to Windows']],
  apply: [['close', 'Waiting for Aria to close'], ['copy', 'Installing the new version'], ['shortcuts', 'Updating shortcuts'], ['register', 'Updating Windows entry']],
  uninstall: [['close', 'Closing Aria'], ['shortcuts', 'Removing shortcuts'], ['register', 'Removing Aria from Windows'], ['files', 'Cleaning up files']],
  download: [['close', 'Closing Aria'], ['download', 'Downloading'], ['verify', 'Checking the download is genuine'], ['install', 'Installing']],
};

// Minimal, safe Markdown for release notes: escape first, then format.
function md(src) {
  const lines = esc(src || '').split(/\r?\n/);
  let html = '', inList = false;
  const inline = (t) => t.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const raw of lines) {
    const l = raw.trim();
    const li = l.match(/^[-*]\s+(.*)/);
    if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${inline(li[1])}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    const h = l.match(/^#{1,4}\s+(.*)/);
    if (h) html += `<h3>${inline(h[1])}</h3>`;
    else if (l) html += `<p>${inline(l)}</p>`;
  }
  if (inList) html += '</ul>';
  return html || '<p>No release notes.</p>';
}

function show(id) {
  const next = $(`#p-${id}`);
  if (!next || next.classList.contains('on')) return;
  for (const p of pagesEl.children) {
    if (p.classList.contains('on')) { p.classList.remove('on'); p.classList.add('off'); setTimeout(() => p.classList.remove('off'), 450); }
  }
  next.classList.add('on');
  setTimeout(() => (next.querySelector('[autofocus]') || next.querySelector('.btn.primary,.btn.danger'))?.focus(), 80);
}

// The optional Tailscale step joins the list only when it was ticked.
let withTailscale = false;
const stepsFor = (mode) => (mode === 'install' && withTailscale ? [...STEPS.install, ['tailscale', 'Installing Tailscale (optional)']] : STEPS[mode] || []);
const TS_PHASE = { verify: 'Checking it’s signed by Tailscale Inc.', install: 'Waiting for Windows to allow it' };

function stepsHtml(mode) {
  return `<ul class="steps st">${stepsFor(mode).map(([id, label]) =>
    `<li data-step="${id}"><span class="ic">${ICON.check}</span><span>${label}</span><span class="r"></span></li>`).join('')}</ul>`;
}

function progressPage(mode, title, lead) {
  return `<section class="page" id="p-progress">
    <div class="eyebrow st">${mode === 'uninstall' ? 'Uninstalling' : mode === 'download' || mode === 'apply' ? 'Updating' : 'Installing'}</div>
    <h1 class="st" id="pg-title">${title}</h1>
    <p class="lead st">${lead}</p>
    <div class="meter st"><div class="top"><span class="pct" id="pct">0%</span><span class="sub" id="sub"></span></div>
      <div class="track"><div class="fill" id="fill"></div></div></div>
    ${stepsHtml(mode)}
    <div class="err" id="err"></div>
    <div class="grow"></div>
    <div class="foot" id="err-actions" style="display:none"><span class="note"></span>
      ${mode === 'download' ? '<button class="btn ghost" data-do="release">Open release page</button>' : ''}
      <button class="btn" data-do="close">Close</button><button class="btn primary" data-do="retry">Try again</button></div>
  </section>`;
}

function confetti() {
  const colors = ['#b8f5d0', '#8ecbff', '#f7a8c4', '#ffd479', '#ffffff'];
  return `<div class="confetti">${Array.from({ length: 26 }, (_, i) => {
    const a = (i / 26) * Math.PI * 2, d = 90 + (i % 5) * 26;
    return `<i style="background:${colors[i % colors.length]};--x:${Math.round(Math.cos(a) * d)}px;--y:${Math.round(Math.sin(a) * d * .8)}px;--r:${(i * 47) % 360}deg;animation-delay:${.25 + (i % 4) * .03}s"></i>`;
  }).join('')}</div>`;
}

// Tailscale row: a checkbox when it's missing, a quiet note when it's already here.
function tsOption(checked) {
  if (!S.tailscale) return '';
  if (S.tailscale.installed) return `<div class="ts-static"><span class="ok">${ICON.check}</span><div><b>Tailscale already installed</b><small>GUI Bridge can use it. Turn the bridge on in Aria Settings when you want it.</small></div></div>`;
  return `<label class="opt ts"><div><b>Install Tailscale for GUI Bridge (optional)</b><small>Lets Aria see your screen and click/type with your approval. You can skip this and install it later.</small></div><input type="checkbox" id="o-ts"${checked ? ' checked' : ''}></label>`;
}

function build() {
  const m = S.mode;
  document.body.classList.toggle('uninstall', m === 'uninstall');
  $('#app').classList.toggle('uninstall', m === 'uninstall');
  $('#chip').textContent = (m === 'update' || m === 'download') ? `v${S.latest}` : m === 'apply' ? 'Updating…' : `v${S.version}`;
  $('#tagline').textContent = m === 'uninstall' ? 'Sorry to see you go.' : (m === 'update' || m === 'download') ? 'A fresh version is ready.' : 'Your AI assistant, one shortcut away.';
  document.title = m === 'uninstall' ? 'Uninstall Aria' : (m === 'update' || m === 'download') ? 'Aria update' : 'Aria Setup';
  let html = '';

  if (m === 'install') {
    html += `<section class="page" id="p-welcome">
      <div class="eyebrow st">Setup</div>
      <h1 class="st">${S.existing ? 'Reinstall Aria' : 'Install Aria'}</h1>
      <p class="lead st">${S.existing ? 'Aria is already installed here. This replaces it with v' + esc(S.version) + ' and keeps your settings.' : 'Takes a few seconds. No admin rights needed, and your Muse account stays exactly as it is.'}</p>
      <div class="loc st">${ICON.folder}<div><b>Install location</b><span id="dir" title="${esc(S.dir)}">${esc(S.dir)}</span></div><button class="link" data-do="browse">Change…</button></div>
      <div class="opts st">
        <label class="opt"><div><b>Start menu shortcut</b><small>Find Aria by searching Start</small></div><input type="checkbox" id="o-start" checked></label>
        <label class="opt"><div><b>Desktop shortcut</b><small>An Aria icon on your desktop</small></div><input type="checkbox" id="o-desk" checked></label>
        <label class="opt"><div><b>Start with Windows</b><small>Ready in the tray when you sign in</small></div><input type="checkbox" id="o-boot"></label>
        ${tsOption(true)}
      </div>
      <div class="grow"></div>
      <div class="foot st"><span class="note">Aria closes first if it’s running.</span><button class="btn" data-do="close">Cancel</button><button class="btn primary" data-do="install">${S.existing ? 'Reinstall' : 'Install'}</button></div>
    </section>`;
    html += progressPage('install', 'Installing Aria', 'Hang tight, this only takes a moment.');
    html += `<section class="page" id="p-done">${confetti()}<div class="hero">
      <div class="badge"><span class="ring"></span><span class="ring b"></span><span class="disc"></span>${ICON.bigCheck}</div>
      <div class="eyebrow">All set</div><h1>Aria is installed</h1>
      <p class="lead">Press <b>Ctrl+Shift+A</b> any time to bring Aria up. You can remove it later from Windows Settings → Apps.</p>
      <p class="ts-msg" id="ts-msg" hidden></p>
      <div class="actions"><button class="btn" data-do="close">Close</button><button class="btn primary" data-do="launch">Launch Aria</button></div>
    </div></section>`;
  }

  if (m === 'apply') {
    html += progressPage('apply', `Updating to v${esc(S.version)}`, 'Aria will reopen by itself when it’s done.');
    html += `<section class="page" id="p-done">${confetti()}<div class="hero">
      <div class="badge"><span class="ring"></span><span class="ring b"></span><span class="disc"></span>${ICON.bigCheck}</div>
      <div class="eyebrow">Updated</div><h1>You’re on v${esc(S.version)}</h1>
      <p class="lead">Reopening Aria…</p></div></section>`;
  }

  if (m === 'uninstall') {
    html += `<section class="page" id="p-welcome">
      <div class="eyebrow st" style="color:var(--danger)">Uninstall</div>
      <h1 class="st">Remove Aria from this PC?</h1>
      <p class="lead st">This removes the app, its shortcuts and its Windows entry. Your Muse account and chats are stored by Muse, so they aren’t affected.</p>
      <p class="lead st" style="font-size:13px;margin-top:8px">Tailscale is never removed: other apps and devices may use it. If you don’t need it, uninstall it from Windows Settings → Apps.</p>
      <div class="opts st" style="margin-top:22px">
        <label class="opt"><div><b>Also delete my Aria data</b><small>Settings, sign-in, notes and saved prompts on this PC. Leave off to keep them for next time.</small></div><input type="checkbox" id="o-wipe"></label>
      </div>
      <div class="grow"></div>
      <div class="foot st"><span class="note">Aria closes first if it’s running.</span><button class="btn" data-do="close" autofocus>Keep Aria</button><button class="btn danger" data-do="uninstall">Uninstall</button></div>
    </section>`;
    html += progressPage('uninstall', 'Removing Aria', 'Tidying everything up.');
    html += `<section class="page" id="p-done"><div class="hero">
      <svg class="bye" viewBox="0 0 1024 1024" aria-hidden="true"><rect x="40" y="40" width="944" height="944" rx="224" fill="#1a1f27"/><path d="M292 790 L512 236 L732 790" fill="none" stroke="#8ecbff" stroke-width="124" stroke-linecap="round" stroke-linejoin="round"/><path d="M512 496 C521 566 541 586 611 596 C541 606 521 626 512 696 C503 626 483 606 413 596 C483 586 503 566 512 496 Z" fill="#fff"/></svg>
      <div class="eyebrow" style="color:var(--dim)">Uninstalled</div><h1>Aria has been removed</h1>
      <p class="lead" id="bye-lead">Thanks for giving Aria a try. The last few files disappear as soon as you close this window. Tailscale, if you have it, was left as it is.</p>
      <div class="actions"><button class="btn primary" data-do="finish">Close</button></div>
    </div></section>`;
  }

  if (m === 'update') {
    html += `<section class="page" id="p-welcome">
      <div class="eyebrow st">Update available</div>
      <h1 class="st">Aria v${esc(S.latest)} is here</h1>
      <div class="vers st"><span class="v">v${esc(S.version)}</span>${ICON.arrow}<span class="v new">v${esc(S.latest)}</span></div>
      <div class="notes st">${md(S.notes)}</div>
      ${S.canAuto && S.tailscale && !S.tailscale.installed && !S.tsAskDismissed ? `<div class="opts st" style="margin-top:8px">${tsOption(true)}
        <label class="opt"><div><b>Don’t ask again</b><small>Hide this on future updates. Settings → GUI Bridge can install Tailscale any time.</small></div><input type="checkbox" id="o-tsno"></label></div>` : ''}
      <div class="foot st"><span class="note">${S.canAuto ? 'Aria closes, updates itself and reopens. Your settings and sign-in stay.' : 'Automatic updates aren’t available in this build.'}</span>
        <button class="btn primary" data-do="${S.canAuto ? 'update' : 'release'}" id="go">${S.canAuto ? 'Update' : 'Open download page'}</button></div>
    </section>`;
  }

  if (m === 'download') {
    html += progressPage('download', `Updating to v${esc(S.latest)}`, 'Aria reopens on the new version when it’s done.');
    html += `<section class="page" id="p-done">${confetti()}<div class="hero">
      <div class="badge"><span class="ring"></span><span class="ring b"></span><span class="disc"></span>${ICON.bigCheck}</div>
      <div class="eyebrow">Almost done</div><h1>Installing v${esc(S.latest)}</h1>
      <p class="lead">Aria reopens in a moment.</p></div></section>`;
  }

  pagesEl.innerHTML = html;
  show(m === 'apply' || m === 'download' ? 'progress' : 'welcome');
}

// ---------- progress ----------
let stepIndex = 0;
function setPct(p) {
  const v = Math.max(0, Math.min(1, p));
  $('#fill') && ($('#fill').style.width = (v * 100).toFixed(1) + '%');
  $('#pct') && ($('#pct').textContent = Math.round(v * 100) + '%');
}
const mb = (b) => (b / 1048576).toFixed(1) + ' MB';
function onProgress(d) {
  if (d.error) {
    const e = $('#err'); e.textContent = d.error; e.classList.remove('show'); void e.offsetWidth; e.classList.add('show');
    $('#err-actions').style.display = 'flex';
    $('#close').disabled = false;
    document.querySelectorAll('.steps li.active').forEach((li) => li.classList.remove('active'));
    return;
  }
  if (d.done) {
    if (d.tailscale && $('#ts-msg')) { $('#ts-msg').textContent = d.tailscale.message; $('#ts-msg').hidden = false; }
    setPct(1);
    $('#close').disabled = false;
    setTimeout(() => {
      if ($('#p-done')) show('done');
    }, 650);
    return;
  }
  const steps = stepsFor(S.mode).map(([id]) => id);
  const li = d.step && $(`.steps li[data-step="${d.step}"]`);
  // Tailscale: its own progress, a Cancel link while downloading, and "skipped" if it didn't happen.
  if (d.step === 'tailscale') {
    if (S.mode === 'update') return tsUpdateProgress(d);
    if (!li) return;
    const r = li.querySelector('.r');
    if (d.state === 'active') { li.classList.add('active'); r.innerHTML = ''; return; }
    if (d.state) {
      li.classList.remove('active'); li.classList.add(d.state === 'done' ? 'done' : 'skipped');
      r.textContent = d.result === 'already' ? 'Already installed' : d.state === 'done' ? '' : 'Skipped';
      setPct(1); return;
    }
    if (d.phase === 'download') {
      setPct(0.8 + 0.18 * (d.pct || 0));
      r.innerHTML = `${d.total ? `${mb(d.got)} of ${mb(d.total)}` : 'Starting…'}<button class="link" data-do="cancel-ts">Cancel</button>`;
      $('#sub').textContent = d.speed ? `${mb(d.speed)}/s` : '';
    } else { r.textContent = TS_PHASE[d.phase] || ''; $('#sub').textContent = ''; }
    return;
  }
  if (li && d.state) {
    li.classList.toggle('active', d.state === 'active');
    li.classList.toggle('done', d.state === 'done');
    if (d.state === 'done') li.querySelector('.r').textContent = '';
    stepIndex = steps.indexOf(d.step) + (d.state === 'done' ? 1 : 0);
  }
  // Weighted overall progress: the long step (copy/download) dominates.
  const heavy = S.mode === 'download' ? 'download' : S.mode === 'uninstall' ? null : 'copy';
  const n = steps.length;
  if (heavy && d.step === heavy && typeof d.pct === 'number') {
    const hi = steps.indexOf(heavy);
    const before = hi * 0.06;
    setPct(before + d.pct * (1 - n * 0.06));
    if (li) li.querySelector('.r').textContent = d.total ? `${mb(d.got)} of ${mb(d.total)}` : Math.round(d.pct * 100) + '%';
    if (d.speed) $('#sub').textContent = `${mb(d.speed)}/s`;
  } else if (d.state === 'done') {
    const hi = heavy ? steps.indexOf(heavy) : -1;
    setPct(hi >= 0 && stepIndex > hi ? 1 - (n - stepIndex) * 0.06 : stepIndex / n);
  }
}

// Update screen: Tailscale installs in place before the update starts.
function tsUpdateProgress(d) {
  const b = $('#go'), note = $('#p-welcome .foot .note');
  if (!b) return;
  if (d.state === 'active') { b.disabled = true; b.textContent = 'Installing Tailscale…'; return; }
  if (d.state) { note.textContent = d.note || ''; b.textContent = 'Closing Aria…'; return; }
  if (d.phase === 'download') {
    b.textContent = d.total ? `Tailscale ${Math.round((d.pct || 0) * 100)}%` : 'Downloading Tailscale…';
    note.innerHTML = `Downloading Tailscale from tailscale.com <button class="link" data-do="cancel-ts">Cancel</button>`;
  } else note.textContent = TS_PHASE[d.phase] || '';
}

// ---------- actions ----------
async function act(what) {
  if (what === 'close') return window.flow.window('close');
  if (what === 'browse') { const s = await window.flow.browse(); if (s) { S = s; $('#dir').textContent = s.dir; $('#dir').title = s.dir; } return; }
  if (what === 'skip') return window.flow.skip();
  if (what === 'release') return window.flow.release();
  if (what === 'launch') return window.flow.launch();
  if (what === 'finish') return window.flow.done();
  if (what === 'cancel-ts') return window.flow.cancelTailscale();
  if (what === 'retry') { build(); if (S.mode === 'apply') act('install'); if (S.mode === 'download') act('update'); return; }
  if (what === 'update' && S.mode === 'update') {
    const b = $('#go'); b.disabled = true; b.textContent = 'Closing Aria…';
    window.flow.update({ tailscale: !!$('#o-ts')?.checked, dontAsk: !!$('#o-tsno')?.checked }); return;
  }
  if (what === 'install') { withTailscale = !!$('#o-ts')?.checked; $('#p-progress .steps').outerHTML = stepsHtml('install'); }
  show('progress');
  $('#close').disabled = true;
  setPct(0.02);
  if (what === 'install') window.flow.install({ startMenu: $('#o-start')?.checked, desktop: $('#o-desk')?.checked, startup: $('#o-boot')?.checked, tailscale: withTailscale });
  if (what === 'uninstall') window.flow.uninstall({ wipeData: $('#o-wipe').checked });
  if (what === 'update') window.flow.update();
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-do]');
  if (b) act(b.dataset.do);
});
$('#min').addEventListener('click', () => window.flow.window('minimize'));
$('#close').addEventListener('click', () => window.flow.window('close'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#close').disabled && !$('#p-progress.on')) window.flow.window('close'); });

window.flow.onProgress(onProgress);
window.flow.onReset((s) => { S = s; build(); });
window.flow.state().then((s) => {
  S = s;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) $('#app').classList.add('rm');
  build();
});
