import { AppInfoSchema, IPC_CHANNELS, type AppInfo } from "@desktop-agent/shared";
import { app, ipcMain } from "electron";
import { isAllowedOrigin } from "./security";

/**
 * Every handler checks the sender's origin first. Handlers that take input must
 * also run `parseInput(schema, value)` from @desktop-agent/shared before using it.
 */
export function registerIpcHandlers(appOrigin: string): void {
  ipcMain.handle(IPC_CHANNELS.getAppInfo, (event): AppInfo => {
    if (!isAllowedOrigin(event.senderFrame?.url, appOrigin)) {
      throw new Error("Blocked IPC call from an untrusted sender");
    }
    return AppInfoSchema.parse({
      name: app.getName(),
      version: app.getVersion(),
      platform: process.platform,
      electron: process.versions.electron,
    });
  });
}
