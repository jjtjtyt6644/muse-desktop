// Floating button preload: click opens Aria, dropping files sends their
// paths to the composer (Mac app parity). Also drives the button's
// press / drag-over / drop animations.
const { ipcRenderer, webUtils } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  const f = document.getElementById('f');
  const set = (cls, on) => f && f.classList.toggle(cls, on);
  let downAt = null;
  document.body.addEventListener('mousedown', (e) => { downAt = [e.screenX, e.screenY]; set('press', true); });
  document.body.addEventListener('mouseup', (e) => {
    set('press', false);
    if (downAt && Math.hypot(e.screenX - downAt[0], e.screenY - downAt[1]) < 5) {
      ipcRenderer.send('aria:float-click');
    }
    downAt = null;
  });
  document.body.addEventListener('mouseleave', () => set('press', false));
  document.body.addEventListener('dragenter', (e) => { e.preventDefault(); set('over', true); });
  document.body.addEventListener('dragover', (e) => e.preventDefault());
  document.body.addEventListener('dragleave', (e) => { if (!e.relatedTarget) set('over', false); });
  document.body.addEventListener('drop', (e) => {
    e.preventDefault();
    set('over', false);
    if (f) { f.classList.remove('dropped'); void f.offsetWidth; f.classList.add('dropped'); }
    const paths = [...e.dataTransfer.files].map(file => {
      try { return webUtils.getPathForFile(file); } catch { return file.name; }
    });
    if (paths.length) ipcRenderer.send('aria:float-drop', paths);
  });
  ipcRenderer.on('aria:settings-changed', (_e, s) => {
    document.body.style.setProperty('--a', s.accent);
    set('rm', !!s.reduceMotion);
  });
});
