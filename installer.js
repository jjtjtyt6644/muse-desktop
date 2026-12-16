// Aria's own installer, updater and uninstaller.
//
// There is no separate setup program: the same Aria build runs in a "flow"
// mode and shows one animated window (flow.html) for each job.
//   * Aria-Desktop-x-Setup.exe  -> install          (the portable build, renamed)
//   * Aria.exe --uninstall      -> uninstall        (Windows "Apps" list, Aria Settings)
//   * Setup.exe --apply-update  -> apply an update  (started by a running Aria)
//   * running Aria              -> "update available" screen, download + verify
//
// Downloads come only from this repo's GitHub releases and are checked against
// the SHA-256 digest GitHub publishes for each asset before anything runs.
const { app, BrowserWindow, ipcMain, shell, dialog, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const APP_ID = 'ai.muse.aria-desktop';
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AriaDesktop';
const REPO = 'jjtjtyt6644/muse-desktop';
const EXE = 'Aria.exe';
const MARKER = 'aria-install.json';

const isWin = process.platform === 'win32';
const portableFile = process.env.PORTABLE_EXECUTABLE_FILE || '';
const appDir = () => path.dirname(process.execPath);
const defaultDir = () => path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'Programs', 'Aria');
const startMenuDir = () => path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');

// ---------- what kind of Aria is this? ----------
function installKind() {
  if (!app.isPackaged || !isWin) return 'dev';
  if (portableFile) return 'portable';
  return 'installed';
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : undefined;
}

// Which flow (if any) this process should run instead of the normal app.
function detectFlow() {
  if (!isWin) return null;
  if (process.argv.includes('--uninstall')) return 'uninstall';
  if (process.argv.includes('--apply-update')) return 'apply';
  if (process.argv.includes('--download-update')) return 'download';
  if (process.argv.includes('--setup')) return 'install';
  if (portableFile && /setup/i.test(path.basename(portableFile))) return 'install';
  return null;
}

// Tailscale for the GUI Bridge (optional): downloaded from tailscale.com only, never bundled.
let tsMod = null;
const tailscale = () => (tsMod || (tsMod = require('./tailscale')));
let tsAbort = null;
// Never throws, never fails the Aria install. Reports progress on the 'tailscale' step.
async function installTailscaleStep() {
  send({ step: 'tailscale', state: 'active' });
  tsAbort = new AbortController();
  const r = await tailscale().install({
    signal: tsAbort.signal,
    onStep: (d) => send({ step: 'tailscale', phase: d.phase, got: d.got, total: d.total, speed: d.speed, pct: d.total ? d.got / d.total : 0 }),
  });
  tsAbort = null;
  flowState.tsResult = r;
  const ok = r.result === 'installed' || r.result === 'already';
  send({ step: 'tailscale', state: ok ? 'done' : 'skipped', note: r.message, result: r.result });
  return r;
}

// ---------- small helpers ----------
const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, ...opts }, (err, stdout) => resolve({ ok: !err, out: String(stdout || '') }));
});

function regAdd(name, type, data) {
  return run('reg', ['add', UNINSTALL_KEY, '/v', name, '/t', type, '/d', String(data), '/f']);
}

// Refuse to touch anything that doesn't look like an Aria install folder.
function looksLikeAriaDir(dir) {
  if (!dir || !path.isAbsolute(dir)) return false;
  const norm = path.resolve(dir).toLowerCase();
  const forbidden = [os.homedir(), app.getPath('appData'), process.env.LOCALAPPDATA, process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'], path.join(process.env.LOCALAPPDATA || '', 'Programs'),
    app.getPath('desktop'), app.getPath('documents'), app.getPath('downloads'), path.parse(norm).root]
    .filter(Boolean).map((p) => path.resolve(p).toLowerCase());
  if (forbidden.includes(norm)) return false;
  return fs.existsSync(path.join(dir, EXE)) && fs.existsSync(path.join(dir, 'resources', 'app.asar'));
}

function walk(dir, base = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, base, out);
    else out.push({ rel: path.relative(base, full), size: fs.statSync(full).size });
  }
  return out;
}

