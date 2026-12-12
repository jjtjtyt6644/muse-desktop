// Floating button preload: click opens Aria, dropping files sends their
// paths to the composer (Mac app parity).
const { ipcRenderer, webUtils } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  let downAt = null;
  document.body.addEventListener('mousedown', (e) => { downAt = [e.screenX, e.screenY]; });
  document.body.addEventListener('mouseup', (e) => {
    if (downAt && Math.hypot(e.screenX - downAt[0], e.screenY - downAt[1]) < 5) {
      ipcRenderer.send('aria:float-click');
    }
    downAt = null;
  });
  document.body.addEventListener('dragover', (e) => e.preventDefault());
  document.body.addEventListener('drop', (e) => {
    e.preventDefault();
    const paths = [...e.dataTransfer.files].map(f => {
      try { return webUtils.getPathForFile(f); } catch { return f.name; }
    });
    if (paths.length) ipcRenderer.send('aria:float-drop', paths);
  });
});
