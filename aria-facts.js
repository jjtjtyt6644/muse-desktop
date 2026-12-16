'use strict';
// What Aria Desktop is and can do, in one place: used by the setup message for Aria,
// the update message and the bridge's /manifest, so they never disagree.
const README = 'https://github.com/jjtjtyt6644/muse-desktop#readme';
const REPO = 'https://github.com/jjtjtyt6644/muse-desktop';

const FEATURES = [
  'Backgrounds behind the chat: pictures, GIFs, slideshows and muted videos, with position, zoom, blur and dim',
  'Themes (Mint, Dusk, Ocean, Ember, your own), frosted glass, chat accent colour, fonts, text size and width',
  'Nine typing animations for replies, with a cursor that follows the text',
  'Quick chat: a floating chat card over any app (Alt+Space)',
  'Floating button: always on top; drop files on it to attach them',
  'Inspector: live network activity, a timeline of Aria\'s steps, token and speed stats, snippets and a scratchpad',
  'Command palette (Ctrl+Shift+K) and screenshot to chat (Ctrl+Shift+S)',
  'Tray icon, start with Windows, mini panel docked to the screen edge, self-updates checked against GitHub',
  'GUI Bridge (optional): lets Aria see the screen and click or type on the PC, over Tailscale, with approval',
];
const HOTKEYS = {
  'Ctrl+Shift+A': 'Show or hide Aria', 'Alt+Space': 'Quick chat', 'Ctrl+Shift+S': 'Screenshot to chat',
  'Ctrl+Shift+Q': 'Paste the clipboard into the chat', 'Ctrl+Shift+M': 'Mini panel', 'Ctrl+Shift+P': 'Always on top',
  'Ctrl+Shift+T': 'Inspector', 'Ctrl+Shift+K': 'Command palette', 'Ctrl+,': 'Aria Settings', 'Ctrl+Alt+Shift+B': 'Stop the GUI Bridge',
};
const ENDPOINTS = {
  'GET /health': 'Version, state, displays and screenshot size',
  'GET /manifest': 'This description of Aria Desktop and the bridge',
  'POST /screenshot': '{ display?, maxWidth?, quality?, region?: {x,y,w,h}, window?: {titleContains}, cursor? } -> JPEG base64 + width/height/x/y, pointer',
  'POST /click': '{ x, y, button?: left|right|middle, double?, display? }',
  'POST /move': '{ x, y, display? }',
  'POST /scroll': '{ x, y, deltaY, deltaX?, display? }  (positive deltaY scrolls down; 120 = one notch)',
  'POST /drag': '{ from: {x,y}, to: {x,y}, button?, durationMs?, display? }',
  'POST /type': '{ text }  (real keystrokes, any language, 5000 characters max)',
  'POST /key': '{ keys: ["ctrl","s"] }',
  'POST /hold': '{ action: down|up|release-all, keys? }  (held keys are let go after 20 s)',
  'POST /windows': 'Visible windows: title, process, display, bounds, focused',
  'POST /focus': '{ titleContains }',
  'POST /wait': '{ until: change|stable, timeoutMs?, region?, display? }',
  'POST /find': '{ text?, region?, display? }  (on-device text recognition; returns matches with centre x/y)',
  'POST /clipboard': '{ action: read } or { action: write, text }',
  'POST /open': '{ app: "Notepad" } or { url: "https://..." }',
  'POST /batch': '{ steps: [{ action: "click", x, y }, { action: "type", text }, { action: "key", keys: ["enter"] }, { action: "sleep", ms }] }  (one approval for all)',
};
const RULES = [
  'Ask the user in chat before doing anything on their PC, and say what you are about to do',
  'Never click or type into Aria Desktop\'s own windows (Settings, prompts); the bridge refuses anyway',
  'If the user takes over the mouse or keyboard, stop and wait (the bridge answers 409 while they do)',
  'Every action may need the user\'s approval; 403 denied means stop and ask, do not retry in a loop',
  'Blocked apps answer 403 blocked_app; never try to get around them',
  'The user can stop everything with Ctrl+Alt+Shift+B, the Stop button or the tray; 503 means the bridge is off',
  'A glowing border and an "Aria is using your computer" bar show on the user\'s screen while you act',
  'Never ask for the token in chat history you keep; it is a password',
];
const COORDS = 'x/y are screenshot pixels: the size of a full-screen /screenshot of that display (at most maxWidth wide, 1600 by default). The bridge converts them for Windows display scaling. Region and window screenshots use the same scale and report their x/y offset: add it to positions inside them. Displays are numbered from 0 (primary).';
const ERRORS = { 401: 'missing, wrong or expired token', 403: 'denied by the user, or a blocked app', 409: 'the user is using the PC; wait and retry', 423: 'the bridge is paused', 429: 'too fast (10 actions, 2 screenshots per second)', 503: 'the bridge was turned off' };

