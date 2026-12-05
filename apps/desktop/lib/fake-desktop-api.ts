import type { AppInfo, DesktopApi } from "@desktop-agent/shared";

export const SAMPLE_APP_INFO: AppInfo = {
  name: "Playful AI",
  version: "0.1.0",
  platform: "darwin",
  electron: "45.6.1",
};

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
    ...overrides,
  };
}
