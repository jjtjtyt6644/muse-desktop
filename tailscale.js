'use strict';
// Tailscale for the GUI Bridge: find it, and (optionally, with the user's say-so) install it.
// Aria never ships Tailscale: the official installer is downloaded from tailscale.com,
// its Authenticode signature must be valid and belong to Tailscale Inc., and Windows
// asks the user for admin rights before it runs. Aria never uninstalls Tailscale.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFile } = require('child_process');
const core = require('./bridge-core');

const MSI_URL = 'https://pkgs.tailscale.com/stable/tailscale-setup-latest-amd64.msi';
const ALLOWED_HOST = /^([a-z0-9-]+\.)*tailscale\.com$/i;
const POWERSHELL = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const MAX_BYTES = 300 * 1048576;

// Development only: pretend things went a certain way, to test the screens.
// Comma-separated: missing, declined, fail-download, bad-signature, no-install (verify for real, then skip running it)
const TEST = new Set(!app.isPackaged ? String(process.env.ARIA_TS_TEST || '').split(',').filter(Boolean) : []);

const run = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { windowsHide: true, timeout: opts.timeout || 20000, ...opts }, (err, stdout, stderr) =>
    resolve({ ok: !err, code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || ''), err: String(stderr || '') }));
});

function exePath() {
  const dirs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
  for (const d of dirs) { const p = path.join(d, 'Tailscale', 'tailscale.exe'); if (fs.existsSync(p)) return p; }
  return null;
}

// Installed = the program, the Windows service, or a Tailscale (100.64.0.0/10) address exists.
async function detect() {
  const ip = core.findTailscaleIp(os.networkInterfaces());
  if (TEST.has('missing')) return { installed: false, exe: null, service: false, ip: null };
  const exe = exePath();
  const sc = await run('sc.exe', ['query', 'Tailscale'], { timeout: 5000 });
  const service = sc.ok && /SERVICE_NAME/i.test(sc.out);
  return { installed: !!(exe || service || ip), exe, service, ip };
}

function download(dest, onProgress, signal, url = MSI_URL, hops = 0) {
  return new Promise((resolve, reject) => {
    if (TEST.has('fail-download')) return setTimeout(() => reject(new Error('Could not reach tailscale.com (test)')), 600);
    let u;
    try { u = new URL(url); } catch { return reject(new Error('Bad download address')); }
    if (u.protocol !== 'https:' || !ALLOWED_HOST.test(u.hostname)) return reject(new Error('Download blocked: it did not come from tailscale.com'));
    if (signal && signal.aborted) return reject(Object.assign(new Error('Cancelled'), { cancelled: true }));
    const req = https.get(u, { headers: { 'User-Agent': 'aria-desktop' } }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (hops > 5) return reject(new Error('Too many redirects'));
        return resolve(download(dest, onProgress, signal, new URL(res.headers.location, u).href, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`Download failed (HTTP ${res.statusCode})`)); }
      const total = Number(res.headers['content-length']) || 0;
      if (total > MAX_BYTES) { res.resume(); return reject(new Error('The download was unexpectedly large')); }
      const out = fs.createWriteStream(dest);
      let got = 0, last = 0;
      const t0 = Date.now();
      res.on('data', (c) => {
        got += c.length;
        if (got > MAX_BYTES) req.destroy(new Error('The download was unexpectedly large'));
        const now = Date.now();
        if (now - last > 120) { last = now; onProgress && onProgress({ got, total, speed: got / Math.max(0.001, (now - t0) / 1000) }); }
      });
      res.pipe(out);
      out.on('finish', () => { onProgress && onProgress({ got, total, speed: 0 }); if (total && got !== total) return reject(new Error('The download was incomplete')); resolve(dest); });
      res.on('error', reject); out.on('error', reject);
    });
    const abort = () => req.destroy(Object.assign(new Error('Cancelled'), { cancelled: true }));
    if (signal) signal.addEventListener('abort', abort, { once: true });
    req.on('error', (e) => reject(e.cancelled ? e : new Error(e.message && /timed out/i.test(e.message) ? e.message : 'Network error while downloading Tailscale')));
    req.setTimeout(30000, () => req.destroy(new Error('Download timed out')));
  });
}

