const {
  contextBridge,
  ipcRenderer
} = require('electron');
contextBridge.exposeInMainWorld('game', {
  connect: address => ipcRenderer.send('game:connect', address),
  input: input => ipcRenderer.send('game:input', input),
  leave: () => ipcRenderer.send('game:leave'),
  fullscreen: () => ipcRenderer.send('game:fullscreen'),
  subscribe: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('game:event', listener);
    return () => ipcRenderer.removeListener('game:event', listener);
  },
});