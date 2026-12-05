import { MAX_UTTERANCE_SAMPLES, VOICE_SAMPLE_RATE, type VoiceEvent } from "@desktop-agent/shared";
import { BrainError } from "../brain/brain";
import type { ReplyPart } from "../brain/responder";

/** Less than a quarter second of audio holds no words; skip the model. */
export const MIN_SPEECH_SAMPLES = VOICE_SAMPLE_RATE / 4;

export type VoiceSessionDeps = {
  send(event: VoiceEvent): void;
  modelsReady(): boolean;
  /** Asks the OS for the microphone (macOS prompts once); false when the user said no. */
  microphoneAllowed(): Promise<boolean>;
  transcribe(samples: Float32Array): Promise<string>;
  /** The reply to a transcript: caption text and sentence audio, streamed (the brain lives behind this). */
  respond(transcript: string, signal: AbortSignal): AsyncIterable<ReplyPart>;
  /** True from listening until the reply has had time to play: main claims Escape only meanwhile. */
  busy(busy: boolean): void;
  now(): number;
  /** setTimeout that returns a cancel function. */
  later(run: () => void, ms: number): () => void;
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
  /** Aborts the reply in flight (the brain request and the rest of its speech). */
  private replying: AbortController | null = null;
  private isBusy = false;
  private cancelIdle: (() => void) | null = null;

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
    this.abortReply(); // a new hold interrupts the previous answer
    this.phase = "listening";
    this.setBusy(true);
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

  /** Ends the turn wherever it is: recording, the renderer's tail, thinking or speaking (sleep, unlock, a tap). */
  cancel(): void {
    const open = this.phase !== "idle" || this.isBusy; // a reply in progress counts too
    this.abortReply();
    this.turn++;
    this.reset();
    if (open) this.deps.send({ type: "cancelled" });
    this.setBusy(false);
  }

  /** Escape: stop whatever voice is doing (recording, thinking or speaking). Nothing happens when idle. */
  interrupt(): void {
    if (this.phase !== "idle") {
      this.cancel();
      this.deps.endedByApp(); // the keys may still be held
      return;
    }
    this.cancel(); // thinking or speaking: the renderer stops and drops queued speech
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
    if (samples.length < MIN_SPEECH_SAMPLES) return this.finishTurn({ type: "nothing-heard" });
    this.deps.send({ type: "transcribing" });
    const controller = new AbortController();
    try {
      const text = (await this.deps.transcribe(samples)).trim();
      if (turn !== this.turn) return;
      if (!text) return this.finishTurn({ type: "nothing-heard" });
      this.deps.send({ type: "heard", text });
      this.deps.send({ type: "thinking" });
      this.replying = controller;
      // When the renderer will finish playing: sentences play back to back, or as soon as each arrives late.
      let playedBy = 0;
      for await (const part of this.deps.respond(text, controller.signal)) {
        if (turn !== this.turn) return;
        if ("answer" in part) this.deps.send({ type: "answer", text: part.answer });
        else {
          playedBy = Math.max(playedBy, this.deps.now()) + (part.audio.samples.length / part.audio.sampleRate) * 1000;
          this.deps.send({ type: "speaking", ...part.audio, last: false });
        }
      }
      if (turn !== this.turn) return;
      // An empty last chunk ends the reply (even one with no audio), so the caption times out as usual.
      this.deps.send({ type: "speaking", sampleRate: 24_000, samples: new Float32Array(0), last: true });
      // Playback runs in the renderer; stay busy (Escape claimed) until it should have finished.
      this.cancelIdle = this.deps.later(() => this.setBusy(false), Math.max(0, playedBy - this.deps.now()) + 300);
    } catch (error) {
      if (turn !== this.turn) return;
      this.finishTurn(
        error instanceof BrainError
          ? { type: "unavailable", reason: "brain-error", detail: error.message }
          : { type: "unavailable", reason: "engine-error", detail: (error as Error).message },
      );
    } finally {
      if (this.replying === controller) this.replying = null;
    }
  }

  private finishTurn(event: VoiceEvent): void {
    this.deps.send(event);
    this.setBusy(false);
  }

  private abortReply(): void {
    this.replying?.abort();
    this.replying = null;
  }

  private setBusy(busy: boolean): void {
    this.cancelIdle?.();
    this.cancelIdle = null;
    if (busy === this.isBusy) return;
    this.isBusy = busy;
    this.deps.busy(busy);
  }

  private endByApp(event: VoiceEvent): void {
    this.finishTurn(event);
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
