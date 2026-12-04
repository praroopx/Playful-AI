import type { DesktopApi } from "@desktop-agent/shared";
import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import { contextBridge, ipcRenderer } from "electron";

// The renderer gets exactly these functions as `window.api`, never ipcRenderer itself.
const api: DesktopApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo),
  getVoiceShortcut: () => ipcRenderer.invoke(IPC_CHANNELS.getVoiceShortcut),
  setNotchOpen: (open) => ipcRenderer.invoke(IPC_CHANNELS.setNotchOpen, open),
  onNotchOpenRequested: (listener) => {
    // Wrapped so the renderer never receives the IpcRendererEvent (it exposes `sender`).
    const handler = () => listener();
    ipcRenderer.on(IPC_CHANNELS.notchOpenRequested, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.notchOpenRequested, handler);
  },
};

contextBridge.exposeInMainWorld("api", api);
