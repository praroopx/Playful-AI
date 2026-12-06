import { IPC_CHANNELS } from "@desktop-agent/shared/channels";
import type { AutomationEvent, VoiceEvent } from "@desktop-agent/shared";
import { app, BrowserWindow, globalShortcut, powerMonitor, safeStorage, screen, session, shell, systemPreferences } from "electron";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CATALOG, SKILLBOOK, validatePlan } from "@desktop-agent/agent-core";
import { BRAIN_MODEL } from "@desktop-agent/shared";
import { createContextProvider } from "./automation/context";
import type { Brain } from "./brain/brain";
import { SMALL_MODEL, createTieredBrain } from "./brain/tiered";
import { createMemoryStore } from "./memory/memory-store";
import { createTaskHistory } from "./memory/task-history";
import { createUsageLedger } from "./memory/usage-ledger";
import { createUserSkills } from "./memory/user-skills";
import { createGroqBrain } from "./brain/groq";
import { Conversation } from "./brain/conversation";
import { createKeyStore } from "./brain/key-store";
import type { AutomationControl } from "./automation/automation-ipc";
import { CooperativeControl } from "./automation/cooperative";
import { createActionLog } from "./automation/action-log";
import { type KeyPress, createConfirmGate } from "./automation/confirm";
import { agentDesktopBinary } from "./automation/macos/executor";
import { type E2ETask, createPauseE2E } from "./automation/pause-e2e";
import { NEVER_READ, withPermissionWords } from "./automation/permissions";
import { createRouter, standardApps } from "./automation/router";
import { buildVocabulary, correctTranscript } from "./voice/vocabulary";
import { runCommand } from "./automation/run";
import { HostClient } from "./automation/macos/host-client";
import { type Automation, createResponder } from "./brain/responder";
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

