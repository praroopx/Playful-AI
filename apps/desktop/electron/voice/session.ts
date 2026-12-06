import { MAX_UTTERANCE_SAMPLES, VOICE_SAMPLE_RATE, type VoiceEvent } from "@desktop-agent/shared";
import { BrainError } from "../brain/brain";
import type { ReplyPart } from "../brain/responder";

/** Less than a quarter second of audio holds no words; skip the model. */
export const MIN_SPEECH_SAMPLES = VOICE_SAMPLE_RATE / 4;
/**
 * After a spoken question (user, 2026-12-06: "if he asked me a question he should automatically activate the voice"),
 * the microphone opens again on its own. It waits this long for the user to start talking, then closes quietly.
 */
export const FOLLOW_UP_WAIT_MS = 6_000;
/** ...and ends the turn once the user has talked and then been quiet this long (0.8 s). */
export const FOLLOW_UP_SILENCE_SAMPLES = Math.round(VOICE_SAMPLE_RATE * 0.8);
/** Loudness (RMS) that counts as talking, and below which it counts as quiet (gap between them: no flicker). */
const TALKING_RMS = 0.02;
const QUIET_RMS = 0.01;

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
  /** The follow-up turn listening without a held key (0 when none), and what it has heard so far. */
  private followUpTurn = 0;
  private talked = false;
  private quietSamples = 0;

  constructor(private readonly deps: VoiceSessionDeps) {}

  /** followUp: opened by the app after a spoken question, not by the key; it ends on silence. */
  async start(followUp = false): Promise<void> {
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
    if (!followUp) return;
    this.followUpTurn = turn;
    // Nothing said: close the microphone without a word (the earcon and the notch show it closed).
    this.deps.later(() => {
      if (this.turn === turn && this.phase === "listening" && !this.talked) this.cancel();
    }, FOLLOW_UP_WAIT_MS);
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
    if (turn === this.followUpTurn && this.phase === "listening") {
      const level = rms(kept);
      if (level >= TALKING_RMS) {
        this.talked = true;
        this.quietSamples = 0;
      } else if (level < QUIET_RMS) this.quietSamples += kept.length;
      if (this.talked && this.quietSamples >= FOLLOW_UP_SILENCE_SAMPLES) return this.stop();
    }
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
      let lastAnswer = "";
      for await (const part of this.deps.respond(text, controller.signal)) {
        if (turn !== this.turn) return;
        if ("answer" in part) {
          lastAnswer = part.answer;
          this.deps.send({ type: "answer", text: part.answer });
        }
        else {
          playedBy = Math.max(playedBy, this.deps.now()) + (part.audio.samples.length / part.audio.sampleRate) * 1000;
          this.deps.send({ type: "speaking", ...part.audio, last: false });
        }
      }
      if (turn !== this.turn) return;
      // An empty last chunk ends the reply (even one with no audio), so the caption times out as usual.
      this.deps.send({ type: "speaking", sampleRate: 24_000, samples: new Float32Array(0), last: true });
      // Playback runs in the renderer; stay busy (Escape claimed) until it should have finished. A question then
      // listens for the answer, without the key (still busy, so Escape can close it).
      const asked = /\?["”’)]*$/.test(lastAnswer.trim());
      this.cancelIdle = this.deps.later(() => {
        if (turn !== this.turn) return; // Escape, a new hold or a cancel came first
        if (asked) void this.start(true);
        else this.setBusy(false);
      }, Math.max(0, playedBy - this.deps.now()) + 300);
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
    this.followUpTurn = 0;
    this.talked = false;
    this.quietSamples = 0;
  }
}

function rms(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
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
