import { BRAIN_MODEL, BrainKeySchema, FALLBACK_MODEL, keyProvider, type BrainProvider, type BrainStatus } from "@desktop-agent/shared";

/**
 * Where the brains' keys live: Groq (primary) and Zhipu GLM (backup), one file each. Saved keys are encrypted
 * with the OS keychain (Electron safeStorage) and never written as plain text; without OS encryption a key is
 * refused. In development, GROQ_API_KEY and ZHIPU_API_KEY (from .env.local) are used when nothing is saved.
 * No `electron` import, so this is unit-tested; main.ts wires it.
 */
export type KeyStoreDeps = {
  files: Record<BrainProvider, string>;
  env: Record<string, string | undefined>;
  /** False in a packaged app: the environment keys are a development convenience only. */
  allowEnv: boolean;
  crypto: { available(): boolean; encrypt(text: string): Uint8Array; decrypt(bytes: Uint8Array): string };
  fs: { read(path: string): Uint8Array | null; write(path: string, bytes: Uint8Array): void; remove(path: string): void };
};

const ENV_NAMES: Record<BrainProvider, string> = { groq: "GROQ_API_KEY", zhipu: "ZHIPU_API_KEY" };

/** A valid key that belongs to `provider`, or null. */
const ownKey = (value: string, provider: BrainProvider): string | null => {
  const key = BrainKeySchema.safeParse(value);
  return key.success && keyProvider(key.data) === provider ? key.data : null;
};

export function createKeyStore(deps: KeyStoreDeps) {
  const saved = (provider: BrainProvider): string | null => {
    const bytes = deps.fs.read(deps.files[provider]);
    if (!bytes) return null;
    try {
      return ownKey(deps.crypto.decrypt(bytes), provider);
    } catch {
      return null; // unreadable (say, another machine's keychain): treat as no key
    }
  };
  const fromEnv = (provider: BrainProvider): string | null => (deps.allowEnv ? ownKey(deps.env[ENV_NAMES[provider]] ?? "", provider) : null);
  const source = (provider: BrainProvider) => (saved(provider) ? "keychain" : fromEnv(provider) ? "env" : "none");

  const status = (): BrainStatus => {
    const groq = source("groq");
    const zhipu = source("zhipu");
    return {
      configured: groq !== "none",
      source: groq,
      model: BRAIN_MODEL,
      fallback: { configured: zhipu !== "none", source: zhipu, model: FALLBACK_MODEL },
    };
  };

  return {
    /** The key for `provider`: a saved one wins over the development variable. Never send it to the renderer. */
    key: (provider: BrainProvider): string | null => saved(provider) ?? fromEnv(provider),
    status,
    /** `key` must already have passed BrainKeySchema (IPC does that); it is filed by its shape. */
    save(key: string): BrainStatus {
      if (!deps.crypto.available()) throw new Error("This computer can’t store the key safely, so it was not saved.");
      deps.fs.write(deps.files[keyProvider(key)], deps.crypto.encrypt(key));
      return status();
    },
    /** Removes every key saved in the panel. */
    clear(): BrainStatus {
      for (const file of Object.values(deps.files)) deps.fs.remove(file);
      return status();
    },
  };
}
