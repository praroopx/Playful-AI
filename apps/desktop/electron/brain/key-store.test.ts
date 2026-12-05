import { describe, expect, test } from "bun:test";
import { BRAIN_MODEL, FALLBACK_MODEL } from "@desktop-agent/shared";
import { createKeyStore, type KeyStoreDeps } from "./key-store";

const KEY = `gsk_${"a1B2".repeat(13)}`;
const ENV_KEY = `gsk_${"z9Y8".repeat(13)}`;
const GLM_KEY = `${"a1b2c3d4".repeat(4)}.${"XyZ9".repeat(4)}`;
const NO_FALLBACK = { configured: false, source: "none" as const, model: FALLBACK_MODEL };

function fakes(options: { encryption?: boolean; env?: string; glmEnv?: string; allowEnv?: boolean } = {}) {
  const disk = new Map<string, Uint8Array>();
  const deps: KeyStoreDeps = {
    files: { groq: "/data/brain-key.bin", zhipu: "/data/brain-key-zhipu.bin" },
    env: { GROQ_API_KEY: options.env, ZHIPU_API_KEY: options.glmEnv },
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
    expect(store.key("groq")).toBeNull();
    expect(store.status()).toEqual({ configured: false, source: "none", model: BRAIN_MODEL, fallback: NO_FALLBACK });
  });

  test("a saved key is encrypted on disk, never written as plain text, and read back", () => {
    const { deps, disk } = fakes();
    const store = createKeyStore(deps);
    expect(store.save(KEY)).toEqual({ configured: true, source: "keychain", model: BRAIN_MODEL, fallback: NO_FALLBACK });
    const stored = new TextDecoder().decode(disk.get(deps.files.groq));
    expect(stored).not.toContain(KEY);
    expect(store.key("groq")).toBe(KEY);
    expect(createKeyStore(deps).key("groq")).toBe(KEY); // survives a restart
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
    expect(store.key("groq")).toBeNull();
  });

  test("development: GROQ_API_KEY is used when nothing is saved; a saved key wins", () => {
    const { deps } = fakes({ env: ENV_KEY });
    const store = createKeyStore(deps);
    expect(store.status().source).toBe("env");
    expect(store.key("groq")).toBe(ENV_KEY);
    store.save(KEY);
    expect(store.key("groq")).toBe(KEY);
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
    disk.set(deps.files.groq, new TextEncoder().encode("garbage"));
    expect(createKeyStore(deps).key("groq")).toBeNull();
  });

  test("a GLM key is the backup brain's: its own encrypted file, reported as the fallback, Groq untouched", () => {
    const { deps, disk } = fakes();
    const store = createKeyStore(deps);
    const status = store.save(GLM_KEY);
    expect(status.configured).toBe(false); // no Groq key yet
    expect(status.fallback).toEqual({ configured: true, source: "keychain", model: FALLBACK_MODEL });
    expect(new TextDecoder().decode(disk.get(deps.files.zhipu))).not.toContain(GLM_KEY);
    expect(store.key("zhipu")).toBe(GLM_KEY);
    expect(store.key("groq")).toBeNull();
  });

  test("clear removes every saved key", () => {
    const { deps, disk } = fakes();
    const store = createKeyStore(deps);
    store.save(KEY);
    store.save(GLM_KEY);
    store.clear();
    expect(disk.size).toBe(0);
  });

  test("development: ZHIPU_API_KEY is the backup; a Groq key in it is ignored", () => {
    expect(createKeyStore(fakes({ glmEnv: GLM_KEY }).deps).status().fallback.source).toBe("env");
    expect(createKeyStore(fakes({ glmEnv: KEY }).deps).status().fallback.source).toBe("none");
  });
});
