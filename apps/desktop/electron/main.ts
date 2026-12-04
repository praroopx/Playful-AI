import { app, BrowserWindow, session } from "electron";
import path from "node:path";
import { registerIpcHandlers } from "./ipc";
import { APP_SCHEME, handleAppProtocol, registerAppScheme } from "./protocol";
import { getStartUrl, originOf } from "./security";
import { createMainWindow, hardenSession } from "./window";

registerAppScheme();
app.enableSandbox();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  const startUrl = getStartUrl({ isPackaged: app.isPackaged, env: process.env });
  // Not __dirname: Bun's bundler bakes in the *source* folder at build time.
  const preloadPath = path.join(app.getAppPath(), "dist-electron", "preload.cjs");
  let mainWindow: BrowserWindow | null = null;

  const openWindow = () => {
    mainWindow = createMainWindow(startUrl, preloadPath);
    mainWindow.on("closed", () => {
      mainWindow = null;
    });
  };

  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  void app.whenReady().then(() => {
    hardenSession(session.defaultSession);
    if (startUrl.startsWith(`${APP_SCHEME}:`)) {
      handleAppProtocol(path.join(app.getAppPath(), "out"));
    }
    registerIpcHandlers(originOf(startUrl));
    openWindow();

    // macOS: clicking the Dock icon with no windows open makes a new one.
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) openWindow();
    });
  });

  // macOS apps stay alive with no windows; Windows and Linux quit.
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
