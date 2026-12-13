// Bridge for the Aria Settings window (settings.html). Exposes only what the
// page needs; no Node or raw ipcRenderer reaches the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aria', {
  getSettings: () => ipcRenderer.invoke('aria:get-settings'),
  setSetting: (key, value) => ipcRenderer.invoke('aria:set-setting', key, value),
  checkUpdates: () => ipcRenderer.invoke('aria:check-updates'),
  action: (name) => ipcRenderer.invoke('aria:settings-action', name),
  openRelease: (url) => ipcRenderer.send('aria:open-url', url),
  onChange: (fn) => ipcRenderer.on('aria:settings-changed', (_e, s) => fn(s)),
  onSection: (fn) => ipcRenderer.on('aria:settings-section', (_e, id) => fn(id)),
});
