import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import type { AutomationEvent, VoiceEvent } from "@desktop-agent/shared";
import { app, BrowserWindow, globalShortcut, powerMonitor, safeStorage, screen, session, shell, systemPreferences } from "electron";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createFallbackBrain } from "./brain/fallback";
import { createGroqBrain } from "./brain/groq";
import { createZhipuBrain } from "./brain/zhipu";
import { Conversation } from "./brain/conversation";
import { createKeyStore } from "./brain/key-store";
import type { AutomationControl } from "./automation/automation-ipc";
import { CooperativeControl } from "./automation/cooperative";
import { createPauseE2E } from "./automation/pause-e2e";
import { HostClient } from "./automation/macos/host-client";
import { createResponder } from "./brain/responder";
import { registerIpcHandlers } from "./ipc";
import { grantedMode, type NotchMode } from "./notch-layout";
import { APP_SCHEME, handleAppProtocol, registerAppScheme } from "./protocol";
import { getStartUrl, originOf } from "./security";
import { MICROPHONE_SETTINGS_URL, watchUntil } from "./voice/access";
import { SpeechEngine } from "./voice/engine-client";
import { createEscapeKey } from "./voice/escape";
import { cachedSpeech } from "./voice/speech-cache";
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
    // The brain: only text goes to Groq; the key is encrypted with the OS keychain (safeStorage).
    const keyStore = createKeyStore({
      files: { groq: path.join(app.getPath("userData"), "brain-key.bin"), zhipu: path.join(app.getPath("userData"), "brain-key-zhipu.bin") },
      env: process.env,
      allowEnv: !app.isPackaged, // GROQ_API_KEY (.env.local) is for development only
      crypto: {
        available: () => safeStorage.isEncryptionAvailable(),
        encrypt: (text) => safeStorage.encryptString(text),
        decrypt: (bytes) => safeStorage.decryptString(Buffer.from(bytes)),
      },
      fs: {
        read: (file) => {
          try {
            return readFileSync(file);
          } catch {
            return null;
          }
        },
        write: (file, bytes) => writeFileSync(file, bytes, { mode: 0o600 }),
        remove: (file) => rmSync(file, { force: true }),
      },
    });
    // Test runs only (unpackaged + PLAYFUL_E2E=1): smoke-voice.ts points the brain at a local fake Groq.
    // Only a loopback URL: a test hook must never be able to send the key anywhere else.
    const e2eUrl = !app.isPackaged && process.env.PLAYFUL_E2E === "1" ? process.env.PLAYFUL_E2E_BRAIN_URL : undefined;
    const testBrainUrl = e2eUrl?.startsWith("http://127.0.0.1:") ? e2eUrl : undefined;
    // Groq first; when Groq is rate-limited (or down) before answering, the free GLM backup answers instead.
    const brain = createFallbackBrain([
      { brain: createGroqBrain({ key: () => keyStore.key("groq"), ...(testBrainUrl ? { url: testBrainUrl } : {}) }), available: () => keyStore.key("groq") !== null },
      { brain: createZhipuBrain({ key: () => keyStore.key("zhipu") }), available: () => !testBrainUrl && keyStore.key("zhipu") !== null },
    ]);
    const responder = createResponder({
      brain,
      conversation: new Conversation(),
      // Groq is required; the GLM key is only ever a backup, matching what the panel shows.
      configured: () => keyStore.status().configured,
      speak: cachedSpeech((text) => engine.speak(text)),
      // Structured action requests for the execution layer (Task 10). Nothing executes them yet; only the count is logged.
      onActions: (requests) => console.log(`brain: ${requests.length} action request(s), not executed`),
    });
    const escapeKey = createEscapeKey({
      register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
      onEscape: () => voice.interrupt(),
    });

    const voice = new VoiceSession({
      send: sendVoice,
      endedByApp: () => pushToTalk.sessionEnded(),
      respond: (text, signal) => responder.respond(text, signal),
      busy: (busy) => escapeKey.setBusy(busy),
      now: Date.now,
      later: (run, ms) => {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      modelsReady,
      microphoneAllowed,
      transcribe: (samples) => engine.transcribe(samples),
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
      Object.assign(globalThis, { __playfulVoiceE2E: { start: () => voice.start(), stop: () => voice.stop(), interrupt: () => voice.interrupt() } });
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
      escapeKey.dispose();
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

    // Cooperative Control (Task 10, P3). reze-host starts only on first use: nothing runs automation yet (R4/R5 wire
    // it into the responder), so until then Continue/Stop simply find no paused task.
    const emitAutomation = (event: AutomationEvent) => notchWindow?.webContents.send(IPC_CHANNELS.automationEvent, event);
    // A resumed run claims Escape for its whole life (voice may be idle), and gives it back when it ends.
    const automationCancel = () => {
      const controller = new AbortController();
      const release = escapeKey.claim("automation", () => controller.abort());
      return { signal: controller.signal, release };
    };
    // Test runs only (unpackaged + PLAYFUL_E2E=1): scripts/smoke-pause.ts drives the paused card (P4) with a fake
    // task that touches nothing; then the real host is never started. scripts/smoke.ts checks the hook is absent.
    const pauseE2E = !app.isPackaged && process.env.PLAYFUL_E2E === "1" ? createPauseE2E({ emit: emitAutomation, cancel: automationCancel }) : null;
    if (pauseE2E) {
      Object.assign(globalThis, {
        __playfulPauseE2E: {
          start: (question: boolean) => pauseE2E.start({ question }),
          pausedId: () => pauseE2E.control.pausedId,
          // As the Dock does: open the panel.
          open: () => notchWindow?.webContents.send(IPC_CHANNELS.notchOpenRequested),
        },
      });
    }
    const host = process.platform === "darwin" && !pauseE2E ? new HostClient({ binary: path.join(app.getAppPath(), "native", "bin", `reze-host-darwin-${process.arch}`) }) : null;
    const cooperative: AutomationControl =
      pauseE2E?.control ??
      (host
        ? new CooperativeControl({ host, emit: emitAutomation, cancel: automationCancel })
        : { resume: async () => ({ accepted: false }), stop: () => ({ accepted: false }), pausedId: null });
    app.on("will-quit", () => void host?.stop());
    registerIpcHandlers(appOrigin, {
      voiceStatus: () => ({
        accelerator: pushToTalk.accelerator,
        registered: pushToTalk.registered,
        mode: pushToTalk.mode,
        models: modelsReady() ? "ready" : "missing",
      }),
      setNotchMode: (next) => {
        // The tall paused card only while a task is really paused (P4).
        mode = grantedMode(next, cooperative.pausedId !== null);
        if (notchWindow) placeNotchWindow(notchWindow, mode);
      },
      voiceAudio: (turn, chunk) => voice.addAudio(turn, chunk),
      voiceAudioEnd: (turn) => voice.end(turn),
      voiceCancel: (turn) => voice.cancelVoice(turn),
      brainStatus: () => keyStore.status(),
      setBrainKey: (key) => keyStore.save(key),
      clearBrainKey: () => keyStore.clear(),
      ask: (task) => responder.ask(task, AbortSignal.timeout(30_000)),
      automation: cooperative,
      voiceRequestAccess: (request) => {
        if (request === "accessibility") return requestAccessibility();
        const url = MICROPHONE_SETTINGS_URL[process.platform];
        if (url) void shell.openExternal(url);
      },
    });
    openWindow();
    // Load the voice now (about a second), so the first reply is as quick as the rest.
    if (modelsReady()) void responder.warmSpeech().catch(() => {});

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
