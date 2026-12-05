import { NOTHING_SPEAKABLE } from "./engine-protocol";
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
  /** The app (not the keys) ended the turn: the hotkey must not think it is still recording. */
  endedByApp(): void;
  /** Starts loading the speech-to-text model (about 1.2 s) so it is ready when the user lets go. */
  warm(): void;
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
  /** The turn whose start() is waiting on the OS microphone prompt (0 when none). Per turn, so an older start() finishing cannot clear it. */
  private startingTurn = 0;
  /** The reply never changes yet, so Kokoro (about 2.6 s per reply on an M2) runs once and the audio is reused. */
  private reply: Promise<{ samples: Float32Array; sampleRate: number }> | null = null;

  constructor(private readonly deps: VoiceSessionDeps) {}

  async start(): Promise<void> {
    const turn = ++this.turn;
    this.reset();
    if (!this.deps.modelsReady()) return this.endByApp({ type: "unavailable", reason: "models-missing" });
    this.deps.warm();
    this.startingTurn = turn;
    const allowed = await this.deps.microphoneAllowed().finally(() => {
      if (this.startingTurn === turn) this.startingTurn = 0;
    });
    if (!allowed) return this.endByApp({ type: "unavailable", reason: "microphone-denied" });
    if (turn !== this.turn) return; // released while the OS prompt was up
    this.phase = "listening";
    this.deps.send({ type: "listening", turn });
  }

  stop(): void {
    if (this.phase !== "listening") {
      if (this.startingTurn === this.turn) this.turn++; // released during the mic prompt: the pending start() must not listen
      return;
    }
    this.phase = "stopped";
    this.deps.send({ type: "stopped" });
  }

  cancel(): void {
    const open = this.phase !== "idle"; // listening, or stopped while the renderer still sends its tail
    this.turn++;
    this.reset();
    if (open) this.deps.send({ type: "cancelled" });
  }

  /** The renderer could not capture `turn` (microphone lost or refused). */
  cancelVoice(turn: number): void {
    if (turn !== this.turn || this.phase === "idle") return;
    this.cancel();
    this.deps.endedByApp();
  }

  /** A chunk already validated by IPC, for `turn`. Chunks still in flight after `stopped` are kept; other turns' are dropped. */
  addAudio(turn: number, chunk: Float32Array): void {
    if (turn !== this.turn || this.phase === "idle") return;
    const room = MAX_UTTERANCE_SAMPLES - this.total;
    if (room <= 0) return;
    const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
    this.chunks.push(kept);
    this.total += kept.length;
    if (this.total >= MAX_UTTERANCE_SAMPLES && this.phase === "listening") {
      this.stop();
      this.deps.endedByApp(); // the 30 s cap, not the keys, ended it
    }
  }

  /** The renderer flushed `turn`'s last chunk: transcribe, caption, then speak the reply. */
  async end(turn: number): Promise<void> {
    if (turn !== this.turn || this.phase !== "stopped") return;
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
      // Nothing to say: an empty reply ends the turn like a played one, so the caption still times out.
      if ((error as Error).message === NOTHING_SPEAKABLE) return this.deps.send({ type: "speaking", sampleRate: 24_000, samples: new Float32Array(0) });
      this.deps.send({ type: "unavailable", reason: "engine-error", detail: (error as Error).message });
    }
  }

  private endByApp(event: VoiceEvent): void {
    this.deps.send(event);
    this.deps.endedByApp();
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
