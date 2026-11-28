const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('p2', {
  reportSmoke: (payload) => ipcRenderer.send('p2-smoke-report', payload),
});
contextBridge.exposeInMainWorld('workbench', {
  ready: () => ipcRenderer.invoke('app:ready'),
  startupError: message => ipcRenderer.invoke('app:startup-error', message),
  loadLayout: () => ipcRenderer.invoke('layout:read'),
  saveLayout: state => ipcRenderer.invoke('layout:write', state),
  loadTimeView: () => ipcRenderer.invoke('time-view:read'),
  saveTimeView: state => ipcRenderer.invoke('time-view:write', state),
  time: (method, input) => ipcRenderer.invoke('time:call', method, input),
  transfer: (method,input) => ipcRenderer.invoke('transfer:call',method,input),
  notes: (method,input) => ipcRenderer.invoke('notes:call',method,input),
  agent: (method,input) => ipcRenderer.invoke('agent:call',method,input),
  ownedAgent: (method,input) => ipcRenderer.invoke('owned-agent:call',method,input),
  modelConfig: (method,input) => ipcRenderer.invoke('model-config:call',method,input),
  dshRuntime: method => ipcRenderer.invoke('dsh-runtime:call', method),
  realAgent: (method,input) => ipcRenderer.invoke('real-agent:call',method,input),
  businessTools: (method,input) => ipcRenderer.invoke('business-tools:call',method,input),
  onRealAgentChanged: listener => {
    const handler=(_event,payload)=>listener(payload);ipcRenderer.on('real-agent:changed',handler);
    return ()=>ipcRenderer.removeListener('real-agent:changed',handler);
  },
  onOwnedAgentChanged: listener => {
    const handler = (_event,payload) => listener(payload);
    ipcRenderer.on('owned-agent:changed',handler);
    return () => ipcRenderer.removeListener('owned-agent:changed',handler);
  },
  onBusinessToolsChanged: listener => {
    const handler=(_event,payload)=>listener(payload);ipcRenderer.on('business-tools:changed',handler);
    return ()=>ipcRenderer.removeListener('business-tools:changed',handler);
  },
  onAgentChanged: listener => {
    const handler = (_event,payload) => listener(payload);
    ipcRenderer.on('agent:changed',handler);
    return () => ipcRenderer.removeListener('agent:changed',handler);
  },
  onTimeChanged: listener => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on('time:changed', handler);
    return () => ipcRenderer.removeListener('time:changed', handler);
  },
  onNotesChanged: listener => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on('notes:changed', handler);
    return () => ipcRenderer.removeListener('notes:changed', handler);
  },
});
