// Speech engine: runs in an Electron utilityProcess (see engine-client.ts). Built to
// dist-electron/engine.cjs. Parakeet does speech-to-text, Kokoro does text-to-speech, all local.
// @ts-expect-error -- sherpa-onnx-node ships no type declarations; narrowed to `Sherpa` below.
import sherpaUntyped from "sherpa-onnx-node";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AF_HEART_SID,
  NOTHING_SPEAKABLE,
  ASR_SAMPLE_RATE,
  SPEAK_SPEED,
  errorMessage,
  modelsRootFromArgv,
  type EngineReply,
} from "./engine-protocol";
import { kokoroConfig, modelsInstalled, parakeetConfig, type ModelId } from "./models";
import { fillOutOfVocabulary, toSpeech } from "./speakable";

type Audio = { samples: Float32Array; sampleRate: number };
interface OfflineStream {
  acceptWaveform(audio: Audio): void;
}
interface OfflineRecognizer {
  createStream(): OfflineStream;
  decode(stream: OfflineStream): void;
  getResult(stream: OfflineStream): { text: string };
}
interface OfflineTts {
  generate(request: { text: string; sid: number; speed: number; enableExternalBuffer: boolean }): Audio;
}
/** The parts of sherpa-onnx-node this app uses. */
export interface Sherpa {
  OfflineRecognizer: new (config: object) => OfflineRecognizer;
  OfflineTts: new (config: object) => OfflineTts;
  readWave(file: string): Audio;
  LinearResampler: new (inputRate: number, outputRate: number) => { flush(samples: Float32Array): Float32Array };
}
export const sherpa = sherpaUntyped as Sherpa;

/** The words Kokoro's lexicon knows: the first column of each line, lowercased. */
export function loadLexicon(file: string): Set<string> {
  const words = new Set<string>();
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const word = line.slice(0, line.indexOf(" ")).toLowerCase();
    if (word) words.add(word);
  }
  return words;
}

// Kokoro's lexicon has "'s" (an s sound) but no bare z sound, which most plurals end in ("degree-'z").
// "reze" is the assistant's name, said "REH-zeh" (like "rez" plus "eh"); Kokoro's dictionary lacks it.
const EXTRA_LEXICON = "'z z\nreze ɹ ˈ ɛ z ɛ\n";
const EXTRA_WORDS = ["'z", "reze"];

/** Loads each model on first use and keeps it. A failed load is retried on the next request. */
export function createEngine(root: string | undefined, sh: Sherpa = sherpa) {
  let recognizer: OfflineRecognizer | undefined;
  let tts: OfflineTts | undefined;
  let lexicon: Set<string> | undefined;

  // Checked first so a missing file is a clear error, not a native abort.
  const requireModel = (id: ModelId) => {
    if (!root) throw new Error("Speech engine started without a models root");
    if (!modelsInstalled(root)[id]) throw new Error(`Speech model "${id}" is not installed`);
    return root;
  };

  function warm(): OfflineRecognizer {
    if (!recognizer) {
      const config = parakeetConfig(requireModel("parakeet")); // before touching sherpa
      recognizer = new sh.OfflineRecognizer(config);
    }
    return recognizer;
  }

  function transcribe(samples: Float32Array): string {
    const recognizer = warm();
    const stream = recognizer.createStream();
    stream.acceptWaveform({ sampleRate: ASR_SAMPLE_RATE, samples });
    recognizer.decode(stream);
    return recognizer.getResult(stream).text.trim();
  }

  function speak(original: string): Audio {
    const config = kokoroConfig(requireModel("kokoro"));
    if (!lexicon) {
      lexicon = loadLexicon(config.model.kokoro.lexicon);
      for (const word of EXTRA_WORDS) lexicon.add(word);
    }
    const known = lexicon;
    const text = fillOutOfVocabulary(toSpeech(original), (w) => known.has(w));
    // Kokoro SIGSEGVs (killing this process) on text with no word it knows, e.g. "123" or "😀".
    // Split on hyphens like Kokoro does: "question-'z" is two known words.
    const words = text.toLowerCase().split(/[^\p{L}\p{M}']+/u).map((w) => w.replace(/^'+|'+$/g, ""));
    if (!words.some((w) => known.has(w))) throw new Error(NOTHING_SPEAKABLE);
    if (!tts) {
      const extra = path.join(mkdtempSync(path.join(os.tmpdir(), "playful-ai-")), "extra-lexicon.txt"); // a fresh private folder, never a guessable path
      writeFileSync(extra, EXTRA_LEXICON);
      config.model.kokoro.lexicon += `,${extra}`; // sherpa-onnx reads a comma-separated lexicon list
      tts = new sh.OfflineTts(config);
    }
    // Electron's V8 sandbox rejects external buffers ("External buffers are not allowed").
    const { samples, sampleRate } = tts.generate({ text, sid: AF_HEART_SID, speed: SPEAK_SPEED, enableExternalBuffer: false });
    return { samples, sampleRate };
  }

  /** Never throws: anything wrong, including a malformed request, becomes an error reply. */
  function handle(request: unknown): EngineReply {
    const r = (request ?? {}) as { id?: unknown; type?: unknown; samples?: unknown; text?: unknown };
    const id = typeof r.id === "number" ? r.id : -1;
    try {
      if (r.type === "transcribe" && r.samples instanceof Float32Array) {
        return { id, ok: true, text: transcribe(r.samples) };
      }
      if (r.type === "warm") {
        warm();
        return { id, ok: true };
      }
      if (r.type === "speak" && typeof r.text === "string" && r.text.trim()) {
        return { id, ok: true, ...speak(r.text) };
      }
      throw new Error(`Invalid speech engine request: ${String(r.type)}`);
    } catch (error) {
      return { id, ok: false, error: errorMessage(error) };
    }
  }

  return { handle };
}

interface ParentPort {
  on(event: "message", listener: (event: { data: unknown }) => void): void;
  postMessage(message: EngineReply): void;
}
const parentPort = (process as { parentPort?: ParentPort }).parentPort;

// Only inside a utilityProcess; importing this file elsewhere (tests) just gets createEngine.
if (parentPort) {
  const engine = createEngine(modelsRootFromArgv(process.argv));
  parentPort.on("message", ({ data }) => parentPort.postMessage(engine.handle(data)));
}
