import type { DesktopApi } from "@desktop-agent/shared";
import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import { contextBridge, ipcRenderer } from "electron";

// The renderer gets exactly these functions as `window.api`, never ipcRenderer itself.
const api: DesktopApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo),
};

contextBridge.exposeInMainWorld("api", api);
