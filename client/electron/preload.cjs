// Preload script: the only bridge between the sandboxed game page and the
// main process (Role 4).
//
// It exposes `window.game` with exactly five functions. The page never gets
// ipcRenderer itself, so it cannot send any other message to the main
// process. CommonJS (.cjs) because sandboxed preload scripts cannot be ES
// modules.
const {
  contextBridge,
  ipcRenderer
} = require('electron');
contextBridge.exposeInMainWorld('game', {
  connect: (address, name) => ipcRenderer.send('game:connect', address, name),
  input: input => ipcRenderer.send('game:input', input),
  leave: () => ipcRenderer.send('game:leave'),
  fullscreen: () => ipcRenderer.send('game:fullscreen'),
  // Registers for network events; returns a function that unsubscribes.
  subscribe: callback => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('game:event', listener);
    return () => ipcRenderer.removeListener('game:event', listener);
  },
});