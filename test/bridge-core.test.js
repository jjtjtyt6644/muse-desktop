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
  assert.deepEqual(core.validate('/click', { x: 1, y: 2 }), { x: 1, y: 2, button: 'left', double: false });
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