// Windows checks the file's Authenticode signature; it must be valid and issued to Tailscale Inc.
async function verify(file) {
  if (TEST.has('bad-signature')) return { ok: false, reason: 'The signature is not from Tailscale Inc. (test)' };
  const r = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
    "$s = Get-AuthenticodeSignature -LiteralPath $env:ARIA_TS_FILE; [pscustomobject]@{ Status = [string]$s.Status; Subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress"],
  { env: { ...process.env, ARIA_TS_FILE: file }, timeout: 30000 });
  let j = null;
  try { j = JSON.parse(r.out.trim()); } catch {}
  if (!j) return { ok: false, reason: 'Windows could not check the signature' };
  const org = /(^|,\s*)O="?Tailscale Inc\.?"?(,|$)/i.test(j.Subject) || /(^|,\s*)CN="?Tailscale Inc\.?"?(,|$)/i.test(j.Subject);
  if (j.Status !== 'Valid') return { ok: false, reason: `The signature is not valid (${j.Status || 'missing'})`, subject: j.Subject };
  if (!org) return { ok: false, reason: 'The file is signed, but not by Tailscale Inc.', subject: j.Subject };
  return { ok: true, subject: j.Subject };
}

// Runs the MSI through Windows' admin prompt. Never throws.
async function runInstaller(file) {
  if (TEST.has('declined')) return { result: 'declined' };
  if (TEST.has('no-install')) return { result: 'installed', test: true };
  const r = await run(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command',
    "try { $p = Start-Process -FilePath msiexec.exe -ArgumentList @('/i', ('\"' + $env:ARIA_TS_FILE + '\"'), '/passive', '/norestart') -Verb RunAs -Wait -PassThru -ErrorAction Stop; exit $p.ExitCode } catch { exit 1223 }"],
  { env: { ...process.env, ARIA_TS_FILE: file }, timeout: 20 * 60000 });
  // 0 ok, 3010 ok but restart later, 1223 admin prompt declined, 1602 cancelled in the installer.
  if (r.code === 0 || r.code === 3010) return { result: 'installed', restart: r.code === 3010 };
  if (r.code === 1223) return { result: 'declined' };
  if (r.code === 1602) return { result: 'cancelled' };
  return { result: 'failed', code: r.code };
}

const MESSAGES = {
  installed: 'Tailscale is installed. Sign in from its tray icon when you set up GUI Bridge.',
  already: 'Tailscale is already installed.',
  declined: 'Tailscale wasn\'t installed: the admin prompt was declined. You can install it later from Settings → GUI Bridge.',
  cancelled: 'Tailscale wasn\'t installed: you cancelled it. You can install it later from Settings → GUI Bridge.',
};

// Download, verify, install. onStep({ phase: 'download'|'verify'|'install', got, total, speed }).
// Resolves { result, message }; result is installed | already | declined | cancelled | failed. Never throws.
async function install({ onStep, signal } = {}) {
  const step = (d) => { try { onStep && onStep(d); } catch {} };
  try {
    const found = await detect();
    if (found.installed) return { result: 'already', message: MESSAGES.already };
    // A fresh folder with a random name, so nothing can plant or predict the file.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aria-tailscale-'));
    const file = path.join(dir, 'tailscale-setup.msi');
    const sha = () => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    try {
      step({ phase: 'download', got: 0, total: 0 });
      await download(file, (p) => step({ phase: 'download', ...p }), signal);
      step({ phase: 'verify' });
      const before = sha();
      const v = await verify(file);
      if (!v.ok) return { result: 'failed', message: `Tailscale wasn't installed: the download failed its safety check. ${v.reason}.` };
      if (signal && signal.aborted) return { result: 'cancelled', message: MESSAGES.cancelled };
      // The file Windows is about to run must be the exact file that passed the check.
      if (sha() !== before) return { result: 'failed', message: 'Tailscale wasn\'t installed: the downloaded file changed after it was checked.' };
      step({ phase: 'install' });
      const r = await runInstaller(file);
      if (r.result === 'failed') return { result: 'failed', message: `Tailscale's installer stopped with an error (code ${r.code}). Aria works without it; try again from Settings → GUI Bridge.` };
      return { ...r, message: MESSAGES[r.result] + (r.restart ? ' Windows may need a restart to finish.' : '') };
    } finally { setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }, 2000); }
  } catch (e) {
    if (e && e.cancelled) return { result: 'cancelled', message: MESSAGES.cancelled };
    return { result: 'failed', message: `Tailscale wasn't installed: ${e && e.message ? e.message : 'something went wrong'}. Aria works without it.` };
  }
}

module.exports = { detect, install, download, verify, exePath, MSI_URL, TEST };
