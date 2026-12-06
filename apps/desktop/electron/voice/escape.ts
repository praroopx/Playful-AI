/**
 * Escape interrupts voice (recording, thinking or speaking) and cancels a resumed automation run (Cooperative
 * Control). It is claimed as a global shortcut only while some owner needs it and given back as soon as none does,
 * so Escape keeps working in other apps the rest of the time. Every current owner hears the press.
 * No `electron` import: main.ts passes globalShortcut in.
 */
export function createEscapeKey(deps: {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  /** The voice owner's handler (setBusy). */
  onEscape(): void;
}) {
  const owners = new Map<string, () => void>();
  let held = false;
  const press = () => {
    for (const handler of [...owners.values()]) handler();
  };
  const sync = () => {
    if (owners.size && !held) held = deps.register("Escape", press);
    else if (!owners.size && held) {
      deps.unregister("Escape");
      held = false;
    }
  };
  return {
    /** Voice: claimed while busy. */
    setBusy(busy: boolean): void {
      if (busy) owners.set("voice", deps.onEscape);
      else owners.delete("voice");
      sync();
    },
    /** Another owner (a resumed automation run). Returns the release; a stale release never drops a newer claim. */
    claim(owner: string, onEscape: () => void): () => void {
      owners.set(owner, onEscape);
      sync();
      return () => {
        if (owners.get(owner) === onEscape) owners.delete(owner);
        sync();
      };
    },
    dispose(): void {
      owners.clear();
      sync();
    },
  };
}
