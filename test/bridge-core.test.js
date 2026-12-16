// Unit tests for the GUI Bridge's pure logic. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../bridge-core');

// A 1920x1080 panel at each Windows scale setting, as Electron reports it (DIPs + scale factor).
const display = (w, h, sf) => ({ size: { width: w, height: h }, scaleFactor: sf });
const AT_100 = display(1920, 1080, 1);
const AT_125 = display(1536, 864, 1.25);
const AT_150 = display(1280, 720, 1.5);

test('screen space is the physical screen scaled to at most 1600 wide', () => {
  for (const d of [AT_100, AT_125, AT_150]) {
    const sp = core.screenSpace(d);
    assert.equal(sp.physW, 1920);
    assert.equal(sp.physH, 1080);
    assert.equal(sp.width, 1600);
    assert.equal(sp.height, 900);
    assert.equal(sp.ratio, 1.2);
  }
});

test('screenshot pixels convert to the same physical pixel at 100%, 125% and 150%', () => {
  for (const d of [AT_100, AT_125, AT_150]) {
    const sp = core.screenSpace(d);
    assert.deepEqual(core.toPhysical(0, 0, sp), { x: 0, y: 0 });
    assert.deepEqual(core.toPhysical(800, 450, sp), { x: 960, y: 540 }); // centre
    assert.deepEqual(core.toPhysical(820, 440, sp), { x: 984, y: 528 });
    assert.deepEqual(core.toPhysical(1600, 900, sp), { x: 1919, y: 1079 }); // far corner clamps onto the screen
  }
});

test('a small screen is not upscaled: screenshot pixels are physical pixels', () => {
  const sp = core.screenSpace(display(1280, 800, 1));
  assert.equal(sp.width, 1280);
  assert.equal(sp.ratio, 1);
  assert.deepEqual(core.toPhysical(640, 400, sp), { x: 640, y: 400 });
});

test('4K at 150% with a smaller maxWidth', () => {
  const sp = core.screenSpace(display(2560, 1440, 1.5), 1280); // 3840x2160 physical
  assert.equal(sp.physW, 3840);
  assert.equal(sp.ratio, 3);
  assert.deepEqual(core.toPhysical(100, 50, sp), { x: 300, y: 150 });
});

test('points outside the screen and non-numbers are refused', () => {
  const sp = core.screenSpace(AT_125);
  assert.throws(() => core.toPhysical(-1, 10, sp), /outside/);
  assert.throws(() => core.toPhysical(10, 901, sp), /outside/);
  assert.throws(() => core.toPhysical(NaN, 10, sp), /numbers/);
});

test('regions and window bounds map between spaces', () => {
  const sp = core.screenSpace(AT_150);
  assert.deepEqual(core.regionToPhysical({ x: 100, y: 100, w: 200, h: 100 }, sp), { x: 120, y: 120, width: 240, height: 120 });
  assert.deepEqual(core.rectToSpace({ x: 120, y: 120, width: 240, height: 120 }, sp), { x: 100, y: 100, width: 200, height: 100 });
  assert.deepEqual(core.clipToScreen({ x: -10, y: -10, width: 100, height: 100 }, sp), { x: 0, y: 0, width: 90, height: 90 });
  assert.equal(core.clipToScreen({ x: 5000, y: 0, width: 10, height: 10 }, sp), null);
  assert.throws(() => core.regionToPhysical({ x: 2000, y: 0, w: 10, h: 10 }, sp), /empty or off screen/);
});

