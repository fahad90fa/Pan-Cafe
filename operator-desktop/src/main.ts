import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  ipcMain,
  nativeImage,
  shell,
} from 'electron';
import { loadConfig, saveConfig, type OperatorConfig } from './config';

/**
 * The operator desktop is a thin native shell around the PanCafe Pro dashboard.
 * It gives the counter PC a real installed application (icon, tray, single
 * window) instead of a browser tab, plus tray shortcuts for the two actions an
 * operator reaches for in a hurry: open the control center and lock every idle
 * station. All privileged control still happens through the authenticated
 * dashboard/server — the shell holds no credentials of its own.
 */

let config: OperatorConfig | null = null;
let mainWin: BrowserWindow | null = null;
let setupWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

const ICON = nativeImage.createFromDataURL(
  // 1x1 transparent placeholder; electron-builder injects the real icon at package time.
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
);

function openExternalLinksSafely(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) void shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createMainWindow(): void {
  if (!config) return;
  mainWin = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#0a0c10',
    autoHideMenuBar: true,
    title: 'PanCafe Pro Operator',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  openExternalLinksSafely(mainWin);
  void mainWin.loadURL(config.serverUrl);

  // Reaching the server may fail if it isn't up yet; show a friendly retry page.
  mainWin.webContents.on('did-fail-load', () => {
    void mainWin?.loadFile(path.join(__dirname, 'renderer', 'offline.html'));
  });

  mainWin.on('close', (e) => {
    // Closing minimizes to tray; the operator quits from the tray menu.
    if (!quitting) {
      e.preventDefault();
      mainWin?.hide();
    }
  });
  mainWin.on('closed', () => (mainWin = null));
}

function createSetupWindow(): void {
  setupWin = new BrowserWindow({
    width: 440,
    height: 420,
    resizable: false,
    backgroundColor: '#0a0c10',
    autoHideMenuBar: true,
    title: 'PanCafe Pro Operator — Setup',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void setupWin.loadFile(path.join(__dirname, 'renderer', 'setup.html'));
  setupWin.on('closed', () => (setupWin = null));
}

function showMain(): void {
  if (mainWin) {
    mainWin.show();
    mainWin.focus();
  } else {
    createMainWindow();
  }
}

/** Fire a dashboard-side keyboard event the web app listens for (lock all idle). */
function triggerLockAllIdle(): void {
  showMain();
  mainWin?.webContents.executeJavaScript(
    `window.dispatchEvent(new CustomEvent('pancafe:lock-all-idle'));`
  ).catch(() => undefined);
}

function buildTray(): void {
  tray = new Tray(ICON);
  tray.setToolTip('PanCafe Pro Operator');
  const menu = Menu.buildFromTemplate([
    { label: 'Open Control Center', click: showMain },
    { label: 'Lock all idle PCs', click: triggerLockAllIdle },
    { type: 'separator' },
    {
      label: 'Change server address…',
      click: () => {
        if (!setupWin) createSetupWindow();
        else setupWin.focus();
      },
    },
    { type: 'separator' },
    {
      label: 'Quit Operator',
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('click', showMain);
}

ipcMain.handle('operator-connect', async (_evt, args: { serverUrl: string }) => {
  const serverUrl = String(args.serverUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(serverUrl)) return { ok: false, error: 'Enter a valid http(s) URL' };
  try {
    const res = await fetch(`${serverUrl}/api/health`);
    const body = (await res.json()) as { ok?: boolean; name?: string };
    if (!body.ok || body.name !== 'pancafe-server') {
      return { ok: false, error: 'That address is not a PanCafe server' };
    }
  } catch {
    return { ok: false, error: 'Could not reach the server at that address' };
  }
  config = { serverUrl };
  saveConfig(config);
  setupWin?.close();
  if (!tray) buildTray();
  createMainWindow();
  return { ok: true };
});

ipcMain.handle('operator-get-config', () => ({ serverUrl: config?.serverUrl ?? '' }));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showMain);
  app.whenReady().then(() => {
    config = loadConfig();
    if (config) {
      buildTray();
      createMainWindow();
    } else {
      createSetupWindow();
    }
  });
  app.on('window-all-closed', () => {
    // Stay alive in the tray; only the tray Quit action exits.
  });
  app.on('before-quit', () => (quitting = true));
}