/** How long a sensitive step waits for Return before it counts as "no" (the approved Task 10 plan: 15 s). */
const CONFIRM_TIMEOUT_MS = 15_000;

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
  /** The panel's last key presses, as main sees them (R5: a confirmation's yes needs a real Return here). */
  const panelKeys: KeyPress[] = [];

  const openWindow = () => {
    mode = "closed";
    notchWindow = createNotchWindow(startUrl, preloadPath);
    notchWindow.webContents.on("before-input-event", (_event, input) => {
      if (input.type !== "keyDown") return;
      const key = input.key === "Enter" ? "Enter" : "other"; // which other key is never kept
      panelKeys.push({ at: Date.now(), key, repeat: input.isAutoRepeat, modified: input.alt || input.control || input.meta || input.shift });
      if (panelKeys.length > 20) panelKeys.shift();
    });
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
      file: path.join(app.getPath("userData"), "brain-key.bin"),
      retired: [path.join(app.getPath("userData"), "brain-key-zhipu.bin")], // the removed GLM backup's key (2026-12-06)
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
    // Phase A: what Reze keeps for the user, in the app's data folder (history 30 days, usage 90, memory and routines
    // until the user removes them; memory and routines are only ever added with their OK).
    const dataDir = app.getPath("userData");
    const taskHistory = createTaskHistory({ dir: path.join(dataDir, "task-history") });
    const usage = createUsageLedger({ dir: path.join(dataDir, "usage") });
    const memoryStore = createMemoryStore({ file: path.join(dataDir, "memory.json") });
    const userSkills = createUserSkills({ file: path.join(dataDir, "skills.json"), catalog: CATALOG });
    /** Every call's tokens go to the usage ledger (cost per task and per day), tagged with the model that answered. */
    const counted = (brain: Brain, model: string): Brain => ({
      async *stream(system, history, signal, tools) {
        for await (const event of brain.stream(system, history, signal, tools)) {
          if (event.type === "usage") usage.add({ model, prompt: event.promptTokens, completion: event.completionTokens });
          yield event;
        }
      },
    });
    const groqKey = () => keyStore.key();
    // Cheap model first (Phase A) is built but OFF: measured on real Groq (2026-12-06, plan eval, 2 runs × 4 tasks) it
    // was worse on the user's free-tier keys: gpt-oss-20b was rate-limited or wrong on most calls, so nearly every
    // request escalated: ~2,500 tokens per task against 1,186 for gpt-oss-120b alone, and ~1.2 s slower. Turn it on
    // with PLAYFUL_CHEAP_FIRST=1 (for example on a paid tier). Test runs (a local fake Groq) keep the single brain.
    const cheapFirst = process.env.PLAYFUL_CHEAP_FIRST === "1";
    // Groq only: the GLM backup was removed (user, 2026-12-06: "useless").
    const brain: Brain = testBrainUrl
      ? createGroqBrain({ key: groqKey, url: testBrainUrl })
      : !cheapFirst
        ? counted(createGroqBrain({ key: groqKey }), BRAIN_MODEL)
        : createTieredBrain({
          small: counted(createGroqBrain({ key: groqKey, model: SMALL_MODEL }), SMALL_MODEL),
          large: counted(createGroqBrain({ key: groqKey }), BRAIN_MODEL),
          validPlan: (plan) => validatePlan(plan, CATALOG, [...SKILLBOOK, ...userSkills.asSkills()]).ok,
          ...(!app.isPackaged ? { log: (line: string) => console.log(`[reze] ${line}`) } : {}),
        });
    // Task 10: desktop automation (R4 router, R5 confirmation and action log) under Cooperative Control (P0–P4).
    // reze-host starts on first use. Test runs (PLAYFUL_E2E) never get real automation: only smoke-pause's fake tasks.
    const emitAutomation = (event: AutomationEvent) => notchWindow?.webContents.send(IPC_CHANNELS.automationEvent, event);
    // A run claims Escape for its whole life (voice may be idle) and gives it back when it ends.
    const automationCancel = () => {
      const controller = new AbortController();
      const release = escapeKey.claim("automation", () => controller.abort());
      return { signal: controller.signal, release };
    };
    // Sensitive steps wait for a click on the card, then Return. The card does NOT take keyboard focus when it appears:
    // a Return the person was typing elsewhere would land in it and approve something unread (final checks, 2026-12-06:
    // real Return presses reached the card mid-test). Clicking the non-activating panel focuses it without activating
    // Playful AI, so the target app stays active and the monitor doesn't read it as the person taking over.
    const gate = createConfirmGate({
      emit: (event) => emitAutomation(event),
      timeoutMs: CONFIRM_TIMEOUT_MS,
      keys: { now: Date.now, seen: () => panelKeys },
    });
    // Test runs only (unpackaged + PLAYFUL_E2E=1): scripts/smoke-pause.ts drives the paused and confirm cards with
    // fake tasks that touch nothing; then the real host is never started. scripts/smoke.ts checks the hook is absent.
    const pauseE2E =
      !app.isPackaged && process.env.PLAYFUL_E2E === "1" ? createPauseE2E({ emit: emitAutomation, cancel: automationCancel, confirm: (text, signal) => gate.confirm(text, signal) }) : null;
    if (pauseE2E) {
      Object.assign(globalThis, {
        __playfulPauseE2E: {
          start: (task: E2ETask) => pauseE2E.start(task),
          pausedId: () => pauseE2E.control.pausedId,
          lastResult: () => pauseE2E.lastResult(),
          keys: () => panelKeys.map((k) => ({ ...k, at: k.at - Date.now() })),
          // As a keyboard does: a key press delivered to the panel through Electron's input path.
          press: (keyCode: "Return" | "Escape") => {
            notchWindow?.webContents.sendInputEvent({ type: "keyDown", keyCode });
            notchWindow?.webContents.sendInputEvent({ type: "keyUp", keyCode });
          },
          // As the Dock does: open the panel.
          open: () => notchWindow?.webContents.send(IPC_CHANNELS.notchOpenRequested),
        },
      });
    }
    const host = process.platform === "darwin" && !pauseE2E ? new HostClient({ binary: path.join(app.getAppPath(), "native", "bin", `reze-host-darwin-${process.arch}`) }) : null;
    const cooperativeControl = pauseE2E?.control ?? (host ? new CooperativeControl({ host, emit: emitAutomation, cancel: automationCancel }) : null);
    const cooperative: AutomationControl = {
      resume: (request) => cooperativeControl?.resume(request) ?? Promise.resolve({ accepted: false }),
      stop: (request) => cooperativeControl?.stop(request) ?? { accepted: false },
      confirm: (request) => gate.answer(request),
      get pausedId() {
        return cooperativeControl?.pausedId ?? null;
      },
    };
    app.on("will-quit", () => void host?.stop());
    const actionLog = createActionLog({ dir: path.join(app.getPath("userData"), "action-log") });
    const contextProvider = host && !pauseE2E ? createContextProvider({ host, neverRead: () => NEVER_READ }) : null;
    const automation: Automation | undefined =
      host && cooperativeControl
        ? {
            executor: withPermissionWords(
              createRouter({ host, run: runCommand, desktop: agentDesktopBinary(path.join(app.getPath("userData"), "agent-desktop")) }),
            ),
            confirm: (text, signal) => gate.confirm(text, signal),
            neverRead: NEVER_READ,
            onStep: (step) => actionLog.record(step),
            cooperative: cooperativeControl,
          }
        : undefined;
    const responder = createResponder({
      brain,
      conversation: new Conversation(),
      configured: () => keyStore.status().configured,
      speak: cachedSpeech((text) => engine.speak(text)),
      // Without automation (other platforms, test runs) the old structured requests are only counted, never run.
      onActions: (requests) => console.log(`brain: ${requests.length} action request(s), not executed`),
      ...(automation ? { automation } : {}),
      // Phase A: where the user is, what they asked Reze to remember, their routines, and the task history.
      ...(contextProvider ? { context: (signal: AbortSignal) => contextProvider.now(signal) } : {}),
      memory: () => memoryStore.promptLines(),
      memoryStore,
      userSkills,
      history: taskHistory,
      // Development only: the conversation in the dev terminal, so a bad reply can be traced (user, 2026-12-06).
      ...(!app.isPackaged ? { log: (line: string) => console.log(`[reze] ${line}`) } : {}),
    });
    /** Installed apps, Reze's built-in developer terms and the user's routine names; rebuilt at most once a minute. */
    let vocabularyCache: { at: number; terms: ReturnType<typeof buildVocabulary> } | null = null;
    const vocabulary = () => {
      if (!vocabularyCache || Date.now() - vocabularyCache.at > 60_000) {
        vocabularyCache = { at: Date.now(), terms: buildVocabulary({ apps: process.platform === "darwin" ? standardApps() : [], user: userSkills.list().map((s) => s.name) }) };
      }
      return vocabularyCache.terms;
    };
    const escapeKey = createEscapeKey({
      register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
      onEscape: () => voice.interrupt(),
    });

    const voice = new VoiceSession({
      send: sendVoice,
      endedByApp: () => pushToTalk.sessionEnded(),
      // Context-aware transcription (user, 2026-12-06): names the speech model mishears ("anti gravity", "fast a p i",
      // "Reese") are corrected from the vocabulary before Reze acts; protected words (delete, send, quit, rm …) are
      // never changed or created, and every correction is logged.
      respond: (text, signal) => {
        const fixed = correctTranscript(text, vocabulary());
        if (fixed.changes.length && !app.isPackaged) console.log(`[reze] corrected: ${fixed.changes.map((c) => `${c.from} → ${c.to}`).join(", ")}`);
        return responder.respond(fixed.text, signal);
      },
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
      // A typed task can now act for a while: Escape (claimed for the task's life) cancels it, not a 30 s timer.
      // The brain keeps its own silence timeouts.
      ask: async (task) => {
        const controller = new AbortController();
        const release = escapeKey.claim(`task:${crypto.randomUUID()}`, () => controller.abort()); // one owner per task: a second task never drops the first one's Escape
        try {
          return await responder.ask(task, controller.signal);
        } finally {
          release();
        }
      },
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
