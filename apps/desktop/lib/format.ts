import type { AppInfoState } from "./app-info";

export type Tone = "live" | "idle" | "fault";

/** The link to the main process: words for the status line, and its tone (only "fault" draws a mark). */
export function bridgeStatus(state: AppInfoState): { label: string; tone: Tone } {
  switch (state.status) {
    case "ready":
      return { label: "Connected", tone: "live" };
    case "loading":
      return { label: "Checking", tone: "idle" };
    case "unavailable":
      return { label: "Desktop app only", tone: "idle" };
    case "error":
      return { label: "Not connected", tone: "fault" };
  }
}