// Copy this running build's folder into `dest`, reporting byte progress.
async function copyApp(dest, onProgress) {
  const prevNoAsar = process.noAsar;
  process.noAsar = true; // treat app.asar as a plain file
  try {
    const src = appDir();
    const files = walk(src);
    const total = files.reduce((a, f) => a + f.size, 0) || 1;
    let done = 0;
    for (const f of files) {
      const to = path.join(dest, f.rel);
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      for (let attempt = 0; ; attempt++) {
        try { await fs.promises.copyFile(path.join(src, f.rel), to); break; } catch (e) {
          if (attempt >= 20) throw e;
          await new Promise((r) => setTimeout(r, 300)); // a file still held by a closing Aria
        }
      }
      done += f.size;
      onProgress(done / total);
    }
    return total;
  } finally { process.noAsar = prevNoAsar; }
}

// Close any Aria still running from `dir` (other than this process).
function closeAriaIn(dir) {
  return run('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    // Skip this process and its own helpers (GPU, renderers), which also run from the folder during uninstall.
    '$self = [int]$env:ARIA_SELF; Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($env:ARIA_DIR, [StringComparison]::OrdinalIgnoreCase) -and $_.ProcessId -ne $self -and $_.ParentProcessId -ne $self } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }'],
    { env: { ...process.env, ARIA_DIR: path.resolve(dir) + path.sep, ARIA_SELF: String(process.pid) } });
}

function waitForExit(pid, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      try { process.kill(pid, 0); } catch { return resolve(true); }
      if (Date.now() - start > timeoutMs) return resolve(false);
      setTimeout(tick, 250);
    };
    tick();
  });
}

function createShortcut(lnk, target, dir) {
  try {
    fs.mkdirSync(path.dirname(lnk), { recursive: true });
    return shell.writeShortcutLink(lnk, 'create', {
      target, cwd: dir, appUserModelId: APP_ID, description: 'Aria Desktop', icon: target, iconIndex: 0,
    });
  } catch { return false; }
}

function removeShortcutIfOurs(lnk, dir) {
  try {
    const { target } = shell.readShortcutLink(lnk);
    if (target && path.resolve(target).toLowerCase().startsWith(path.resolve(dir).toLowerCase())) fs.unlinkSync(lnk);
  } catch {}
}

// Register Aria's name and icon with Windows, so toasts and the taskbar say
// "Aria" with our logo instead of a raw app id or "Electron".
function registerAppIdentity(iconPngPath) {
  if (!isWin) return;
  const key = `HKCU\\Software\\Classes\\AppUserModelId\\${APP_ID}`;
  run('reg', ['add', key, '/v', 'DisplayName', '/t', 'REG_SZ', '/d', 'Aria', '/f']);
  if (iconPngPath) run('reg', ['add', key, '/v', 'IconUri', '/t', 'REG_SZ', '/d', iconPngPath, '/f']);
  run('reg', ['add', key, '/v', 'IconBackgroundColor', '/t', 'REG_SZ', '/d', 'FF0F1115', '/f']);
}

// ---------- detached helper scripts (run after this process exits) ----------
function writeScript(name, body) {
  const dir = path.join(os.tmpdir(), 'aria-update');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  fs.writeFileSync(file, body, 'utf8');
  return file;
}
// Windows command-line quoting for one argument.
function quoteArg(a) {
  a = String(a);
  if (a && !/[\s"]/.test(a)) return a;
  return '"' + a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Start a process that doesn't belong to this app. Windows' process service
// (WMI) creates it, so it keeps running after Aria exits even when Aria was
// started inside a job object that kills its children. Falls back to a plain
// detached spawn if WMI isn't available.
async function launchIndependent(exe, args = [], cwd = path.dirname(exe)) {
  const cmd = [exe, ...args].map(quoteArg).join(' ');
  const r = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
    '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:ARIA_CMD; CurrentDirectory = $env:ARIA_CWD }; exit [int]$r.ReturnValue'],
  { env: { ...process.env, ARIA_CMD: cmd, ARIA_CWD: cwd } });
  if (!r.ok) spawn(exe, args, { detached: true, stdio: 'ignore', cwd }).unref();
  return r.ok;
}
function runDetached(script, args) {
  return launchIndependent(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script, ...args], os.tmpdir());
}

