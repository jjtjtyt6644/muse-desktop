// Floating button preload. The button page has no drag region (on Windows a
// drag region swallows clicks), so dragging is done by hand: pointer capture
// keeps events flowing while the cursor leaves the small window, and the main
// process moves the window. A press that barely moves is a click.
const { ipcRenderer, webUtils } = require('electron');
window.addEventListener('DOMContentLoaded', () => {
  const f = document.getElementById('f');
  if (!f) return;
  const set = (cls, on) => f.classList.toggle(cls, on);
  const pulse = (cls) => { f.classList.remove(cls); void f.offsetWidth; f.classList.add(cls); };
  let down = null, dragging = false;

  f.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    down = { x: e.screenX, y: e.screenY };
    dragging = false;
    f.setPointerCapture(e.pointerId);
    set('press', true);
    ipcRenderer.send('aria:float-drag-start', e.screenX, e.screenY);
  });
  f.addEventListener('pointermove', (e) => {
    if (!down) return;
    if (!dragging && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) { dragging = true; set('press', false); set('drag', true); }
    if (dragging) ipcRenderer.send('aria:float-drag', e.screenX, e.screenY);
  });
  const finish = (e, cancelled) => {
    if (!down) return;
    if (f.hasPointerCapture(e.pointerId)) f.releasePointerCapture(e.pointerId);
    set('press', false); set('drag', false);
    if (dragging) ipcRenderer.send('aria:float-drag-end');
    else if (!cancelled) { pulse('clicked'); ipcRenderer.send('aria:float-click'); }
    down = null; dragging = false;
  };
  f.addEventListener('pointerup', (e) => finish(e, false));
  f.addEventListener('pointercancel', (e) => finish(e, true));
  f.addEventListener('contextmenu', (e) => { e.preventDefault(); ipcRenderer.send('aria:float-menu'); });

  // File drops: send the paths to the composer.
  document.body.addEventListener('dragenter', (e) => { e.preventDefault(); set('over', true); });
  document.body.addEventListener('dragover', (e) => e.preventDefault());
  document.body.addEventListener('dragleave', (e) => { if (!e.relatedTarget) set('over', false); });
  document.body.addEventListener('drop', (e) => {
    e.preventDefault();
    set('over', false);
    pulse('dropped');
    const paths = [...e.dataTransfer.files].map((file) => {
      try { return webUtils.getPathForFile(file); } catch { return file.name; }
    });
    if (paths.length) ipcRenderer.send('aria:float-drop', paths);
  });

  ipcRenderer.on('aria:settings-changed', (_e, s) => {
    document.body.style.setProperty('--a', s.accent);
    set('rm', !!s.reduceMotion);
  });
});
