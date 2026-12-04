import { BrowserWindow, type Session } from "electron";
import { isAllowedOrigin, originOf } from "./security";

/** Deny every permission (camera, mic, notifications, …) until a feature opts in on purpose. */
export function hardenSession(session: Session): void {
  session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
}

/** The only way this app opens a window: sandboxed, isolated, and pinned to the app's own origin. */
export function createMainWindow(startUrl: string, preloadPath: string): BrowserWindow {
  const appOrigin = originOf(startUrl);
  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });

  const { webContents } = window;
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", (event) => {
    if (!isAllowedOrigin(event.url, appOrigin)) event.preventDefault();
  });
  webContents.on("will-redirect", (event) => {
    if (!isAllowedOrigin(event.url, appOrigin)) event.preventDefault();
  });
  webContents.on("will-attach-webview", (event) => event.preventDefault());
  webContents.on("did-finish-load", () => console.log(`renderer loaded: ${webContents.getURL()}`));

  window.once("ready-to-show", () => window.show());
  void window.loadURL(startUrl);
  return window;
}
