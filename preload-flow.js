// Bridge for the setup / update / uninstall window (flow.html).
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('flow', {
  state: () => ipcRenderer.invoke('flow:state'),
  browse: () => ipcRenderer.invoke('flow:browse'),
  install: (opts) => ipcRenderer.invoke('flow:install', opts),
  uninstall: (opts) => ipcRenderer.invoke('flow:uninstall', opts),
  update: (opts) => ipcRenderer.invoke('flow:update', opts && typeof opts === 'object' ? { tailscale: opts.tailscale === true, dontAsk: opts.dontAsk === true } : {}),
  cancelTailscale: () => ipcRenderer.send('flow:cancel-tailscale'),
  skip: () => ipcRenderer.send('flow:skip'),
  release: () => ipcRenderer.send('flow:release'),
  launch: () => ipcRenderer.send('flow:launch'),
  done: () => ipcRenderer.send('flow:done'),
  window: (what) => ipcRenderer.send('flow:window', what),
  onProgress: (cb) => ipcRenderer.on('flow:progress', (_e, d) => cb(d)),
  onReset: (cb) => ipcRenderer.on('flow:reset', (_e, s) => cb(s)),
});
