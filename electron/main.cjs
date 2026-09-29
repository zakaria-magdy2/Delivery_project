// الملف الرئيسي لبرنامج الديسك توب (Electron Main Process)
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const http = require('http');

let backendProcess = null;
let mainWindow = null;

const isDev = !!process.env.VITE_DEV_SERVER_URL;
const isElectron = true;

// Start backend server
function startBackend() {
  const isPackaged = app.isPackaged;

  if (isPackaged) {
    const serverPath = path.join(process.resourcesPath, 'server/dist/index.js');
    backendProcess = spawn('node', [serverPath], {
      cwd: path.dirname(serverPath),
      env: { ...process.env, NODE_ENV: 'production', PORT: '3001' },
      stdio: 'inherit',
      shell: true,
    });
  } else {
    const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    backendProcess = spawn(npxCmd, ['tsx', 'src/index.ts'], {
      cwd: path.join(__dirname, '../server'),
      env: { ...process.env, NODE_ENV: 'development', PORT: '3001' },
      stdio: 'inherit',
      shell: true,
    });
  }

  backendProcess.on('error', function (err) {
    console.error('Failed to start backend:', err);
  });

  backendProcess.on('exit', function (code) {
    console.log('Backend exited with code ' + code);
  });

  return backendProcess;
}

// Health check - wait for backend to be ready
function waitForBackend(url, maxAttempts, interval) {
  return new Promise(function (resolve, reject) {
    let attempts = 0;

    function check() {
      attempts++;
      http.get(url, function (res) {
        if (res.statusCode === 200) {
          resolve(true);
        } else if (attempts >= maxAttempts) {
          reject(new Error('Backend not ready after ' + maxAttempts + ' attempts'));
        } else {
          setTimeout(check, interval);
        }
      }).on('error', function () {
        if (attempts >= maxAttempts) {
          reject(new Error('Backend not ready after ' + maxAttempts + ' attempts'));
        } else {
          setTimeout(check, interval);
        }
      });
    }

    check();
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    autoHideMenuBar: true,
    backgroundColor: '#f4f4f0',
    title: 'إكسبريس لوجستيك - نظام إدارة الشحن',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', function () {
    mainWindow = null;
  });
}

// IPC Handlers for file dialogs
ipcMain.handle('dialog:saveFile', async function (event, options) {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showSaveDialog(win, options);
  return result;
});

ipcMain.handle('dialog:openFile', async function (event, options) {
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, options);
  return result;
});

// Backup/Restore file dialogs
ipcMain.handle('backup:export', async function (event, payload) {
  const win = BrowserWindow.fromWebContents(event.sender);
  var defaultName = 'backup_' + new Date().toISOString().split('T')[0] + '.json';
  var result = await dialog.showSaveDialog(win, {
    title: 'حفظ النسخة الاحتياطية للنظام',
    defaultPath: defaultName,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  });
  if (result.canceled || !result.filePath) return { canceled: true, saved: false };

  try {
    await fs.promises.writeFile(result.filePath, payload, 'utf-8');
    return { canceled: false, saved: true };
  } catch (e) {
    console.error('Failed to write backup file', e);
    return { canceled: false, saved: false };
  }
});

ipcMain.handle('backup:import', async function (event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  var result = await dialog.showOpenDialog(win, {
    title: 'اختر ملف النسخة الاحتياطية',
    properties: ['openFile'],
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return { canceled: true };

  try {
    var data = await fs.promises.readFile(result.filePaths[0], 'utf-8');
    return { canceled: false, data: data };
  } catch (e) {
    console.error('Failed to read backup file', e);
    return { canceled: false, data: '' };
  }
});

// Print
ipcMain.handle('print:html', async function (event, html) {
  var printWin = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });

  await printWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await printWin.webContents.print({ silent: false, printBackground: true });
  printWin.close();

  return { success: true };
});

app.whenReady().then(async function () {
  startBackend();

  // Wait for backend to be healthy before creating window
  try {
    await waitForBackend('http://localhost:3001/api/health', 30, 500);
  } catch (e) {
    console.error('Backend health check failed, creating window anyway:', e.message);
  }

  createWindow();
});

app.on('window-all-closed', function () {
  if (backendProcess) {
    backendProcess.kill('SIGTERM');
  }
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', function () {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// Cleanup on quit
app.on('before-quit', function () {
  if (backendProcess) {
    backendProcess.kill('SIGTERM');
  }
});