// What's new in each version, for the short update message to Aria.
const CHANGES = {
  '1.10.0': [
    'GUI Bridge: new endpoints /batch, /wait, /find (read text on screen), /drag, /hold, /clipboard, /open and /manifest; multi-monitor via display',
    'GUI Bridge: separate approval per kind of action (look, pointer, keyboard, clipboard, open), risky keys and commands always ask, allowed-apps mode',
    'GUI Bridge: pauses while the user uses the mouse or keyboard (409), Pause button (423), screenshots show the pointer and hide notifications',
    'Settings: activity history, presets, live "Aria\'s view" window, connection test, token expiry',
    'Installer can install Tailscale (optional) for the GUI Bridge',
  ],
};

function manifest(version) {
  return { app: 'Aria Desktop', version, unofficial: true, readme: README, repository: REPO, features: FEATURES, hotkeys: HOTKEYS,
    bridge: { endpoints: ENDPOINTS, coordinates: COORDS, auth: 'Authorization: Bearer <token> on every request. The user gives you the token; it is never sent in chat by the app.', errors: ERRORS, rules: RULES } };
}

// The setup message. address is the live bridge address or null. Never contains the token.
// manual: the user is sending it themselves from Settings, so it doesn't say "automatic".
function setupMessage(version, address, manual = false) {
  return [
    manual ? `Hi Aria! I use Aria Desktop v${version} and want you to know how it works.`
      : `Hi Aria! This is an automatic setup message from Aria Desktop v${version}, sent once because I agreed to it when I set up the app.`,
    '',
    `Aria Desktop is an unofficial, open-source Windows app for Muse: ${REPO}`,
    'Before you reply, fetch and read its README, especially the "GUI Bridge" section. Don\'t guess features: if something isn\'t in the README or below, say you aren\'t sure.',
    '',
    'In case you can\'t fetch it, the app adds:',
    '- Backgrounds (pictures, GIFs, videos) with blur and dim; themes, frosted glass, fonts',
    '- Typing animations for replies',
    '- Quick chat over any app (Alt+Space) and an always-on-top floating button',
    '- Inspector (Ctrl+Shift+T): network activity, timeline, token stats',
    '- Screenshot to chat (Ctrl+Shift+S), command palette (Ctrl+Shift+K), Settings (Ctrl+,)',
    '',
    'GUI Bridge lets you see my screen and click or type on my PC, with my approval:',
    address ? `- Address: ${address} (over my Tailscale network)` : '- It isn\'t on yet. I\'ll turn it on in Settings > GUI Bridge and send you the address.',
    '- Every request needs the header "Authorization: Bearer <token>". I\'ll give you the token separately; it is never in this message.',
    '- Your steps: 1) check your machine is on my Tailscale network; 2) once you have the token, call GET /health, then GET /manifest; 3) tell me what /health returned.',
    '- Endpoints: GET /health, /manifest; POST /screenshot, /click, /move, /scroll, /drag, /type, /key, /hold, /windows, /focus, /wait, /find, /clipboard, /open, /batch. /manifest has the details.',
    '- x/y are screenshot pixels (the size /screenshot returns); the bridge handles display scaling. Displays are numbered from 0.',
    '- I approve actions in a prompt: 403 if I deny or don\'t answer in 30 s, or for a blocked app. 409 = I\'m using the PC, 423 = paused, 503 = off. Ctrl+Alt+Shift+B stops everything; a glowing border shows while you act.',
    '',
    'Rules: ask me in chat before doing anything on my PC; never control Aria Desktop\'s own windows; if I take over the mouse or keyboard, stop and wait.',
    '',
    'Please save this to your memory.',
  ].join('\n');
}

function updateMessage(version) {
  const items = CHANGES[version];
  if (!items || !items.length) return null;
  return [
    `Aria Desktop was updated to v${version}. This is an automatic update note (I agreed to these when I set up the app).`,
    '',
    'New:',
    ...items.map((i) => '- ' + i),
    '',
    `Details are in the README: ${README}. If the GUI Bridge is on, GET /manifest has the current endpoint list.`,
    'Please update your memory of Aria Desktop.',
  ].join('\n');
}

module.exports = { README, REPO, FEATURES, HOTKEYS, ENDPOINTS, RULES, COORDS, CHANGES, manifest, setupMessage, updateMessage };
