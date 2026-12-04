import { BrowserWindow, screen, type Session } from "electron";
import { notchBounds } from "./notch-layout";
import { isAllowedOrigin, originOf } from "./security";

/** Deny every permission (camera, mic, notifications, …) until a feature opts in on purpose. */
export function hardenSession(session: Session): void {
  session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
}

/** Pins a window's content to the app's own origin: no popups, no navigation away, no <webview>. */
function lockToOrigin(window: BrowserWindow, appOrigin: string): void {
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
}

/** The app's one window: a frameless pill anchored to the notch (top centre elsewhere). */
export function createNotchWindow(startUrl: string, preloadPath: string): BrowserWindow {
  const display = screen.getPrimaryDisplay();
  const bounds = notchBounds(display, process.platform);
  const window = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    // panel: a non-activating macOS window that can sit over the menu bar; toolbar is the Windows peer.
    type: process.platform === "darwin" ? "panel" : "toolbar",
    enableLargerThanScreen: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  window.setAlwaysOnTop(true, "status");
  // On every desktop Space, but hidden over full-screen apps.
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  lockToOrigin(window, originOf(startUrl));

  window.once("ready-to-show", () => window.showInactive());
  void window.loadURL(startUrl);
  return window;
}

/** Keeps the pill on the primary display's notch (displays plugged in, removed or rescaled). */
export function placeNotchWindow(window: BrowserWindow): void {
  window.setBounds(notchBounds(screen.getPrimaryDisplay(), process.platform));
}
