/**
 * Local voice models: where they live, which pinned files they need, and the sherpa-onnx configs
 * that load them. Pure Node (no electron import) so the main process, the download script
 * (scripts/voice-models.ts) and unit tests all share it.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";

const PRODUCT_NAME = "Playful AI";

// Pinned to immutable Hugging Face commits. sherpa-onnx >= 2.0 ignores Kokoro's dataDir/lang
// (espeak-ng is gone; the lexicon decides the language), so espeak-ng-data is not downloaded.
export const MODEL_SPECS = {
  parakeet: {
    repo: "csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
    revision: "84b478d541cdbf0c296a7ab5f1e20a6f8f998114",
    dir: "parakeet-tdt-0.6b-v2-int8@84b478d",
    licence: "CC-BY-4.0",
    files: ["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt", "README.md"],
  },
  kokoro: {
    // Full precision on purpose: the int8 build sounded rough and ran slower on Apple Silicon
    // (4.5 s vs 2.7 s for a 6 s sentence on an M2). User decision, 2026-12-05.
    repo: "csukuangfj/kokoro-multi-lang-v1_0",
    revision: "f7b96bb6bef5c5da4d3aa4f4e0498fbbf62dc78b",
    dir: "kokoro-multi-lang-v1_0@f7b96bb",
    licence: "Apache-2.0",
    files: ["model.onnx", "voices.bin", "tokens.txt", "lexicon-us-en.txt", "LICENSE", "README.md"],
  },
} as const;

export type ModelId = keyof typeof MODEL_SPECS;
export type LockedFile = { path: string; size: number; sha256: string };
export type VoiceModelsLock = {
  schema: 1;
  models: Record<ModelId, { repo: string; revision: string; licence: string; files: LockedFile[] }>;
};

/** Electron's app.getPath("userData") for this app, computed without Electron. */
export function defaultUserDataDir(platform: NodeJS.Platform, env: Record<string, string | undefined>, home: string): string {
  if (platform === "win32") return path.win32.join(env.APPDATA ?? path.win32.join(home, "AppData", "Roaming"), PRODUCT_NAME);
  if (platform === "darwin") return path.posix.join(home, "Library", "Application Support", PRODUCT_NAME);
  return path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(home, ".config"), PRODUCT_NAME);
}

export const modelsRoot = (userDataDir: string) => path.join(userDataDir, "models");
export const modelDir = (root: string, id: ModelId) => path.join(root, MODEL_SPECS[id].dir);
export const parakeetDir = (root: string) => modelDir(root, "parakeet");
export const kokoroDir = (root: string) => modelDir(root, "kokoro");

/** sherpa-onnx-node OfflineRecognizer config (nodejs-addon-examples/test_asr_non_streaming_nemo_parakeet_tdt_v2.js). */
export function parakeetConfig(root: string) {
  const f = (name: string) => path.join(parakeetDir(root), name);
  return {
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: f("encoder.int8.onnx"), decoder: f("decoder.int8.onnx"), joiner: f("joiner.int8.onnx") },
      tokens: f("tokens.txt"),
      numThreads: 2,
      provider: "cpu",
      debug: 0,
      modelType: "nemo_transducer",
    },
  };
}

/** sherpa-onnx-node OfflineTts config for Kokoro v1.0, English only (US lexicon). */
export function kokoroConfig(root: string) {
  const f = (name: string) => path.join(kokoroDir(root), name);
  return {
    model: {
      kokoro: { model: f("model.onnx"), voices: f("voices.bin"), tokens: f("tokens.txt"), lexicon: f("lexicon-us-en.txt") },
      numThreads: 4,
      provider: "cpu",
      debug: false,
    },
    maxNumSentences: 1,
  };
}

/** Cheap presence check; the download script does the full size + SHA-256 check. */
export function modelsInstalled(root: string, exists: (p: string) => boolean = existsSync): Record<ModelId, boolean> {
  const has = (id: ModelId) => MODEL_SPECS[id].files.every((f) => exists(path.join(modelDir(root, id), f)));
  return { parakeet: has("parakeet"), kokoro: has("kokoro") };
}

export const treeUrl = (repo: string, revision: string) => `https://huggingface.co/api/models/${repo}/tree/${revision}?recursive=true`;
export const resolveUrl = (repo: string, revision: string, file: string) => `https://huggingface.co/${repo}/resolve/${revision}/${file}`;

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve(hash.digest("hex")))
      .on("error", reject);
  });
}

export async function verifyFile(file: string, want: LockedFile): Promise<boolean> {
  const size = statSync(file, { throwIfNoEntry: false })?.size;
  return size === want.size && (await sha256File(file)) === want.sha256;
}

/** The lock's entries for a model, refusing a lock that does not match the pinned spec. */
export function lockedFiles(lock: VoiceModelsLock, id: ModelId): LockedFile[] {
  const spec = MODEL_SPECS[id];
  const entry = lock.models[id];
  if (entry?.repo !== spec.repo || entry.revision !== spec.revision) {
    throw new Error(`voice-models.lock.json: ${id} is not locked to ${spec.repo}@${spec.revision} (wrong repo or revision)`);
  }
  const missing = spec.files.filter((f) => !entry.files.some((e) => e.path === f));
  if (missing.length) throw new Error(`voice-models.lock.json: ${id} is missing ${missing.join(", ")}`);
  return entry.files;
}
