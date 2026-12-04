import { app, BrowserWindow, screen, session } from "electron";
import path from "node:path";
import { registerIpcHandlers } from "./ipc";
import { APP_SCHEME, handleAppProtocol, registerAppScheme } from "./protocol";
import { getStartUrl, originOf } from "./security";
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

  const openWindow = () => {
    notchWindow = createNotchWindow(startUrl, preloadPath);
    notchWindow.on("closed", () => {
      notchWindow = null;
    });
  };

  void app.whenReady().then(() => {
    hardenSession(session.defaultSession);
    if (startUrl.startsWith(`${APP_SCHEME}:`)) {
      handleAppProtocol(path.join(app.getAppPath(), "out"));
    }
    registerIpcHandlers(originOf(startUrl));
    openWindow();

    // Keep the pill on the notch when displays are plugged in, removed or rescaled.
    const reposition = () => notchWindow && placeNotchWindow(notchWindow);
    screen.on("display-added", reposition);
    screen.on("display-removed", reposition);
    screen.on("display-metrics-changed", reposition);

    // macOS: clicking the Dock icon with no window open brings the pill back.
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) openWindow();
    });
  });

  // macOS apps stay alive with no windows; Windows and Linux quit.
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
