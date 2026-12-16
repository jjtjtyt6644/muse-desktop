// Preload for the GUI Bridge windows (bridge.html): approval prompt, setup guide, activity overlay, live view.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('bridge', {
  // setup guide
  status: () => ipcRenderer.invoke('aria:bridge-status'),
  action: (name, arg) => ipcRenderer.invoke('aria:bridge-action', name, arg),
  onChange: (fn) => ipcRenderer.on('aria:bridge-changed', (_e, s) => fn(s)),
  // approval prompt
  approvalData: () => ipcRenderer.invoke('aria:bridge-approval-data'),
  onApproval: (fn) => ipcRenderer.on('aria:bridge-approval', (_e, d) => fn(d)),
  answer: (id, allow) => ipcRenderer.send('aria:bridge-answer', id, allow === true),
  // overlay
  onOverlay: (fn) => ipcRenderer.on('aria:bridge-overlay', (_e, d) => fn(d)),
  pill: (r) => ipcRenderer.send('aria:bridge-pill', r),
  kill: () => ipcRenderer.send('aria:bridge-kill'),
  pause: (p) => ipcRenderer.send('aria:bridge-pause', p === true),
  // live view
  liveData: () => ipcRenderer.invoke('aria:bridge-live-data'),
  onLive: (fn) => ipcRenderer.on('aria:bridge-live', (_e, d) => fn(d)),
  closeLive: () => ipcRenderer.send('aria:bridge-live-close'),
});
