import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  MODEL_SPECS,
  defaultUserDataDir,
  kokoroConfig,
  kokoroDir,
  lockedFiles,
  modelsInstalled,
  modelsRoot,
  parakeetConfig,
  parakeetDir,
  resolveUrl,
  sha256File,
  treeUrl,
  verifyFile,
  type VoiceModelsLock,
} from "./models";

const tmp = mkdtempSync(path.join(tmpdir(), "voice-models-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("defaultUserDataDir (matches Electron's app.getPath('userData') for 'Playful AI')", () => {
  test("macOS", () => {
    expect(defaultUserDataDir("darwin", {}, "/Users/me")).toBe("/Users/me/Library/Application Support/Playful AI");
  });
  test("Windows uses %APPDATA% and backslashes", () => {
    expect(defaultUserDataDir("win32", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" }, "C:\\Users\\me")).toBe(
      "C:\\Users\\me\\AppData\\Roaming\\Playful AI",
    );
  });
  test("Linux prefers $XDG_CONFIG_HOME, else ~/.config", () => {
    expect(defaultUserDataDir("linux", { XDG_CONFIG_HOME: "/x/cfg" }, "/home/me")).toBe("/x/cfg/Playful AI");
    expect(defaultUserDataDir("linux", {}, "/home/me")).toBe("/home/me/.config/Playful AI");
  });
});

describe("model paths and sherpa-onnx configs", () => {
  const root = modelsRoot("/data");
  test("models live under <userData>/models, one pinned dir per model", () => {
    expect(root).toBe(path.join("/data", "models"));
    expect(parakeetDir(root)).toBe(path.join(root, "parakeet-tdt-0.6b-v2-int8@84b478d"));
    expect(kokoroDir(root)).toBe(path.join(root, "kokoro-multi-lang-v1_0@f7b96bb"));
    for (const spec of Object.values(MODEL_SPECS)) expect(spec.dir.endsWith(`@${spec.revision.slice(0, 7)}`)).toBe(true);
  });
  test("parakeet is a 16 kHz / 80-dim NeMo transducer", () => {
    const cfg = parakeetConfig(root);
    expect(cfg.featConfig).toEqual({ sampleRate: 16000, featureDim: 80 });
    expect(cfg.modelConfig.modelType).toBe("nemo_transducer");
    expect(cfg.modelConfig.transducer.encoder).toBe(path.join(parakeetDir(root), "encoder.int8.onnx"));
    expect(cfg.modelConfig.tokens).toBe(path.join(parakeetDir(root), "tokens.txt"));
  });
  test("kokoro uses the US English lexicon", () => {
    const k = kokoroConfig(root).model.kokoro;
    expect(k.model).toBe(path.join(kokoroDir(root), "model.onnx"));
    expect(k.lexicon).toBe(path.join(kokoroDir(root), "lexicon-us-en.txt"));
  });
  // Kokoro is the slow half (about real time on 2 threads); this Mac class has 4 performance cores.
  test("kokoro synthesizes on 4 threads, parakeet stays on 2", () => {
    expect(kokoroConfig(root).model.numThreads).toBe(4);
    expect(parakeetConfig(root).modelConfig.numThreads).toBe(2);
  });
  test("every path a config references is a file the spec downloads", () => {
    const p = parakeetConfig(root).modelConfig;
    const k = kokoroConfig(root).model.kokoro;
    const parakeetFiles: readonly string[] = MODEL_SPECS.parakeet.files;
    const kokoroFiles: readonly string[] = MODEL_SPECS.kokoro.files;
    for (const f of [p.transducer.encoder, p.transducer.decoder, p.transducer.joiner, p.tokens]) {
      expect(parakeetFiles).toContain(path.relative(parakeetDir(root), f));
    }
    for (const f of [k.model, k.voices, k.tokens, k.lexicon]) expect(kokoroFiles).toContain(path.relative(kokoroDir(root), f));
  });
});

describe("modelsInstalled", () => {
  test("true only when every required file of that model exists", () => {
    const root = "/r";
    const present = new Set(MODEL_SPECS.kokoro.files.map((f) => path.join(kokoroDir(root), f)));
    expect(modelsInstalled(root, (p) => present.has(p))).toEqual({ parakeet: false, kokoro: true });
    present.delete(path.join(kokoroDir(root), "voices.bin"));
    expect(modelsInstalled(root, (p) => present.has(p))).toEqual({ parakeet: false, kokoro: false });
  });
});

describe("download helpers", () => {
  test("URLs always use the pinned revision", () => {
    const { repo, revision } = MODEL_SPECS.parakeet;
    expect(resolveUrl(repo, revision, "tokens.txt")).toBe(`https://huggingface.co/${repo}/resolve/${revision}/tokens.txt`);
    expect(treeUrl(repo, revision)).toBe(`https://huggingface.co/api/models/${repo}/tree/${revision}?recursive=true`);
  });

  test("sha256File hashes the file contents", async () => {
    const f = path.join(tmp, "abc.txt");
    writeFileSync(f, "abc");
    expect(await sha256File(f)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  test("verifyFile checks existence, size and SHA-256", async () => {
    const f = path.join(tmp, "v.txt");
    writeFileSync(f, "abc");
    const good = { path: "v.txt", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };
    expect(await verifyFile(f, good)).toBe(true);
    expect(await verifyFile(f, { ...good, size: 4 })).toBe(false);
    expect(await verifyFile(f, { ...good, sha256: "0".repeat(64) })).toBe(false);
    expect(await verifyFile(path.join(tmp, "missing"), good)).toBe(false);
  });

  test("lockedFiles returns a model's entries and rejects a stale or partial lock", () => {
    const entries = (id: "parakeet" | "kokoro") => MODEL_SPECS[id].files.map((p) => ({ path: p, size: 1, sha256: "x" }));
    const { repo, revision, licence } = MODEL_SPECS.parakeet;
    const lock: VoiceModelsLock = {
      schema: 1,
      models: {
        parakeet: { repo, revision, licence, files: entries("parakeet") },
        kokoro: { ...MODEL_SPECS.kokoro, files: entries("kokoro") },
      },
    };
    expect(lockedFiles(lock, "parakeet")).toEqual(entries("parakeet"));
    lock.models.kokoro.files.pop();
    expect(() => lockedFiles(lock, "kokoro")).toThrow(/missing/);
    lock.models.parakeet.revision = "main";
    expect(() => lockedFiles(lock, "parakeet")).toThrow(/revision/);
  });
});
