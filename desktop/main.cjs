const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mainWindow;
let miroServer;

async function createWindow() {
  const serverModule = path.join(app.getAppPath(), 'server.js');
  const { startMiroServer } = await import(pathToFileURL(serverModule).href);
  miroServer = await startMiroServer({ port: 0, enableDiscovery: true });

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    show: false,
    backgroundColor: '#111815',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame) return;
    dialog.showErrorBox('MIRO ne peut pas démarrer', `Le récepteur local n’a pas pu se charger (${code} : ${description}).`);
    app.quit();
  });
  await mainWindow.loadURL(`http://127.0.0.1:${miroServer.port}/?desktop=1`);
}

app.whenReady().then(createWindow).catch((error) => {
  dialog.showErrorBox('MIRO ne peut pas démarrer', error.message);
  app.quit();
});

ipcMain.on('miro:set-fullscreen', (_event, enabled) => {
  mainWindow?.setFullScreen(Boolean(enabled));
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

app.on('before-quit', () => {
  void miroServer?.close();
  miroServer = null;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
