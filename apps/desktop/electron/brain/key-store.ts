import { BRAIN_MODEL, BrainKeySchema, type BrainStatus } from "@desktop-agent/shared";

/**
 * Where the Groq key lives: one file, encrypted with the OS keychain (Electron safeStorage), never written as plain
 * text; without OS encryption a key is refused. In development, GROQ_API_KEY (from .env.local) is used when nothing
 * is saved. No `electron` import, so this is unit-tested; main.ts wires it.
 */
export type KeyStoreDeps = {
  file: string;
  /** Key files of providers that were removed (the GLM backup, 2026-12-06): deleted at start. */
  retired?: string[];
  env: Record<string, string | undefined>;
  /** False in a packaged app: the environment key is a development convenience only. */
  allowEnv: boolean;
  crypto: { available(): boolean; encrypt(text: string): Uint8Array; decrypt(bytes: Uint8Array): string };
  fs: { read(path: string): Uint8Array | null; write(path: string, bytes: Uint8Array): void; remove(path: string): void };
};

const valid = (value: string): string | null => {
  const key = BrainKeySchema.safeParse(value);
  return key.success ? key.data : null;
};

export function createKeyStore(deps: KeyStoreDeps) {
  for (const file of deps.retired ?? []) {
    try {
      deps.fs.remove(file);
    } catch {
      // not there: nothing to delete
    }
  }
  const saved = (): string | null => {
    const bytes = deps.fs.read(deps.file);
    if (!bytes) return null;
    try {
      return valid(deps.crypto.decrypt(bytes));
    } catch {
      return null; // unreadable (say, another machine's keychain): treat as no key
    }
  };
  const fromEnv = (): string | null => (deps.allowEnv ? valid(deps.env.GROQ_API_KEY ?? "") : null);

  const status = (): BrainStatus => {
    const source = saved() ? "keychain" : fromEnv() ? "env" : "none";
    return { configured: source !== "none", source, model: BRAIN_MODEL };
  };

  return {
    /** The Groq key: a saved one wins over the development variable. Never send it to the renderer. */
    key: (): string | null => saved() ?? fromEnv(),
    status,
    /** `key` must already have passed BrainKeySchema (IPC does that). */
    save(key: string): BrainStatus {
      if (!deps.crypto.available()) throw new Error("This computer can’t store the key safely, so it was not saved.");
      deps.fs.write(deps.file, deps.crypto.encrypt(key));
      return status();
    },
    /** Removes the key saved in the panel. */
    clear(): BrainStatus {
      deps.fs.remove(deps.file);
      return status();
    },
  };
}
