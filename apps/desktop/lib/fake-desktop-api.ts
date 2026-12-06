import { BRAIN_MODEL, FALLBACK_MODEL, type AppInfo, type AutomationEvent, type DesktopApi } from "@desktop-agent/shared";

export const SAMPLE_APP_INFO: AppInfo = {
  name: "Playful AI",
  version: "0.1.0",
  platform: "darwin",
  electron: "45.6.1",
};

const noFallback = { configured: false, source: "none", model: FALLBACK_MODEL } as const;

/** A complete DesktopApi for tests; override only the methods a test cares about. */
export function fakeDesktopApi(overrides: Partial<DesktopApi> = {}): DesktopApi {
  return {
    getAppInfo: async () => SAMPLE_APP_INFO,
    getVoiceStatus: async () => ({ accelerator: "Alt+Space", registered: true, mode: "hold", models: "ready" }),
    setNotchMode: async () => {},
    onNotchOpenRequested: () => () => {},
    onVoiceEvent: () => () => {},
    sendVoiceAudio: () => {},
    endVoiceAudio: async () => {},
    cancelVoice: async () => {},
    requestVoiceAccess: async () => {},
    getBrainStatus: async () => ({ configured: false, source: "none", model: BRAIN_MODEL, fallback: noFallback }),
    setBrainKey: async () => ({ configured: true, source: "keychain", model: BRAIN_MODEL, fallback: noFallback }),
    clearBrainKey: async () => ({ configured: false, source: "none", model: BRAIN_MODEL, fallback: noFallback }),
    ask: async () => ({ ok: true, text: "An answer." }),
    onAutomationEvent: () => () => {},
    resumeAutomation: async () => ({ accepted: false }),
    stopAutomation: async () => ({ accepted: false }),
    ...overrides,
  };
}

export const SAMPLE_TASK_ID = "6f1c0a52-3d1e-4b8a-9f00-1c2d3e4f5a6b";

/**
 * A paused task played through the fake bridge (P4), in main's order: `pause()` sends "paused"; Continue sends
 * "resumed" then "ended"; Stop sends "ended"; a wrong id is refused. Nothing real runs: there is no main here.
 */
export function fakeAutomation(options: { question?: string } = {}) {
  const listeners = new Set<(event: AutomationEvent) => void>();
  const sent: unknown[] = [];
  let held: string | null = null;
  const emit = (event: AutomationEvent) => listeners.forEach((listener) => listener(event));
  const overrides: Partial<DesktopApi> = {
    onAutomationEvent: (listener) => (listeners.add(listener), () => void listeners.delete(listener)),
    resumeAutomation: async (request) => {
      sent.push(request);
      if (request.id !== held) return { accepted: false };
      held = null;
      emit({ type: "resumed", id: request.id });
      emit({ type: "ended", id: request.id, say: "Done." });
      return { accepted: true };
    },
    stopAutomation: async (request) => {
      sent.push(request);
      if (request.id !== held) return { accepted: false };
      held = null;
      emit({ type: "ended", id: request.id, say: "Okay, I stopped that task." });
      return { accepted: true };
    },
  };
  return {
    api: fakeDesktopApi(overrides),
    /** What the page sent (only ever an id and, for an uncertain step, an answer). */
    sent,
    pause(): void {
      held = SAMPLE_TASK_ID;
      emit({
        type: "paused",
        id: SAMPLE_TASK_ID,
        reason: "click",
        done: ["Set the volume to 20%"],
        left: ["Set the volume to 40%", "Set the volume to 60%"],
        ...(options.question ? { question: options.question } : {}),
      });
    },
  };
}
