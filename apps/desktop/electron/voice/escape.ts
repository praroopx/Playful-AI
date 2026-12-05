/**
 * Escape interrupts voice (recording, thinking or speaking). It is claimed as a global shortcut only while
 * voice is busy and given back as soon as it is idle, so Escape keeps working in other apps the rest of the
 * time. No `electron` import: main.ts passes globalShortcut in.
 */
export function createEscapeKey(deps: {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  onEscape(): void;
}) {
  let held = false;
  const release = () => {
    if (held) deps.unregister("Escape");
    held = false;
  };
  return {
    setBusy(busy: boolean): void {
      if (busy && !held) held = deps.register("Escape", deps.onEscape);
      else if (!busy) release();
    },
    dispose: release,
  };
}
