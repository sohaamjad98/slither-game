// Electron main process for the desktop client (Role 4).
//
// Creates the game window and owns the network Connection. The page in the
// window is sandboxed (no Node, no direct IPC), so if it were ever tricked
// into running other code, it still could not open sockets or files. It can
// only call the five functions that preload.cjs exposes, and every call is
// checked again here before it reaches the Connection.
import {
  app,
  BrowserWindow,
  ipcMain
} from 'electron';
import {
  fileURLToPath
} from 'node:url';
import {
  readFileSync,
  writeFileSync
} from 'node:fs';
import {
  join
} from 'node:path';
import {
  Connection
} from './connection.js';

let window;
// Network events (welcome, snapshot, death, latency, error) are forwarded to
// the page, which draws them.
const connection = new Connection(message => {
  if (window && !window.isDestroyed()) window.webContents.send('game:event', message);
});
app.whenReady().then(() => {
  let bounds = {
    width: 1120,
    height: 900
  };
  // The window size is remembered between runs; a saved size outside sane
  // limits (a corrupt or hand-edited file) is ignored.
  const settingsPath = join(app.getPath('userData'), 'window.json');
  try {
    const saved = JSON.parse(readFileSync(settingsPath, 'utf8'));
    if (saved.width >= 640 && saved.width <= 3840 && saved.height >= 560 && saved.height <= 2160) bounds = saved;
  } catch { }

  function createWindow() {
    window = new BrowserWindow({
      ...bounds,
      minWidth: 640,
      minHeight: 560,
      backgroundColor: '#080b12',
      title: 'Slither Game',
      autoHideMenuBar: true,
      webPreferences: {
        preload: fileURLToPath(new URL('./preload.cjs',
          import.meta.url)),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        // Keep timers at full speed when the window is not focused, so the
        // game keeps drawing and its snapshot buffer stays current.
        backgroundThrottling: false
      },
    });
    window.loadFile(fileURLToPath(new URL('../index.html',
      import.meta.url)));
    // The page may only show the local game: no new windows, no navigation.
    window.webContents.setWindowOpenHandler(() => ({
      action: 'deny'
    }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    // A key or mouse button released while the window is unfocused is never
    // reported, so boost is switched off on blur instead of sticking on.
    window.on('blur', () => connection.setInput({
      heading: connection.input?.heading ?? 0,
      boost: false
    }));
    window.on('close', () => {
      connection.close();
      if (!window.isFullScreen() && !window.isMaximized()) {
        const {
          width,
          height
        } = window.getBounds();
        try {
          writeFileSync(settingsPath, JSON.stringify({
            width,
            height
          }));
        } catch { }
      }
    });
  }
  // IPC is accepted only from our own window's top frame.
  const trusted = event => window && event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame;
  ipcMain.on('game:connect', (event, address, name) => {
    if (trusted(event)) connection.connect(address, name);
  });
  ipcMain.on('game:input', (event, input) => {
    if (trusted(event)) connection.setInput(input);
  });
  ipcMain.on('game:leave', event => {
    if (trusted(event)) connection.close();
  });
  ipcMain.on('game:fullscreen', event => {
    if (trusted(event)) window.setFullScreen(!window.isFullScreen());
  });
  createWindow();
  // Closing the window leaves the game; on macOS the app stays in the dock,
  // as Mac apps normally do.
  app.on('window-all-closed', () => {
    connection.close();
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});