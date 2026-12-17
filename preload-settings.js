// Bridge for the Aria Settings window (settings.html). Exposes only what the
// page needs; no Node or raw ipcRenderer reaches the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aria', {
  getSettings: () => ipcRenderer.invoke('aria:get-settings'),
  setSetting: (key, value) => ipcRenderer.invoke('aria:set-setting', key, value),
  checkUpdates: () => ipcRenderer.invoke('aria:check-updates'),
  memory: () => ipcRenderer.invoke('aria:memory'),
  action: (name) => ipcRenderer.invoke('aria:settings-action', name),
  openRelease: (url) => ipcRenderer.send('aria:open-url', url),
  onChange: (fn) => ipcRenderer.on('aria:settings-changed', (_e, s) => fn(s)),
  onSection: (fn) => ipcRenderer.on('aria:settings-section', (_e, id) => fn(id)),
  // GUI Bridge
  bridge: {
    status: () => ipcRenderer.invoke('aria:bridge-status'),
    set: (patch) => ipcRenderer.invoke('aria:bridge-set', patch),
    action: (name, arg) => ipcRenderer.invoke('aria:bridge-action', name, arg),
    onChange: (fn) => ipcRenderer.on('aria:bridge-changed', (_e, s) => fn(s)),
    onHistory: (fn) => ipcRenderer.on('aria:bridge-history-add', (_e, e) => fn(e)),
    onTailscale: (fn) => ipcRenderer.on('aria:bridge-ts-result', (_e, r) => fn(r)),
  },
  // Appearance
  look: {
    get: () => ipcRenderer.invoke('aria:appearance-get'),
    set: (patch) => ipcRenderer.invoke('aria:appearance-set', patch),
    theme: (id) => ipcRenderer.invoke('aria:appearance-theme', id),
    saveTheme: (name) => ipcRenderer.invoke('aria:appearance-save-theme', name),
    deleteTheme: (id) => ipcRenderer.invoke('aria:appearance-delete-theme', id),
    snapshot: () => ipcRenderer.invoke('aria:appearance-snapshot'),
    restore: (snap) => ipcRenderer.invoke('aria:appearance-restore', snap),
    reset: () => ipcRenderer.invoke('aria:appearance-reset'),
    // items: [{ name, ext, bytes: Uint8Array, w, h, anim }]; mode: 'replace' | 'slides'
    add: (items, mode) => ipcRenderer.invoke('aria:appearance-add', items, mode),
    use: (id) => ipcRenderer.invoke('aria:appearance-use', id),
    removeMedia: (id) => ipcRenderer.invoke('aria:appearance-remove-media', id),
    forget: (id) => ipcRenderer.invoke('aria:appearance-forget', id),
    frame: (id, frame, which) => ipcRenderer.invoke('aria:appearance-frame', id, frame, which),
    windowSize: (which) => ipcRenderer.invoke('aria:appearance-window', which),
    fixSpot: () => ipcRenderer.send('aria:appearance-spot-start'),
    unfixSpot: (id) => ipcRenderer.invoke('aria:appearance-spot-remove', id),
    onSpotAdded: (cb) => ipcRenderer.on('aria:appearance-spot-added', (_e, label) => cb(label)),
    media: (id) => ipcRenderer.invoke('aria:appearance-media', id),
    fonts: () => ipcRenderer.invoke('aria:appearance-fonts'),
    exportTheme: () => ipcRenderer.invoke('aria:appearance-export'),
    importTheme: () => ipcRenderer.invoke('aria:appearance-import'),
    recheck: () => ipcRenderer.send('aria:appearance-recheck'),
    onChange: (fn) => ipcRenderer.on('aria:appearance-changed', (_e, s) => fn(s)),
    onHealth: (fn) => ipcRenderer.on('aria:appearance-health', (_e, h) => fn(h)),
  },
});
