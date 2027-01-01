import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('api', {
  settings: {
    load: () => ipcRenderer.invoke('settings:load'),
    save: (patch) => ipcRenderer.invoke('settings:save', patch),
  },
  fonts: {
    list: (dir) => ipcRenderer.invoke('fonts:list', dir),
    glyphs: (fontPath, codes) => ipcRenderer.invoke('fonts:glyphs', { fontPath, codes }),
    pickDir: () => ipcRenderer.invoke('fonts:pick-dir'),
  },
  settingsZip: {
    export: () => ipcRenderer.invoke('settingszip:export'),
    import: () => ipcRenderer.invoke('settingszip:import'),
  },
  project: {
    save: (data, name) => ipcRenderer.invoke('project:save', { data, name }),
    open: () => ipcRenderer.invoke('project:open'),
  },
  file: {
    saveGcode: (text, name) => ipcRenderer.invoke('file:save-gcode', { text, name }),
    saveGcodeFast: (text, filePath) => ipcRenderer.invoke('file:save-gcode-fast', { text, filePath }),
  },
  fwLabels: () => ipcRenderer.invoke('fw:labels'),
  xlsx: {
    pick: () => ipcRenderer.invoke('xlsx:pick'),
  },
  ports: {
    list: () => ipcRenderer.invoke('ports:list'),
  },
  log: (text) => ipcRenderer.invoke('log:append', text),
  driver: {
    install: () => ipcRenderer.invoke('driver:install'),
  },
  trace: (payload) => ipcRenderer.invoke('trace:run', payload),
  serial: {
    setDesired: (name) => ipcRenderer.invoke('serial:desired', name),
  },
  paths: () => ipcRenderer.invoke('app:paths'),
});
