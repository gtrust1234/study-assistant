const { app, BrowserWindow, ipcMain, safeStorage, Menu } = require('electron');
const path = require('path');

function createMainWindow() {
  const mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: true,
      contextIsolation: false,
      webviewTag: true
    }
  });

  mainWindow.loadFile('index.html');

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.endsWith('settings.html') || url.includes('settings.html')) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 560,
          height: 300,
          resizable: false,
          webPreferences: {
            nodeIntegration: true,
            contextIsolation: false
          }
        }
      };
    }
    return { action: 'deny' };
  });

  const contextMenu = Menu.buildFromTemplate([
    { role: 'cut' },
    { role: 'copy' },
    { role: 'paste' },
    { type: 'separator' },
    { role: 'selectAll' }
  ]);

  mainWindow.webContents.on('context-menu', () => {
    contextMenu.popup({ window: mainWindow });
  });
}

app.whenReady().then(() => {
  // Encrypt a UTF-8 string → base64 ciphertext using OS (Windows DPAPI).
  ipcMain.handle('safe-encrypt', (_event, plaintext) => {
    if (!safeStorage.isEncryptionAvailable()) {
      return plaintext; // fallback: store as-is if DPAPI unavailable
    }
    return safeStorage.encryptString(plaintext).toString('base64');
  });

  // Decrypt base64 ciphertext → plain string. Returns empty string on failure.
  ipcMain.handle('safe-decrypt', (_event, cipherBase64) => {
    if (!safeStorage.isEncryptionAvailable()) {
      return cipherBase64;
    }
    try {
      const buf = Buffer.from(cipherBase64, 'base64');
      return safeStorage.decryptString(buf);
    } catch (_) {
      return '';
    }
  });

  ipcMain.on('show-webview-context-menu', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    const menu = Menu.buildFromTemplate([
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { type: 'separator' },
      { role: 'selectAll' }
    ]);
    menu.popup({ window: win });
  });

  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
