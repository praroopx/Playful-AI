import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import type { VoiceEvent } from "@desktop-agent/shared";
import { app, BrowserWindow, screen, session, systemPreferences } from "electron";
import path from "node:path";
import { registerIpcHandlers } from "./ipc";
import type { NotchMode } from "./notch-layout";
import { APP_SCHEME, handleAppProtocol, registerAppScheme } from "./protocol";
import { getStartUrl, originOf } from "./security";
import { SpeechEngine } from "./voice/engine-client";
import { modelsInstalled, modelsRoot } from "./voice/models";
import { startPushToTalk } from "./voice/push-to-talk";
import { VoiceSession } from "./voice/session";
import { createNotchWindow, hardenSession, placeNotchWindow } from "./window";

registerAppScheme();
app.enableSandbox();

/** macOS asks the user once; Windows and Linux leave microphone access to the OS settings. */
async function microphoneAllowed(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  if (systemPreferences.getMediaAccessStatus("microphone") === "granted") return true;
  return systemPreferences.askForMediaAccess("microphone");
}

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

  /** The Dock: open the panel and give it keyboard focus for the task box. */
  const requestOpen = () => {
    if (!notchWindow) return openWindow();
    notchWindow.focus();
    notchWindow.webContents.send(IPC_CHANNELS.notchOpenRequested);
  };

  void app.whenReady().then(() => {
    const appOrigin = originOf(startUrl);
    hardenSession(session.defaultSession, appOrigin);
    if (startUrl.startsWith(`${APP_SCHEME}:`)) {
      handleAppProtocol(path.join(app.getAppPath(), "out"));
    }

    // Voice: models live in userData (outside the install), inference in an isolated utility process.
    const models = modelsRoot(app.getPath("userData"));
    const modelsReady = () => Object.values(modelsInstalled(models)).every(Boolean);
    const engine = new SpeechEngine({ entryPath: path.join(app.getAppPath(), "dist-electron", "engine.cjs"), modelsRoot: models });
    const voice = new VoiceSession({
      send: (event: VoiceEvent) => notchWindow?.webContents.send(IPC_CHANNELS.voiceEvent, event),
      modelsReady,
      microphoneAllowed,
      transcribe: (samples) => engine.transcribe(samples),
      speak: (text) => engine.speak(text),
    });
    // Option + Space only ever talks; it never opens the panel or takes focus.
    const pushToTalk = startPushToTalk({
      onStart: () => void voice.start(),
      onStop: () => voice.stop(),
      onCancel: () => voice.cancel(),
    });
    app.on("will-quit", () => {
      pushToTalk.dispose();
      engine.dispose();
    });

    registerIpcHandlers(appOrigin, {
      voiceStatus: () => ({
        accelerator: pushToTalk.accelerator,
        registered: pushToTalk.registered,
        mode: pushToTalk.mode,
        models: modelsReady() ? "ready" : "missing",
      }),
      setNotchMode: (next) => {
        mode = next;
        if (notchWindow) placeNotchWindow(notchWindow, mode);
      },
      voiceAudio: (chunk) => voice.addAudio(chunk),
      voiceAudioEnd: () => voice.end(),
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
