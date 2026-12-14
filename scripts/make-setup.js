// The installer is the portable build itself: when its file name contains
// "Setup", Aria opens its animated installer instead of the app (see installer.js).
const fs = require('fs');
const path = require('path');
const { version } = require('../package.json');
const dist = path.join(__dirname, '..', 'dist');
const from = path.join(dist, `Aria-Desktop-${version}-portable.exe`);
const to = path.join(dist, `Aria-Desktop-${version}-Setup.exe`);
if (!fs.existsSync(from)) { console.error(`Missing ${from}`); process.exit(1); }
// OneDrive or a still-closing launcher can hold the old file for a moment.
for (let i = 0; ; i++) {
  try { fs.copyFileSync(from, to); break; } catch (e) {
    if (e.code !== 'EBUSY' || i >= 20) throw e;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
}
console.log(`Created ${path.basename(to)}`);
