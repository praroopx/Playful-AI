import type { AppInfo, DesktopApi } from "@desktop-agent/shared";

export type AppInfoState =
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "ready"; info: AppInfo }
  | { status: "error"; message: string };

/** Asks the main process for app info; never throws, so callers only render states. */
export async function loadAppInfo(api: DesktopApi | null): Promise<AppInfoState> {
  if (!api) return { status: "unavailable" };
  try {
    return { status: "ready", info: await api.getAppInfo() };
  } catch (error) {
    return { status: "error", message: error instanceof Error ? error.message : "Unknown error" };
  }
}
