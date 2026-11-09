const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('p2', {
  reportSmoke: (payload) => ipcRenderer.send('p2-smoke-report', payload),
});
