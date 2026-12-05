import { MAX_UTTERANCE_SAMPLES, NOT_YET_REPLY, VOICE_SAMPLE_RATE, type VoiceEvent } from "@desktop-agent/shared";

/** Less than a quarter second of audio holds no words; skip the model. */
export const MIN_SPEECH_SAMPLES = VOICE_SAMPLE_RATE / 4;

export type VoiceSessionDeps = {
  send(event: VoiceEvent): void;
  modelsReady(): boolean;
  /** Asks the OS for the microphone (macOS prompts once); false when the user said no. */
  microphoneAllowed(): Promise<boolean>;
  transcribe(samples: Float32Array): Promise<string>;
  speak(text: string): Promise<{ samples: Float32Array; sampleRate: number }>;
};

/**
 * One hold-to-talk turn at a time, in the main process. Pure orchestration (no `electron` import):
 * push-to-talk calls start/stop/cancel, IPC calls addAudio/end, and every step is told to the
 * renderer as a VoiceEvent. Audio is only accepted while a turn is open and is capped at 30 s.
 */
export class VoiceSession {
  private phase: "idle" | "listening" | "stopped" = "idle";
  private chunks: Float32Array[] = [];
  private total = 0;
  /** Bumped by every new turn, so a slow result from an older turn is dropped. */
  private turn = 0;
  /** True while start() waits on the OS microphone prompt. */
  private starting = false;
  /** The reply never changes yet, so Kokoro (about 2.6 s per reply on an M2) runs once and the audio is reused. */
  private reply: Promise<{ samples: Float32Array; sampleRate: number }> | null = null;

  constructor(private readonly deps: VoiceSessionDeps) {}

  async start(): Promise<void> {
    const turn = ++this.turn;
    this.reset();
    if (!this.deps.modelsReady()) return this.deps.send({ type: "unavailable", reason: "models-missing" });
    this.starting = true;
    const allowed = await this.deps.microphoneAllowed().finally(() => (this.starting = false));
    if (!allowed) return this.deps.send({ type: "unavailable", reason: "microphone-denied" });
    if (turn !== this.turn) return; // released while the OS prompt was up
    this.phase = "listening";
    this.deps.send({ type: "listening" });
  }

  stop(): void {
    if (this.phase !== "listening") {
      if (this.starting) this.turn++; // released during the mic prompt: the pending start() must not listen
      return;
    }
    this.phase = "stopped";
    this.deps.send({ type: "stopped" });
  }

  cancel(): void {
    const wasListening = this.phase === "listening";
    this.turn++;
    this.reset();
    if (wasListening) this.deps.send({ type: "cancelled" });
  }

  /** A chunk already validated by IPC. Chunks still in flight after `stopped` are kept. */
  addAudio(chunk: Float32Array): void {
    if (this.phase === "idle") return;
    const room = MAX_UTTERANCE_SAMPLES - this.total;
    if (room <= 0) return;
    const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
    this.chunks.push(kept);
    this.total += kept.length;
    if (this.total >= MAX_UTTERANCE_SAMPLES && this.phase === "listening") this.stop();
  }

  /** The renderer flushed its last chunk: transcribe, caption, then speak the reply. */
  async end(): Promise<void> {
    if (this.phase !== "stopped") return;
    const turn = this.turn;
    const samples = concat(this.chunks, this.total);
    this.reset();
    if (samples.length < MIN_SPEECH_SAMPLES) return this.deps.send({ type: "nothing-heard" });
    this.deps.send({ type: "transcribing" });
    try {
      const text = (await this.deps.transcribe(samples)).trim();
      if (turn !== this.turn) return;
      if (!text) return this.deps.send({ type: "nothing-heard" });
      this.deps.send({ type: "heard", text });
      this.reply ??= this.deps.speak(NOT_YET_REPLY);
      const reply = await this.reply.catch((error: unknown) => {
        this.reply = null; // try again next turn
        throw error;
      });
      if (turn !== this.turn) return;
      this.deps.send({ type: "speaking", ...reply });
    } catch (error) {
      if (turn !== this.turn) return;
      this.deps.send({ type: "unavailable", reason: "engine-error", detail: (error as Error).message });
    }
  }

  private reset(): void {
    this.phase = "idle";
    this.chunks = [];
    this.total = 0;
  }
}

function concat(chunks: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
