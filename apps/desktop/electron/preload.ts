import type { AutomationEvent, DesktopApi, VoiceEvent } from "@desktop-agent/shared";
import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import { contextBridge, ipcRenderer } from "electron";

/** Subscribes to a main → renderer event; wrapped so the page never receives the IpcRendererEvent (it exposes `sender`). */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: unknown, payload: T) => listener(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

// The renderer gets exactly these functions as `window.api`, never ipcRenderer itself.
const api: DesktopApi = {
  getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo),
  getVoiceStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getVoiceStatus),
  setNotchMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.setNotchMode, mode),
  onNotchOpenRequested: (listener) => subscribe(IPC_CHANNELS.notchOpenRequested, () => listener()),
  onVoiceEvent: (listener) => subscribe<VoiceEvent>(IPC_CHANNELS.voiceEvent, listener),
  sendVoiceAudio: (turn, chunk) => ipcRenderer.send(IPC_CHANNELS.voiceAudio, turn, chunk),
  endVoiceAudio: (turn) => ipcRenderer.invoke(IPC_CHANNELS.voiceAudioEnd, turn),
  cancelVoice: (turn) => ipcRenderer.invoke(IPC_CHANNELS.voiceCancel, turn),
  requestVoiceAccess: (request) => ipcRenderer.invoke(IPC_CHANNELS.voiceRequestAccess, request),
  getBrainStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getBrainStatus),
  setBrainKey: (key) => ipcRenderer.invoke(IPC_CHANNELS.setBrainKey, key),
  clearBrainKey: () => ipcRenderer.invoke(IPC_CHANNELS.clearBrainKey),
  ask: (task) => ipcRenderer.invoke(IPC_CHANNELS.brainAsk, task),
  onAutomationEvent: (listener) => subscribe<AutomationEvent>(IPC_CHANNELS.automationEvent, listener),
  // The page can only answer with an id: main checks it and alone decides to resume (and clear the host's latch).
  resumeAutomation: (request) => ipcRenderer.invoke(IPC_CHANNELS.automationResume, request),
  stopAutomation: (request) => ipcRenderer.invoke(IPC_CHANNELS.automationStop, request),
  confirmAutomation: (request) => ipcRenderer.invoke(IPC_CHANNELS.automationConfirm, request),
};

contextBridge.exposeInMainWorld("api", api);
