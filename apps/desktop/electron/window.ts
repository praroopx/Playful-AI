import { BrowserWindow, screen, type Session } from "electron";
import { notchBounds, type NotchMode } from "./notch-layout";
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
    // macOS rounds frameless window corners by default, which clipped the notch's concave top
    // flares into convex corners (seen in a window-server capture). The SVG draws every corner.
    roundedCorners: false,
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

/** Sizes and places the window for the closed pill or the open panel on the primary display. */
export function placeNotchWindow(window: BrowserWindow, mode: NotchMode = "closed"): void {
  window.setBounds(notchBounds(screen.getPrimaryDisplay(), process.platform, mode));
}