const PORTABLE_SWAP_PS1 = `param([int]$ProcId, [string]$Src, [string]$Dst)
try { Wait-Process -Id $ProcId -Timeout 60 -ErrorAction SilentlyContinue } catch {}
$ok = $false
# The portable launcher keeps the .exe open until it finishes cleaning up, so retry.
for ($i = 0; $i -lt 120; $i++) {
  try { Copy-Item -LiteralPath $Src -Destination $Dst -Force -ErrorAction Stop; $ok = $true; break } catch { Start-Sleep -Milliseconds 500 }
}
if ($ok) { Remove-Item -LiteralPath $Src -Force -ErrorAction SilentlyContinue }
Start-Process -FilePath $Dst
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
`;

const UNINSTALL_PS1 = `param([int]$ProcId, [string]$Dir, [string]$Data, [string]$Tmp)
try { Wait-Process -Id $ProcId -Timeout 60 -ErrorAction SilentlyContinue } catch {}
$nsis = Join-Path $Dir 'Uninstall Aria.exe'
if (Test-Path -LiteralPath $nsis) { try { Start-Process -FilePath $nsis -ArgumentList '/S' -Wait } catch {} }
for ($i = 0; $i -lt 60; $i++) {
  Remove-Item -LiteralPath $Dir -Recurse -Force -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $Dir)) { break }
  Start-Sleep -Milliseconds 500
}
if ($Data -and (Test-Path -LiteralPath $Data)) { Remove-Item -LiteralPath $Data -Recurse -Force -ErrorAction SilentlyContinue }
if ($Tmp -and (Test-Path -LiteralPath $Tmp)) { Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue }
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
`;

