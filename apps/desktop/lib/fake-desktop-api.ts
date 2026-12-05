import { BRAIN_MODEL, FALLBACK_MODEL, type AppInfo, type DesktopApi } from "@desktop-agent/shared";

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
    ...overrides,
  };
}
