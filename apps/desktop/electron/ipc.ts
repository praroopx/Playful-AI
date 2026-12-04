import {
  AppInfoSchema,
  IPC_CHANNELS,
  NotchOpenSchema,
  VoiceShortcutSchema,
  parseInput,
  type AppInfo,
  type VoiceShortcut,
} from "@desktop-agent/shared";
import { app, ipcMain, type IpcMainInvokeEvent } from "electron";
import { isAllowedOrigin } from "./security";

type Handlers = {
  /** The registered voice shortcut, read when the renderer asks. */
  voiceShortcut(): VoiceShortcut;
  /** Grow (true) or shrink (false) the notch window. */
  setNotchOpen(open: boolean): void;
};

/**
 * Every handler checks the sender's origin first, then validates its input with
 * `parseInput(schema, value)` from @desktop-agent/shared before using it.
 */
export function registerIpcHandlers(appOrigin: string, handlers: Handlers): void {
  const assertTrusted = (event: IpcMainInvokeEvent) => {
    if (!isAllowedOrigin(event.senderFrame?.url, appOrigin)) {
      throw new Error("Blocked IPC call from an untrusted sender");
    }
  };

  ipcMain.handle(IPC_CHANNELS.getAppInfo, (event): AppInfo => {
    assertTrusted(event);
    return AppInfoSchema.parse({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron,
    });
  });

  ipcMain.handle(IPC_CHANNELS.getVoiceShortcut, (event): VoiceShortcut => {
    assertTrusted(event);
    return VoiceShortcutSchema.parse(handlers.voiceShortcut());
  });

  ipcMain.handle(IPC_CHANNELS.setNotchOpen, (event, value: unknown) => {
    assertTrusted(event);
    handlers.setNotchOpen(parseInput(NotchOpenSchema, value));
  });
}
