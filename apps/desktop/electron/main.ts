import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import type { VoiceEvent } from "@desktop-agent/shared";
import { app, BrowserWindow, powerMonitor, screen, session, shell, systemPreferences } from "electron";
import path from "node:path";
import { registerIpcHandlers } from "./ipc";
import type { NotchMode } from "./notch-layout";
import { APP_SCHEME, handleAppProtocol, registerAppScheme } from "./protocol";
import { getStartUrl, originOf } from "./security";
import { MICROPHONE_SETTINGS_URL, watchUntil } from "./voice/access";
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
    const sendVoice = (event: VoiceEvent) => notchWindow?.webContents.send(IPC_CHANNELS.voiceEvent, event);
    const voice = new VoiceSession({
      send: sendVoice,
      endedByApp: () => pushToTalk.sessionEnded(),
      modelsReady,
      microphoneAllowed,
      transcribe: (samples) => engine.transcribe(samples),
      speak: (text) => engine.speak(text),
      warm: () => void engine.warm().catch(() => {}), // a failure shows up on the transcribe that follows
    });
    // Option + Space only ever talks; it never opens the panel or takes focus.
    const pushToTalk = startPushToTalk({
      onStart: () => void voice.start(),
      onStop: () => voice.stop(),
      onCancel: () => voice.cancel(),
    });
    // Test hook for scripts/smoke-voice.ts, reachable only through main's --inspect port. A packaged app,
    // or any run without PLAYFUL_E2E=1, never has it (scripts/smoke.ts checks it is absent).
    if (!app.isPackaged && process.env.PLAYFUL_E2E === "1") {
      Object.assign(globalThis, { __playfulVoiceE2E: { start: () => voice.start(), stop: () => voice.stop() } });
    }

    // After sleep or a locked screen the key hook may have stopped getting events, and a key release
    // during sleep is lost: drop any open turn and restart the hook. (Not verified on a real sleep yet.)
    const rehook = () => {
      voice.cancel();
      if (pushToTalk.restart({ force: true })) sendVoice({ type: "status-changed" });
    };
    powerMonitor.on("resume", rehook);
    powerMonitor.on("unlock-screen", rehook);

    let accessWatch: { cancel(): void } | null = null;
    app.on("will-quit", () => {
      accessWatch?.cancel();
      pushToTalk.dispose();
      engine.dispose();
    });

    /** "Enable hold-to-talk": macOS's prompt, then switch to hold mode as soon as the box is ticked. */
    const requestAccessibility = () => {
      if (pushToTalk.mode === "hold") return; // already granted: nothing to ask or watch
      accessWatch?.cancel();
      const switched = () => {
        if (!pushToTalk.restart()) return false;
        sendVoice({ type: "status-changed" });
        return true;
      };
      if (pushToTalk.requestAccess() && switched()) return;
      accessWatch = watchUntil(switched, { everyMs: 2000, forMs: 120_000 });
    };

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
      voiceAudio: (turn, chunk) => voice.addAudio(turn, chunk),
      voiceAudioEnd: (turn) => voice.end(turn),
      voiceCancel: (turn) => voice.cancelVoice(turn),
      voiceRequestAccess: (request) => {
        if (request === "accessibility") return requestAccessibility();
        const url = MICROPHONE_SETTINGS_URL[process.platform];
        if (url) void shell.openExternal(url);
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
