import type { DesktopApi } from "@desktop-agent/shared";

/**
 * The one place the renderer reaches for the preload bridge. Returns null when there
 * is no bridge: during static prerender (no window) or in a plain browser tab.
 */
export function getDesktopApi(
  scope: { api?: DesktopApi } | undefined = typeof window === "undefined" ? undefined : window,
): DesktopApi | null {
  return scope?.api ?? null;
}
