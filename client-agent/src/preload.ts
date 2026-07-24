import { contextBridge, ipcRenderer } from 'electron';

/**
 * Minimal, whitelisted bridge — the renderer can only enroll, read state and
 * subscribe to the channels the main process pushes. No arbitrary IPC.
 */
contextBridge.exposeInMainWorld('agent', {
  enroll: (serverUrl: string, enrollToken: string) =>
    ipcRenderer.invoke('enroll', { serverUrl, enrollToken }),
  getState: () => ipcRenderer.invoke('get-state'),
  on: (channel: string, cb: (payload: unknown) => void) => {
    const allowed = ['state', 'session', 'tick', 'warning', 'message'];
    if (!allowed.includes(channel)) return;
    ipcRenderer.on(channel, (_evt, payload) => cb(payload));
  },
});
