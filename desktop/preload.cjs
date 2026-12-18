const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('miroDesktop', {
  setFullscreen: (enabled) => ipcRenderer.send('miro:set-fullscreen', enabled),
});