// ---------- download with verification ----------
const ALLOWED_HOST = /^(github\.com|([a-z0-9-]+\.)*githubusercontent\.com)$/i;
function download(url, dest, expected, onProgress, hops = 0) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new Error('Bad download address')); }
    if (u.protocol !== 'https:' || !ALLOWED_HOST.test(u.hostname)) return reject(new Error('Download blocked: unexpected host'));
    const req = require('https').get(u, { headers: { 'User-Agent': 'aria-desktop' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (hops > 5) return reject(new Error('Too many redirects'));
        return resolve(download(new URL(res.headers.location, u).href, dest, expected, onProgress, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download failed (HTTP ${res.statusCode})`)); }
      const total = Number(res.headers['content-length']) || expected.size || 0;
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(dest);
      let got = 0, last = 0;
      const t0 = Date.now();
      res.on('data', (c) => {
        got += c.length; hash.update(c);
        const now = Date.now();
        if (now - last > 120) { last = now; onProgress({ got, total, speed: got / Math.max(0.001, (now - t0) / 1000) }); }
      });
      res.pipe(out);
      out.on('finish', () => {
        onProgress({ got, total, speed: 0 });
        if (expected.size && got !== expected.size) return reject(new Error('Download was incomplete'));
        const digest = 'sha256:' + hash.digest('hex');
        if (digest !== expected.digest) return reject(new Error('Download failed its integrity check'));
        resolve(dest);
      });
      res.on('error', reject); out.on('error', reject);
    });
    req.on('error', () => reject(new Error('Network error while downloading')));
    req.setTimeout(30000, () => req.destroy(new Error('Download timed out')));
  });
}

function pickAsset(release, kind) {
  const want = kind === 'portable' ? /-portable\.exe$/i : /-setup\.exe$/i;
  return (release.assets || []).find((a) => want.test(a.name)) || null;
}

// ---------- the flow window ----------
let flowWin = null;
let flowState = {};
let ctx = {};
const send = (data) => { if (flowWin && !flowWin.isDestroyed()) flowWin.webContents.send('flow:progress', data); };
const ours = (e) => flowWin && !flowWin.isDestroyed() && e.sender === flowWin.webContents;

function openFlow(mode, extra = {}) {
  flowState = { mode, version: app.getVersion(), ...extra };
  if (flowWin && !flowWin.isDestroyed()) { publicState().then((st) => { if (flowWin && !flowWin.isDestroyed()) flowWin.webContents.send('flow:reset', st); }); flowWin.show(); flowWin.focus(); return flowWin; }
  flowWin = new BrowserWindow({
    width: 760, height: mode === 'install' || mode === 'update' ? 540 : 500, resizable: false, maximizable: false, frame: false, show: false,
    backgroundColor: '#0d0f13', title: mode === 'uninstall' ? 'Uninstall Aria' : mode === 'update' ? 'Aria update' : 'Aria Setup',
    icon: path.join(__dirname, 'assets', isWin ? 'icon.ico' : 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload-flow.js') },
  });
  flowWin.setMenuBarVisibility(false);
  flowWin.loadFile(path.join(__dirname, 'flow.html'));
  flowWin.once('ready-to-show', () => (extra.background ? flowWin.showInactive() : flowWin.show()));
  flowWin.webContents.on('will-navigate', (e) => e.preventDefault());
  flowWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  flowWin.on('closed', () => {
    flowWin = null;
    if (flowState.mode !== 'update' && !flowState.busy) app.exit(0);
  });
  return flowWin;
}

async function publicState() {
  const s = flowState;
  // Is Tailscale here already? Asked once per window, for the install and update screens.
  if ((s.mode === 'install' || s.mode === 'update') && !s.tailscale) {
    try { const d = await tailscale().detect(); s.tailscale = { installed: !!d.installed }; } catch { s.tailscale = { installed: false }; }
  }
  return {
    tailscale: s.tailscale || null, tsAskDismissed: s.mode === 'update' ? !!(ctx.getSetting && ctx.getSetting('tailscaleAskDismissed')) : false,
    mode: s.mode, version: s.version, latest: s.latest, releaseUrl: s.releaseUrl, notes: s.notes, dir: s.dir || defaultDir(),
    kind: installKind(), existing: s.dir ? fs.existsSync(path.join(s.dir, EXE)) : fs.existsSync(path.join(defaultDir(), EXE)),
    canAuto: s.canAuto, releaseUrl: s.releaseUrl,
  };
}

let ipcReady = false;
function setupIpc() {
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.handle('flow:state', (e) => (ours(e) ? publicState() : null));
  ipcMain.on('flow:window', (e, what) => {
    if (!ours(e)) return;
    if (what === 'minimize') flowWin.minimize();
    if (what === 'close' && !flowState.busy) flowWin.close();
  });
  ipcMain.handle('flow:browse', async (e) => {
    if (!ours(e)) return null;
    const r = await dialog.showOpenDialog(flowWin, { title: 'Choose where to install Aria', properties: ['openDirectory', 'createDirectory'], defaultPath: flowState.dir || defaultDir() });
    if (r.canceled || !r.filePaths[0]) return null;
    let dir = r.filePaths[0];
    if (path.basename(dir).toLowerCase() !== 'aria') dir = path.join(dir, 'Aria');
    flowState.dir = dir;
    return await publicState();
  });
  ipcMain.handle('flow:install', (e, opts) => (ours(e) ? doInstall(opts || {}) : null));
  ipcMain.handle('flow:uninstall', (e, opts) => (ours(e) ? doUninstall(opts || {}) : null));
  ipcMain.handle('flow:update', (e, opts) => (ours(e) ? (flowState.mode === 'download' ? doDownload() : doUpdate(opts || {})) : null));
  ipcMain.on('flow:cancel-tailscale', (e) => { if (ours(e) && tsAbort) tsAbort.abort(); });
  ipcMain.on('flow:skip', (e) => { if (ours(e)) { ctx.setSetting?.('skippedVersion', flowState.latest); flowWin.close(); } });
  ipcMain.on('flow:release', (e) => { if (ours(e) && flowState.releaseUrl) shell.openExternal(flowState.releaseUrl); });
  ipcMain.on('flow:launch', (e) => {
    if (!ours(e)) return;
    const exe = path.join(flowState.dir || defaultDir(), EXE);
    flowState.busy = false;
    (fs.existsSync(exe) ? launchIndependent(exe) : Promise.resolve()).finally(() => setTimeout(() => app.exit(0), 200));
  });
  ipcMain.on('flow:done', (e) => { if (ours(e)) { flowState.busy = false; flowWin.close(); } });
}

// ---------- install / apply update ----------
async function doInstall(opts) {
  const dir = flowState.dir || defaultDir();
  const exe = path.join(dir, EXE);
  flowState.busy = true;
  try {
    send({ step: 'close', state: 'active' });
    if (flowState.waitPid) await waitForExit(flowState.waitPid);
    if (fs.existsSync(exe)) await closeAriaIn(dir);
    send({ step: 'close', state: 'done' });

    send({ step: 'copy', state: 'active' });
    await fs.promises.mkdir(dir, { recursive: true });
    const bytes = await copyApp(dir, (p) => send({ step: 'copy', pct: p }));
    fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ version: app.getVersion(), installedAt: new Date().toISOString() }));
    send({ step: 'copy', state: 'done' });

    send({ step: 'shortcuts', state: 'active' });
    if (flowState.mode === 'install') {
      if (opts.startMenu !== false) createShortcut(path.join(startMenuDir(), 'Aria.lnk'), exe, dir);
      if (opts.desktop) createShortcut(path.join(app.getPath('desktop'), 'Aria.lnk'), exe, dir);
      app.setLoginItemSettings({ openAtLogin: !!opts.startup, path: exe });
      if (opts.startup) ctx.writeUserSetting?.('startWithWindows', true);
    }
    send({ step: 'shortcuts', state: 'done' });

    send({ step: 'register', state: 'active' });
    // An install made by the old NSIS installer keeps its own Apps-list entry.
    if (!fs.existsSync(path.join(dir, 'Uninstall Aria.exe'))) {
      await regAdd('DisplayName', 'REG_SZ', 'Aria Desktop');
      await regAdd('DisplayVersion', 'REG_SZ', app.getVersion());
      await regAdd('Publisher', 'REG_SZ', 'Aria Desktop');
      await regAdd('DisplayIcon', 'REG_SZ', `"${exe}",0`);
      await regAdd('InstallLocation', 'REG_SZ', dir);
      await regAdd('UninstallString', 'REG_SZ', `"${exe}" --uninstall`);
      await regAdd('QuietUninstallString', 'REG_SZ', `"${exe}" --uninstall`);
      await regAdd('URLInfoAbout', 'REG_SZ', `https://github.com/${REPO}`);
      await regAdd('EstimatedSize', 'REG_DWORD', Math.round(bytes / 1024));
      await regAdd('NoModify', 'REG_DWORD', 1);
      await regAdd('NoRepair', 'REG_DWORD', 1);
    }
    send({ step: 'register', state: 'done' });
    // Last, and optional: Aria is fully installed whatever happens here.
    if (flowState.mode === 'install' && opts.tailscale === true) {
      const r = await installTailscaleStep();
      // Aria's next start guides the user to sign in to Tailscale (never signs in for them).
      if (r.result === 'installed') ctx.writeUserSetting?.('tailscaleGuidePending', true);
    }
    flowState.busy = false;
    send({ done: true, tailscale: flowState.tsResult || null });
    if (flowState.mode === 'apply') setTimeout(() => { // updates relaunch on their own
      launchIndependent(exe).finally(() => app.exit(0));
    }, 1600);
    return { ok: true };
  } catch (err) {
    flowState.busy = false;
    send({ error: String(err.message || err) });
    return { ok: false };
  }
}

// ---------- uninstall ----------
async function doUninstall(opts) {
  const dir = flowState.dir;
  if (!looksLikeAriaDir(dir)) { send({ error: "This doesn't look like an Aria install folder, so nothing was removed." }); return { ok: false }; }
  const exe = path.join(dir, EXE);
  flowState.busy = true;
  try {
    send({ step: 'close', state: 'active' });
    await closeAriaIn(dir);
    send({ step: 'close', state: 'done' });

    send({ step: 'shortcuts', state: 'active' });
    removeShortcutIfOurs(path.join(startMenuDir(), 'Aria.lnk'), dir);
    removeShortcutIfOurs(path.join(app.getPath('desktop'), 'Aria.lnk'), dir);
    removeShortcutIfOurs(path.join(os.homedir(), 'Desktop', 'Aria.lnk'), dir);
    app.setLoginItemSettings({ openAtLogin: false, path: exe });
    send({ step: 'shortcuts', state: 'done' });

    send({ step: 'register', state: 'active' });
    await run('reg', ['delete', UNINSTALL_KEY, '/f']);
    await run('reg', ['delete', `HKCU\\Software\\Classes\\AppUserModelId\\${APP_ID}`, '/f']);
    send({ step: 'register', state: 'done' });

    send({ step: 'files', state: 'active' });
    // Only ever erase Aria's own data folder (%APPDATA%\aria-desktop).
    const data = opts.wipeData && ctx.realUserData && path.basename(ctx.realUserData).toLowerCase() === 'aria-desktop'
      && path.resolve(path.dirname(ctx.realUserData)).toLowerCase() === path.resolve(app.getPath('appData')).toLowerCase() ? ctx.realUserData : '';
    const script = writeScript(`aria-uninstall-${Date.now()}.ps1`, UNINSTALL_PS1);
    // PowerShell rejects empty values for -File parameters, so only pass the ones we have.
    const args = ['-ProcId', String(process.pid), '-Dir', dir, '-Tmp', app.getPath('userData')];
    if (data) args.push('-Data', data);
    await runDetached(script, args);
    await new Promise((r) => setTimeout(r, 500));
    send({ step: 'files', state: 'done' });
    flowState.busy = false;
    send({ done: true });
    return { ok: true };
  } catch (err) {
    flowState.busy = false;
    send({ error: String(err.message || err) });
    return { ok: false };
  }
}

// ---------- update ----------
// "Update" in the running app: start a separate updater process and close Aria
// straight away. The updater shows its own window, downloads, verifies,
// installs and reopens Aria.
async function doUpdate(opts = {}) {
  if (opts.dontAsk === true) ctx.setSetting?.('tailscaleAskDismissed', true);
  // Optional Tailscale first, in this window. Its outcome never blocks the update.
  if (opts.tailscale === true && !flowState.tsResult) {
    flowState.busy = true;
    try { await installTailscaleStep(); } finally { flowState.busy = false; }
    if (flowState.tsResult.result === 'installed') ctx.setSetting?.('tailscaleGuidePending', true);
  }
  const kind = installKind();
  const asset = flowState.asset;
  if (!asset || !asset.digest || kind === 'dev') { if (flowState.releaseUrl) shell.openExternal(flowState.releaseUrl); return { ok: false, manual: true }; }
  const target = kind === 'portable' ? portableFile : appDir();
  // Portable builds run from a temp copy their launcher deletes on exit, so start the launcher itself.
  const exe = kind === 'portable' ? portableFile : process.execPath;
  // Electron refuses command lines that mix a web address with other values, so the job goes in a file.
  const jobDir = path.join(os.tmpdir(), 'aria-update');
  fs.mkdirSync(jobDir, { recursive: true });
  const job = path.join(jobDir, `job-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(job, JSON.stringify({ url: asset.url, digest: asset.digest, size: asset.size,
    latest: String(flowState.latest), kind, target, waitPid: process.pid }));
  await launchIndependent(exe, ['--download-update', job]);
  ctx.beforeQuit?.();
  setTimeout(() => app.exit(0), 100);
  return { ok: true };
}

// Runs in the updater process.
async function doDownload() {
  const { asset, kind, target, waitPid } = flowState;
  const dir = path.join(os.tmpdir(), 'aria-update');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `Aria-${flowState.latest}-${kind === 'portable' ? 'portable' : 'Setup'}.exe`);
  flowState.busy = true;
  try {
    send({ step: 'close', state: 'active' });
    if (waitPid) await waitForExit(waitPid, 15000);
    send({ step: 'close', state: 'done' });

    send({ step: 'download', state: 'active' });
    await download(asset.url, file, asset, (p) => send({ step: 'download', ...p, pct: p.total ? p.got / p.total : 0 }));
    send({ step: 'download', state: 'done' });
    send({ step: 'verify', state: 'done' }); // download() rejects a file whose SHA-256 doesn't match

    send({ step: 'install', state: 'active' });
    if (kind === 'portable') {
      const script = writeScript(`aria-swap-${Date.now()}.ps1`, PORTABLE_SWAP_PS1);
      await runDetached(script, ['-ProcId', String(process.pid), '-Src', file, '-Dst', target]);
    } else {
      // The new build installs itself over this folder once this updater has exited.
      await launchIndependent(file, ['--apply-update', '--dir', target, '--wait-pid', String(process.pid)]);
    }
    send({ step: 'install', state: 'done' });
    flowState.busy = false;
    send({ done: true });
    setTimeout(() => app.exit(0), 1400);
    return { ok: true };
  } catch (err) {
    flowState.busy = false;
    try { fs.unlinkSync(file); } catch {}
    send({ error: String(err.message || err) });
    return { ok: false };
  }
}

// ---------- public API ----------
// Called by main.js when this process should be a setup/uninstall/update flow.
function runFlow(mode, context) {
  ctx = context || {};
  setupIpc();
  const extra = {};
  if (mode === 'uninstall') extra.dir = appDir();
  if (mode === 'install' && argValue('--dir') && path.isAbsolute(argValue('--dir'))) extra.dir = argValue('--dir');
  if (mode === 'download') {
    let job = {};
    const jobFile = argValue('--download-update');
    const jobDir = path.resolve(os.tmpdir(), 'aria-update');
    if (jobFile && path.resolve(path.dirname(jobFile)) === jobDir) {
      try { job = JSON.parse(fs.readFileSync(jobFile, 'utf8')); fs.unlinkSync(jobFile); } catch {}
    }
    const size = Number(job.size), digest = String(job.digest || ''), kind = job.kind;
    extra.asset = { url: String(job.url || ''), digest, size };
    extra.latest = String(job.latest || '').replace(/[^0-9.]/g, '');
    extra.kind = kind; extra.target = String(job.target || '');
    extra.releaseUrl = `https://github.com/${REPO}/releases/latest`;
    extra.waitPid = Number(job.waitPid) || 0;
    const okTarget = kind === 'portable' ? /\.exe$/i.test(extra.target) && path.isAbsolute(extra.target) : looksLikeAriaDir(extra.target);
    extra.invalid = !(/^sha256:[0-9a-f]{64}$/.test(digest) && size > 0 && ['portable', 'installed'].includes(kind) && okTarget);
  }
  if (mode === 'apply') {
    extra.dir = argValue('--dir');
    extra.waitPid = Number(argValue('--wait-pid')) || 0;
    if (!extra.dir || !looksLikeAriaDir(extra.dir)) extra.dir = defaultDir();
  }
  app.whenReady().then(() => {
    openFlow(mode, extra);
    if (mode === 'apply') flowWin.webContents.once('did-finish-load', () => setTimeout(() => doInstall({}), 500));
    if (mode === 'download') flowWin.webContents.once('did-finish-load', () => setTimeout(() => {
      if (flowState.invalid) send({ error: 'This update request was incomplete, so nothing was downloaded. Open Aria and try again.' });
      else doDownload();
    }, 450));
  });
}

// Called by the running app when a newer release exists.
function showUpdate(release, context) {
  ctx = context || ctx;
  setupIpc();
  const kind = installKind();
  const asset = pickAsset(release, kind);
  openFlow('update', {
    latest: release.latest, notes: release.notes || '', releaseUrl: release.url,
    asset, canAuto: kind !== 'dev' && !!(asset && asset.digest), background: !!release.background,
  });
}

// Start the uninstaller as its own process (it can't delete a running app).
async function launchUninstall(context) {
  if (installKind() !== 'installed') return false;
  await launchIndependent(process.execPath, ['--uninstall']);
  context?.beforeQuit?.();
  setTimeout(() => app.exit(0), 100);
  return true;
}

// True while the setup/update window is open (an update may be downloading).
const flowOpen = () => !!(flowWin && !flowWin.isDestroyed());
module.exports = { detectFlow, runFlow, showUpdate, launchUninstall, installKind, registerAppIdentity, download, APP_ID, flowOpen };
