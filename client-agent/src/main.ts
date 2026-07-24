import { execFile } from 'node:child_process';
import path from 'node:path';
import {
  BrowserWindow,
  app,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  screen,
} from 'electron';
import { io, type Socket } from 'socket.io-client';
import {
  AGENT_NAMESPACE,
  EV_AGENT_COMMAND,
  EV_AGENT_HEARTBEAT,
  EV_AGENT_LOCK,
  EV_AGENT_SCREENSHOT,
  EV_AGENT_SCREENSHOT_DATA,
  EV_AGENT_UNLOCK,
  EV_AGENT_UPDATE,
  EV_AGENT_WARNING,
  type AgentSessionView,
  type RemoteCommandPayload,
} from '@pancafe/shared';
import { loadConfig, saveConfig, type AgentConfig } from './config';

const AGENT_VERSION = '0.2.0';

/** Transparent, click-through window that eats all input during FREEZE_INPUT. */
let freezeWin: BrowserWindow | null = null;

let config: AgentConfig | null = null;
let socket: Socket | null = null;
let lockWin: BrowserWindow | null = null;
let overlayWin: BrowserWindow | null = null;
let enrollWin: BrowserWindow | null = null;
let unlocked = false;
let allowQuit = false;

/* ---------------- windows ---------------- */

