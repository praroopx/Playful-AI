import type { DesktopApi } from "@desktop-agent/shared";

declare global {
  interface Window {
    /** Set by electron/preload.ts. Absent in a plain browser, so always optional. */
    api?: DesktopApi;
  }
}
