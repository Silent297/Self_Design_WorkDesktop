const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('p2', {
  reportSmoke: (payload) => ipcRenderer.send('p2-smoke-report', payload),
});
contextBridge.exposeInMainWorld('workbench', {
  loadLayout: () => ipcRenderer.invoke('layout:read'),
  saveLayout: state => ipcRenderer.invoke('layout:write', state),
});