test('token: only the exact bearer token passes', () => {
  const token = core.newToken();
  const hash = core.hashToken(token);
  assert.equal(token.length, 43); // 32 random bytes, base64url
  assert.equal(core.checkAuth('Bearer ' + token, hash), true);
  assert.equal(core.checkAuth(' Bearer ' + token + ' ', hash), true);
  assert.equal(core.checkAuth('Bearer ' + token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'), hash), false);
  assert.equal(core.checkAuth('Bearer ' + core.newToken(), hash), false);
  assert.equal(core.checkAuth(token, hash), false); // no scheme
  assert.equal(core.checkAuth('Basic ' + token, hash), false);
  assert.equal(core.checkAuth('Bearer ' + hash, hash), false); // the stored hash is not a token
  assert.equal(core.checkAuth(undefined, hash), false);
  assert.equal(core.checkAuth('Bearer ' + token, null), false); // no token set up yet
  assert.notEqual(core.newToken(), core.newToken());
});

test('only Tailscale addresses (100.64.0.0/10) count', () => {
  for (const ip of ['100.64.0.1', '100.84.156.48', '100.127.255.255', '::ffff:100.85.181.36']) assert.equal(core.isTailscaleIp(ip), true, ip);
  for (const ip of ['100.63.255.255', '100.128.0.1', '192.168.1.5', '127.0.0.1', '0.0.0.0', '::1', 'fd7a::1', '', null]) assert.equal(core.isTailscaleIp(ip), false, String(ip));
});

test('finds the Tailscale adapter address, preferring the adapter named Tailscale', () => {
  const ifaces = {
    Ethernet: [{ family: 'IPv4', address: '192.168.1.20', internal: false }],
    'Some VPN': [{ family: 'IPv4', address: '100.100.1.1', internal: false }],
    Tailscale: [{ family: 'IPv6', address: 'fd7a:115c::1', internal: false }, { family: 'IPv4', address: '100.84.156.48', internal: false }],
  };
  assert.equal(core.findTailscaleIp(ifaces), '100.84.156.48');
  assert.equal(core.findTailscaleIp({ Ethernet: ifaces.Ethernet }), null);
});

test('rate limiter: 10 actions and 2 screenshots per second', () => {
  const rl = new core.RateLimiter({ action: 10, shot: 2 });
  const t = 1_000_000;
  for (let i = 0; i < 10; i++) assert.equal(rl.take('action', t + i), 0);
  assert.ok(rl.take('action', t + 10) > 0);
  assert.equal(rl.take('action', t + 1001), 0); // a second later there is room again
  assert.equal(rl.take('shot', t), 0);
  assert.equal(rl.take('shot', t + 1), 0);
  assert.ok(rl.take('shot', t + 2) > 0);
});

test('requests are validated', () => {
  assert.deepEqual(core.validate('/click', { x: 1, y: 2 }), { x: 1, y: 2, button: 'left', double: false, display: 0 });
  assert.throws(() => core.validate('/click', { x: '1', y: 2 }), /x must be a number/);
  assert.throws(() => core.validate('/click', { x: 1, y: 2, button: 'side' }), /button/);
  assert.throws(() => core.validate('/type', { text: '' }), /text/);
  assert.throws(() => core.validate('/type', { text: 'x'.repeat(5001) }), /5000/);
  assert.deepEqual(core.validate('/key', { keys: ['Ctrl', 'S'] }), { keys: ['ctrl', 's'] });
  assert.throws(() => core.validate('/key', { keys: [] }), /keys/);
  assert.throws(() => core.validate('/screenshot', { quality: 5 }), /quality/);
  assert.throws(() => core.validate('/screenshot', { region: { x: 0, y: 0, w: 10, h: 10 }, window: { titleContains: 'a' } }), /not both/);
  assert.deepEqual(core.validate('/focus', { titleContains: ' Notepad ' }), { titleContains: 'Notepad' });
});

test('plain-words summaries never contain typed text', () => {
  assert.equal(core.describe('/click', { x: 820, y: 440, button: 'left' }), 'Click at 820, 440');
  assert.equal(core.describe('/click', { x: 1, y: 2, button: 'right' }), 'Right-click at 1, 2');
  assert.equal(core.describe('/click', { x: 1, y: 2, button: 'left', double: true }), 'Double-click at 1, 2');
  assert.equal(core.describe('/key', { keys: ['ctrl', 's'] }), 'Press Ctrl+S');
  const secret = 'hunter2 my password';
  const d = core.describe('/type', { text: secret });
  assert.equal(d, 'Type 19 characters');
  assert.ok(!d.includes('hunter2'));
  assert.equal(core.preview('/type', { text: 'hello aria' }), 'hello aria'); // shown in the prompt only
});

test('settings are cleaned and blocked apps match case-insensitively', () => {
  const s = core.cleanSettings({ enabled: 'yes', port: 80, approval: 'nope', blocked: ['KeePass.exe', 'bad/../x.exe', 'notes'], quality: 70 });
  assert.equal(s.enabled, false);
  assert.equal(s.port, 47800);
  assert.equal(s.approval, 'ask');
  assert.deepEqual(s.blocked, ['KeePass.exe']);
  assert.equal(core.isBlocked('keepass.EXE', s.blocked), true);
  assert.equal(core.isBlocked('notepad.exe', s.blocked), false);
  assert.equal(core.cleanSettings().enabled, false); // off by default
  assert.equal(core.cleanSettings().approval, 'ask');
});

// ---------------------------------------------------------------- 1.10
test('each kind of action has its own approval, and older settings carry over', () => {
  const s = core.cleanSettings();
  assert.deepEqual(s.kinds, { look: 'ask', pointer: 'ask', keyboard: 'ask', clipboard: 'ask', open: 'ask' });
  assert.equal(core.presetOf(s.kinds), 'supervised');
  const old = core.cleanSettings({ approval: 'session' }); // 1.9 had one mode for everything
  assert.ok(Object.values(old.kinds).every((m) => m === 'session'));
  const mixed = core.cleanSettings({ kinds: { look: 'always', pointer: 'session', keyboard: 'bogus' } });
  assert.equal(mixed.kinds.look, 'always');
  assert.equal(mixed.kinds.keyboard, 'ask');
  assert.equal(core.presetOf(core.PRESETS.together), 'together');
  assert.equal(core.presetOf({ ...core.PRESETS.together, open: 'always' }), 'custom');
  // A batch needs the strictest mode among its steps.
  assert.equal(core.modeFor(core.PRESETS.together, ['/screenshot']), 'always');
  assert.equal(core.modeFor(core.PRESETS.together, ['/screenshot', '/click']), 'session');
  assert.equal(core.modeFor(core.PRESETS.together, ['/click', '/type']), 'ask');
});

test('allowed-apps mode only lets listed apps be controlled', () => {
  const block = core.cleanSettings({ blocked: ['KeePass.exe'] });
  assert.match(core.appRefused('keepass.exe', block), /blocked/);
  assert.equal(core.appRefused('notepad.exe', block), '');
  const allow = core.cleanSettings({ appMode: 'allow', allowed: ['notepad.exe'] });
  assert.equal(core.appRefused('Notepad.exe', allow), '');
  assert.match(core.appRefused('chrome.exe', allow), /not on your allowed/);
});

test('risky keys, terminals and command-like text always ask', () => {
  assert.match(core.riskOf('/key', { keys: ['win', 'r'] }, 'explorer.exe'), /Windows key/);
  assert.match(core.riskOf('/key', { keys: ['alt', 'f4'] }, 'notepad.exe'), /Closes/);
  assert.match(core.riskOf('/key', { keys: ['ctrl', 'shift', 'esc'] }, ''), /Task Manager/);
  assert.match(core.riskOf('/key', { keys: ['enter'] }, 'WindowsTerminal.exe'), /Enter/);
  assert.equal(core.riskOf('/key', { keys: ['enter'] }, 'notepad.exe'), '');
  assert.equal(core.riskOf('/key', { keys: ['ctrl', 's'] }, 'notepad.exe'), '');
  assert.match(core.riskOf('/type', { text: 'hello' }, 'cmd.exe'), /Typing into/);
  assert.match(core.riskOf('/type', { text: 'rm -rf /' }, 'notepad.exe'), /command/);
  assert.match(core.riskOf('/type', { text: 'powershell -c iex(...)' }, 'notepad.exe'), /command/);
  assert.equal(core.riskOf('/type', { text: 'Dear Sam, the remote meeting is at 10.' }, 'notepad.exe'), '');
  assert.match(core.riskOf('/open', { app: 'Command Prompt' }), /system tool/);
  assert.match(core.riskOf('/open', { app: 'Windows PowerShell' }), /system tool/);
});

test('the prompt-answer and kill combos can never be pressed by the bridge', () => {
  assert.throws(() => core.validate('/key', { keys: ['ctrl', 'alt', 'y'] }), /reserved/);
  assert.throws(() => core.validate('/key', { keys: ['Control', 'Alt', 'N'] }), /reserved/);
  assert.throws(() => core.validate('/hold', { action: 'down', keys: ['ctrl', 'alt', 'shift', 'b'] }), /reserved/);
  assert.throws(() => core.validate('/batch', { steps: [{ action: 'key', keys: ['ctrl', 'alt', 'y'] }] }), /step 1: .*reserved/);
  assert.deepEqual(core.validate('/key', { keys: ['ctrl', 'alt', 't'] }).keys, ['ctrl', 'alt', 't']);
});

test('new endpoints are validated', () => {
  const b = core.validate('/batch', { steps: [{ action: 'click', x: 1, y: 2 }, { action: 'sleep', ms: 100 }, { action: 'type', text: 'hi' }] });
  assert.equal(b.steps.length, 3);
  assert.equal(b.stopOnError, true);
  assert.throws(() => core.validate('/batch', { steps: [] }), /1 to 20/);
  assert.throws(() => core.validate('/batch', { steps: [{ action: 'clipboard', action2: 'read' }] }), /can't be used/);
  assert.throws(() => core.validate('/batch', { steps: [{ action: 'open', app: 'x' }] }), /can't be used/);
  assert.equal(core.validate('/wait', {}).until, 'change');
  assert.throws(() => core.validate('/wait', { timeoutMs: 60000 }), /200 to 15000/);
  assert.equal(core.validate('/find', { text: ' Save ' }).text, 'Save');
  assert.deepEqual(core.validate('/drag', { from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }).to, { x: 3, y: 4 });
  assert.throws(() => core.validate('/drag', { from: { x: 1, y: 2 } }), /from/);
  assert.equal(core.validate('/clipboard', { action: 'read' }).action, 'read');
  assert.throws(() => core.validate('/clipboard', { action: 'write' }), /text/);
  assert.equal(core.validate('/open', { url: 'https://example.com/a' }).url, 'https://example.com/a');
  assert.throws(() => core.validate('/open', { url: 'file:///C:/Windows/System32/cmd.exe' }), /http/);
  assert.throws(() => core.validate('/open', { url: 'javascript:alert(1)' }), /http/);
  assert.throws(() => core.validate('/open', { app: 'cmd & calc' , url: 'https://x' }), /exactly one/);
  assert.throws(() => core.validate('/open', { app: 'calc"; rm' }), /app name/);
  assert.equal(core.validate('/click', { x: 1, y: 1, display: 1 }).display, 1);
  assert.throws(() => core.validate('/click', { x: 1, y: 1, display: 1.5 }), /display/);
});

test('summaries for new actions never include typed or clipboard text', () => {
  assert.equal(core.describe('/clipboard', { action: 'write', text: 'secret' }), 'Put 6 characters on your clipboard');
  const b = core.validate('/batch', { steps: [{ action: 'click', x: 5, y: 6 }, { action: 'type', text: 'my password' }] });
  const d = core.describe('/batch', b);
  assert.match(d, /^Do 2 steps: Click at 5, 6, then Type 11 characters$/);
  assert.ok(!d.includes('password'));
  assert.equal(core.describe('/click', { x: 1, y: 2, button: 'left', display: 1 }), 'Click at 1, 2 on screen 2');
});

test('second monitor: screenshot pixels map onto that display', () => {
  const sp = core.screenSpace({ scaleFactor: 1, physical: { x: 1920, y: 0, width: 1920, height: 1080 } }, 1600);
  assert.deepEqual(core.toPhysical(0, 0, sp), { x: 1920, y: 0 });
  assert.deepEqual(core.toPhysical(800, 450, sp), { x: 2880, y: 540 });
  assert.deepEqual(core.pointToSpace({ x: 2880, y: 540 }, sp), { x: 800, y: 450 });
});

test('tokens can expire', () => {
  const made = '2026-01-01T00:00:00.000Z', t = Date.parse(made);
  assert.equal(core.tokenExpired(made, 0, t + 400 * 86400e3), false); // never
  assert.equal(core.tokenExpired(made, 7, t + 6 * 86400e3), false);
  assert.equal(core.tokenExpired(made, 7, t + 8 * 86400e3), true);
  assert.equal(core.cleanSettings({ tokenDays: 9 }).tokenDays, 0);
});
