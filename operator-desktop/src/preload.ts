import { contextBridge, ipcRenderer } from 'electron';

/** Minimal bridge for the setup window only — no privileged surface. */
contextBridge.exposeInMainWorld('operator', {
  connect: (serverUrl: string) => ipcRenderer.invoke('operator-connect', { serverUrl }),
  getConfig: () => ipcRenderer.invoke('operator-get-config'),
});