function createLockWindow(): void {
  if (lockWin) return;
  lockWin = new BrowserWindow({
    fullscreen: true,
    kiosk: true,
    frame: false,
    resizable: false,
    minimizable: false,
    closable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    backgroundColor: '#0a0c10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  lockWin.setAlwaysOnTop(true, 'screen-saver');
  lockWin.setMenuBarVisibility(false);
  void lockWin.loadFile(path.join(__dirname, 'renderer', 'lock.html'));

  // Swallow every escape hatch the renderer could trigger.
  lockWin.webContents.on('before-input-event', (event, input) => {
    const combo = `${input.control ? 'ctrl+' : ''}${input.alt ? 'alt+' : ''}${input.key.toLowerCase()}`;
    const blocked = ['f11', 'f5', 'ctrl+r', 'ctrl+w', 'ctrl+shift+i', 'alt+f4', 'escape'];
    if (blocked.includes(combo)) event.preventDefault();
  });
  lockWin.on('close', (e) => {
    if (!allowQuit) e.preventDefault();
  });
  lockWin.on('closed', () => {
    lockWin = null;
    // If something managed to kill the lock screen while locked, resurrect it.
    if (!allowQuit && !unlocked) createLockWindow();
  });
}

function createOverlayWindow(): void {
  if (overlayWin) return;
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  overlayWin = new BrowserWindow({
    width: 260,
    height: 76,
    x: width - 276,
    y: 16,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setIgnoreMouseEvents(false);
  void overlayWin.loadFile(path.join(__dirname, 'renderer', 'overlay.html'));
  overlayWin.on('closed', () => (overlayWin = null));
}

function createEnrollWindow(): void {
  enrollWin = new BrowserWindow({
    width: 460,
    height: 520,
    frame: false,
    resizable: false,
    backgroundColor: '#0a0c10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  enrollWin.setMenuBarVisibility(false);
  void enrollWin.loadFile(path.join(__dirname, 'renderer', 'enroll.html'));
  enrollWin.on('closed', () => (enrollWin = null));
}

/* ---------------- lock / unlock ---------------- */

function applyLock(payload: Record<string, unknown> = {}): void {
  unlocked = false;
  overlayWin?.close();
  createLockWindow();
  lockWin?.show();
  lockWin?.focus();
  sendToLock('state', {
    cafeName: config?.cafeName ?? 'PanCafe',
    computerName: config?.computerName ?? '',
    connected: socket?.connected ?? false,
    ...payload,
  });
}

function applyUnlock(view: AgentSessionView): void {
  unlocked = true;
  createOverlayWindow();
  sendToOverlay('session', view);
  // Hide (not destroy) is unreliable with kiosk on some platforms; destroy and
  // recreate on lock instead.
  if (lockWin) {
    const win = lockWin;
    lockWin = null; // detach so the 'closed' handler doesn't resurrect it
    win.destroy();
  }
}

function sendToLock(channel: string, payload: unknown): void {
  lockWin?.webContents.send(channel, payload);
}
function sendToOverlay(channel: string, payload: unknown): void {
  overlayWin?.webContents.send(channel, payload);
}

/* ---------------- remote commands ---------------- */

function runSystemCommand(kind: 'RESTART' | 'SHUTDOWN'): void {
  if (process.platform === 'win32') {
    const args = kind === 'RESTART' ? ['/r', '/t', '5'] : ['/s', '/t', '5'];
    execFile('shutdown', args);
  } else {
    const cmd = kind === 'RESTART' ? 'reboot' : 'poweroff';
    execFile('systemctl', [cmd]);
  }
}

function setMuted(muted: boolean): void {
  // OS-level mute so the operator can silence a station remotely.
  if (process.platform === 'win32') {
    // nircmd is optional; fall back silently if unavailable.
    execFile('nircmd.exe', ['mutesysvolume', muted ? '1' : '0'], () => undefined);
  } else {
    execFile('amixer', ['set', 'Master', muted ? 'mute' : 'unmute'], () => undefined);
  }
}

function createFreezeWindow(): void {
  if (freezeWin) return;
  const { width, height } = screen.getPrimaryDisplay().bounds;
  freezeWin = new BrowserWindow({
    x: 0,
    y: 0,
    width,
    height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: true,
    hasShadow: false,
    backgroundColor: '#00000001',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  freezeWin.setAlwaysOnTop(true, 'screen-saver');
  freezeWin.setIgnoreMouseEvents(false); // capture (swallow) all mouse input
  void freezeWin.loadURL(
    'data:text/html,<body style="margin:0;background:transparent;cursor:not-allowed"></body>'
  );
  // Eat every key that reaches the freeze layer.
  freezeWin.webContents.on('before-input-event', (event) => event.preventDefault());
  freezeWin.on('closed', () => (freezeWin = null));
}

function removeFreezeWindow(): void {
  freezeWin?.destroy();
  freezeWin = null;
}

async function captureScreen(requestId: string, maxWidth = 480): Promise<void> {
  try {
    const display = screen.getPrimaryDisplay();
    const scale = maxWidth / display.size.width;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: maxWidth,
        height: Math.round(display.size.height * scale),
      },
    });
    const primary = sources[0];
    const dataUrl = primary ? primary.thumbnail.toDataURL() : '';
    socket?.emit(EV_AGENT_SCREENSHOT_DATA, { requestId, dataUrl });
  } catch {
    socket?.emit(EV_AGENT_SCREENSHOT_DATA, { requestId, dataUrl: '' });
  }
}

function handleCommand(payload: RemoteCommandPayload): void {
  switch (payload.type) {
    case 'LOCK':
      applyLock();
      break;
    case 'UNLOCK':
      // admin free-play unlock (no session): show overlay-less desktop
      unlocked = true;
      if (lockWin) {
        const win = lockWin;
        lockWin = null;
        win.destroy();
      }
      break;
    case 'MESSAGE':
      if (unlocked) sendToOverlay('message', { text: payload.message ?? '' });
      else sendToLock('message', { text: payload.message ?? '' });
      break;
    case 'MUTE':
      setMuted(true);
      break;
    case 'UNMUTE':
      setMuted(false);
      break;
    case 'FREEZE_INPUT':
      createFreezeWindow();
      break;
    case 'UNFREEZE_INPUT':
      removeFreezeWindow();
      break;
    case 'RESTART':
    case 'SHUTDOWN':
      allowQuit = true;
      runSystemCommand(payload.type);
      break;
  }
}

/* ---------------- server link ---------------- */

function connect(): void {
  if (!config) return;
  socket = io(config.serverUrl + AGENT_NAMESPACE, {
    auth: {
      deviceId: config.deviceId,
      deviceKey: config.deviceKey,
      agentVersion: AGENT_VERSION,
    },
    reconnection: true,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 15000,
  });

  socket.on('connect', () => {
    sendToLock('state', { connected: true, cafeName: config?.cafeName, computerName: config?.computerName });
  });
  socket.on('disconnect', () => {
    if (!unlocked) sendToLock('state', { connected: false, cafeName: config?.cafeName, computerName: config?.computerName });
  });
  socket.on('connect_error', () => {
    if (!unlocked) sendToLock('state', { connected: false, cafeName: config?.cafeName, computerName: config?.computerName });
  });

  socket.on(EV_AGENT_UNLOCK, (view: AgentSessionView) => applyUnlock(view));
  socket.on(EV_AGENT_LOCK, (p: Record<string, unknown>) => applyLock(p ?? {}));
  socket.on(EV_AGENT_UPDATE, (p: unknown) => sendToOverlay('tick', p));
  socket.on(EV_AGENT_WARNING, (p: unknown) => sendToOverlay('warning', p));
  socket.on(EV_AGENT_COMMAND, (p: RemoteCommandPayload) => handleCommand(p));
  socket.on(EV_AGENT_SCREENSHOT, (p: { requestId?: string; maxWidth?: number }) => {
    if (p?.requestId) void captureScreen(p.requestId, p.maxWidth);
  });

  setInterval(() => {
    if (socket?.connected) socket.emit(EV_AGENT_HEARTBEAT);
  }, 30_000);
}

/* ---------------- enrollment IPC ---------------- */

ipcMain.handle('enroll', async (_evt, args: { serverUrl: string; enrollToken: string }) => {
  const serverUrl = String(args.serverUrl || '').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(serverUrl)) return { ok: false, error: 'Enter a valid server URL' };
  try {
    const res = await fetch(`${serverUrl}/api/agent/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enrollToken: String(args.enrollToken || '').trim() }),
    });
    const body = (await res.json()) as {
      deviceId?: string;
      deviceKey?: string;
      computerName?: string;
      cafeName?: string;
      error?: string;
    };
    if (!res.ok || !body.deviceId || !body.deviceKey) {
      return { ok: false, error: body.error ?? 'Enrollment failed' };
    }
    config = {
      serverUrl,
      deviceId: body.deviceId,
      deviceKey: body.deviceKey,
      computerName: body.computerName ?? '',
      cafeName: body.cafeName ?? 'PanCafe',
    };
    saveConfig(config);
    enrollWin?.close();
    applyLock();
    connect();
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not reach the server' };
  }
});

ipcMain.handle('get-state', () => ({
  cafeName: config?.cafeName ?? 'PanCafe',
  computerName: config?.computerName ?? '',
  connected: socket?.connected ?? false,
}));

/* ---------------- app lifecycle ---------------- */

// Single instance — a second copy would fight over the kiosk window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    // Kill common global escape shortcuts while the agent runs.
    for (const acc of ['CommandOrControl+W', 'CommandOrControl+Q', 'F11', 'CommandOrControl+Shift+I']) {
      try {
        globalShortcut.register(acc, () => undefined);
      } catch {
        /* best effort */
      }
    }
    config = loadConfig();
    if (!config) {
      createEnrollWindow();
    } else {
      applyLock();
      connect();
    }
  });

  app.on('window-all-closed', () => {
    // Having this listener prevents the default quit-on-close behaviour;
    // the agent must keep guarding the PC.
    if (!allowQuit && !unlocked && config) createLockWindow();
  });

  app.on('will-quit', (e) => {
    if (!allowQuit) e.preventDefault();
    globalShortcut.unregisterAll();
  });
}
