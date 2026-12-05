// Messages between the main process (engine-client.ts) and the speech utility process (engine.ts).

export type EngineRequest =
  | { id: number; type: "transcribe"; samples: Float32Array }
  | { id: number; type: "speak"; text: string }
  /** Loads Parakeet now so the next transcribe skips the load. */
  | { id: number; type: "warm" };

export type EngineReply =
  | { id: number; ok: true }
  | { id: number; ok: true; text: string }
  | { id: number; ok: true; samples: Float32Array; sampleRate: number }
  | { id: number; ok: false; error: string };

/** Parakeet expects 16 kHz mono. */
export const ASR_SAMPLE_RATE = 16000;

/** Kokoro multi-lang v1.0 speaker id for af_heart (k2-fsa.github.io/sherpa/onnx/tts/all/Chinese-English/kokoro-multi-lang-v1_0.html). */
export const AF_HEART_SID = 3;
export const SPEAK_SPEED = 1.0;

export const REQUEST_TIMEOUT_MS = 30_000;

/** The utility process gets its models root as a `--models-root=<dir>` argument. */
const MODELS_ROOT_FLAG = "--models-root=";

export function modelsRootArg(root: string): string {
  return MODELS_ROOT_FLAG + root;
}

export function modelsRootFromArgv(argv: readonly string[]): string | undefined {
  return argv.find((a) => a.startsWith(MODELS_ROOT_FLAG))?.slice(MODELS_ROOT_FLAG.length);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** `speak` error when the text has no word Kokoro knows (Kokoro would SIGSEGV on it). Show the caption, play no audio. */
export const NOTHING_SPEAKABLE = "nothing speakable";

/** Requests reject with this while the engine sits out a crash loop. */
export const ENGINE_PAUSED = "Speech engine paused after repeated crashes";
