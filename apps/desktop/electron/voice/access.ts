/** Voice permissions: no `electron` import, so this is unit-tested; main.ts does the Electron calls. */

/** Where "Open microphone settings" goes. Fixed here: the page only names the action, never a URL. */
export const MICROPHONE_SETTINGS_URL: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  win32: "ms-settings:privacy-microphone",
};

type Timers = {
  setInterval(run: () => void, everyMs: number): unknown;
  clearInterval(id: unknown): void;
};

/**
 * Runs `check` every `everyMs` until it returns true or `forMs` has passed. Used after the
 * Accessibility prompt: macOS gives no event when the user ticks the box.
 */
export function watchUntil(
  check: () => boolean,
  { everyMs, forMs, setInterval = globalThis.setInterval, clearInterval = globalThis.clearInterval }: { everyMs: number; forMs: number } & Partial<Timers>,
): { cancel(): void } {
  let left = Math.floor(forMs / everyMs);
  const id = setInterval(() => {
    if (check() || --left <= 0) clearInterval(id as never);
  }, everyMs);
  return { cancel: () => clearInterval(id as never) };
}
