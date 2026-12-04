import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import { app, BrowserWindow, screen, session } from "electron";
import path from "node:path";
import { registerIpcHandlers } from "./ipc";
import type { NotchMode } from "./notch-layout";
import { APP_SCHEME, handleAppProtocol, registerAppScheme } from "./protocol";
import { getStartUrl, originOf } from "./security";
import { registerVoiceShortcut } from "./voice-shortcut";
import { createNotchWindow, hardenSession, placeNotchWindow } from "./window";

registerAppScheme();
app.enableSandbox();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const startUrl = getStartUrl({ isPackaged: app.isPackaged, env: process.env });
  // Not __dirname: Bun's bundler bakes in the *source* folder at build time.
  const preloadPath = path.join(app.getAppPath(), "dist-electron", "preload.cjs");
  let notchWindow: BrowserWindow | null = null;
  let mode: NotchMode = "closed";

  const openWindow = () => {
    mode = "closed";
    notchWindow = createNotchWindow(startUrl, preloadPath);
    notchWindow.on("closed", () => {
      notchWindow = null;
    });
  };

  /** The shortcut or the Dock: open the panel and give it keyboard focus for the task box. */
  const requestOpen = () => {
    if (!notchWindow) return openWindow();
    notchWindow.focus();
    notchWindow.webContents.send(IPC_CHANNELS.notchOpenRequested);
  };

  void app.whenReady().then(() => {
    hardenSession(session.defaultSession);
    if (startUrl.startsWith(`${APP_SCHEME}:`)) {
      handleAppProtocol(path.join(app.getAppPath(), "out"));
    }
    const voiceShortcut = registerVoiceShortcut(requestOpen);
    registerIpcHandlers(originOf(startUrl), {
      voiceShortcut: () => voiceShortcut,
      setNotchOpen: (open) => {
        mode = open ? "open" : "closed";
        if (notchWindow) placeNotchWindow(notchWindow, mode);
      },
    });
    openWindow();

    // Keep the pill on the notch when displays are plugged in, removed or rescaled.
    const reposition = () => notchWindow && placeNotchWindow(notchWindow, mode);
    screen.on("display-added", reposition);
    screen.on("display-removed", reposition);
    screen.on("display-metrics-changed", reposition);

    // macOS: clicking the Dock icon opens the panel (or brings the pill back if it was closed).
    app.on("activate", requestOpen);
  });

  // macOS apps stay alive with no windows; Windows and Linux quit.
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
