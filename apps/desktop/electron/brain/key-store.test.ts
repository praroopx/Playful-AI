import { describe, expect, test } from "bun:test";
import { BRAIN_MODEL } from "@desktop-agent/shared";
import { createKeyStore, type KeyStoreDeps } from "./key-store";

const KEY = `gsk_${"a1B2".repeat(13)}`;
const ENV_KEY = `gsk_${"z9Y8".repeat(13)}`;

function fakes(options: { encryption?: boolean; env?: string; allowEnv?: boolean } = {}) {
  const disk = new Map<string, Uint8Array>();
  const deps: KeyStoreDeps = {
    file: "/data/brain-key.bin",
    retired: ["/data/brain-key-zhipu.bin"],
    env: { GROQ_API_KEY: options.env },
    allowEnv: options.allowEnv ?? true,
    crypto: {
      available: () => options.encryption ?? true,
      // A reversible stand-in for the OS keychain cipher: the stored bytes must never equal the key.
      encrypt: (text) => new TextEncoder().encode(`enc:${[...text].reverse().join("")}`),
      decrypt: (bytes) => [...new TextDecoder().decode(bytes).slice(4)].reverse().join(""),
    },
    fs: {
      read: (path) => disk.get(path) ?? null,
      write: (path, bytes) => void disk.set(path, bytes),
      remove: (path) => void disk.delete(path),
    },
  };
  return { deps, disk };
}

describe("key store", () => {
  test("nothing configured: no key, status none", () => {
    const store = createKeyStore(fakes().deps);
    expect(store.key()).toBeNull();
    expect(store.status()).toEqual({ configured: false, source: "none", model: BRAIN_MODEL });
  });

  test("a saved key is encrypted on disk, never written as plain text, and read back", () => {
    const { deps, disk } = fakes();
    const store = createKeyStore(deps);
    expect(store.save(KEY)).toEqual({ configured: true, source: "keychain", model: BRAIN_MODEL });
    const stored = new TextDecoder().decode(disk.get(deps.file));
    expect(stored).not.toContain(KEY);
    expect(store.key()).toBe(KEY);
    expect(createKeyStore(deps).key()).toBe(KEY); // survives a restart
  });

  test("without OS encryption the key is refused, never stored in plain text", () => {
    const { deps, disk } = fakes({ encryption: false });
    expect(() => createKeyStore(deps).save(KEY)).toThrow(/safely/);
    expect(disk.size).toBe(0);
  });

  test("clear deletes the file", () => {
    const { deps, disk } = fakes();
    const store = createKeyStore(deps);
    store.save(KEY);
    expect(store.clear().configured).toBe(false);
    expect(disk.size).toBe(0);
    expect(store.key()).toBeNull();
  });

  test("development: GROQ_API_KEY is used when nothing is saved; a saved key wins", () => {
    const { deps } = fakes({ env: ENV_KEY });
    const store = createKeyStore(deps);
    expect(store.status().source).toBe("env");
    expect(store.key()).toBe(ENV_KEY);
    store.save(KEY);
    expect(store.key()).toBe(KEY);
    expect(store.status().source).toBe("keychain");
  });

  test("a packaged app ignores GROQ_API_KEY", () => {
    expect(createKeyStore(fakes({ env: ENV_KEY, allowEnv: false }).deps).status().source).toBe("none");
  });

  test("an environment value that is not a Groq key is ignored", () => {
    expect(createKeyStore(fakes({ env: "hello" }).deps).status().source).toBe("none");
  });

  test("a stored file that cannot be decrypted counts as no key (and is not thrown at the caller)", () => {
    const { deps, disk } = fakes();
    disk.set(deps.file, new TextEncoder().encode("garbage"));
    expect(createKeyStore(deps).key()).toBeNull();
  });

  // The GLM backup was removed (user, 2026-12-06): its encrypted key file is deleted, not left behind.
  test("a key file of a removed provider is deleted at start", () => {
    const { deps, disk } = fakes();
    disk.set("/data/brain-key-zhipu.bin", new TextEncoder().encode("enc:old"));
    createKeyStore(deps);
    expect(disk.has("/data/brain-key-zhipu.bin")).toBe(false);
  });
});
