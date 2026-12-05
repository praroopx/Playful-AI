import { VOICE_SAMPLE_RATE, type DesktopApi, type VoiceEvent, type VoiceUnavailableReason } from "@desktop-agent/shared";
import { ChunkBuffer, downsample, rmsLevel } from "./pcm";
import type { VoicePhaseInput } from "./voice-phase";

/** How long the microphone keeps recording after the key comes up, so the last syllable is not clipped. */
export const TAIL_MS = 250;
/** ~30 fps for the level meter. */
const LEVEL_FRAME_MS = 33;

export interface VoiceControllerDeps {
  api: Pick<DesktopApi, "sendVoiceAudio" | "endVoiceAudio" | "cancelVoice">;
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createAudioContext(options?: AudioContextOptions): AudioContext;
  createWorkletNode(context: AudioContext, name: string): AudioWorkletNode;
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  /** Microphone loudness 0-1, about 30 times a second while capturing; 0 when it closes. */
  onLevel(level: number): void;
  /** What the controller itself has to tell the pill: the mic went live, the reply ended, or capture failed. */
  onPhase(input: VoicePhaseInput): void;
}

/** One hold-to-talk turn's capture. Its fields fill in as getUserMedia and the worklet answer. */
interface Turn {
  id: number;
  startedAt: number;
  buffer: ChunkBuffer;
  stream?: MediaStream;
  context?: AudioContext;
  node?: AudioWorkletNode;
  live?: boolean;
  /** The tail timer, once main has said stopped. */
  tail?: unknown;
}

/**
 * The renderer side of hold-to-talk, without React: opens the microphone on "listening", streams 16 kHz
 * chunks to main tagged with the turn, keeps recording TAIL_MS after "stopped", plays "speaking" audio.
 * Audio only goes to main. Every path that ends a turn goes through end(), which releases the microphone.
 */
export class VoiceController {
  private turn: Turn | null = null;
  private playback: { context: AudioContext; source: AudioBufferSourceNode } | null = null;
  private lastLevelAt = -Infinity;

  constructor(private readonly deps: VoiceControllerDeps) {}

  handle(event: VoiceEvent): void {
    switch (event.type) {
      case "listening":
        this.stopPlayback(); // talking over the reply interrupts it
        this.end(this.turn?.tail !== undefined); // a turn in its tail is complete: finish it; any other is stale
        void this.start(event.turn);
        return;
      case "stopped": {
        const turn = this.turn;
        if (turn && turn.tail === undefined) turn.tail = this.deps.setTimeout(() => this.end(true), TAIL_MS);
        return;
      }
      case "speaking":
        return this.play(event.sampleRate, event.samples);
      case "status-changed":
        return;
      default:
        this.end(false); // cancelled discards; the microphone is only open while listening
    }
  }

  dispose(): void {
    this.end(false);
    this.stopPlayback();
  }

  private async start(id: number): Promise<void> {
    const turn: Turn = { id, startedAt: this.deps.now(), buffer: new ChunkBuffer() };
    this.turn = turn;
    try {
      turn.stream = await this.deps.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      // No device, or one another app holds, is not a permission problem: don't send the user to settings.
      const missing = ["NotFoundError", "NotReadableError", "OverconstrainedError"].includes((error as Error)?.name);
      return this.fail(turn, missing ? "microphone-lost" : "microphone-denied");
    }
    if (this.turn !== turn) return this.release(turn); // the turn ended while the OS was answering
    for (const track of turn.stream.getTracks()) {
      // Unplugged mid-turn. Already released, the audio is complete, so just finish early.
      track.onended = () => (turn.tail === undefined ? this.fail(turn, "microphone-lost") : this.end(true));
    }
    try {
      // Chromium resamples the microphone into a 16 kHz context, so downsample is normally a copy.
      const context = (turn.context = this.deps.createAudioContext({ sampleRate: VOICE_SAMPLE_RATE }));
      await context.audioWorklet.addModule("/pcm-capture.worklet.js"); // once per context; each turn has its own
      if (this.turn !== turn) return; // end() already released it
      const node = (turn.node = this.deps.createWorkletNode(context, "pcm-capture"));
      node.port.onmessage = (event: MessageEvent<Float32Array>) => this.frame(turn, event.data, context.sampleRate);
      context.createMediaStreamSource(turn.stream).connect(node);
    } catch (error) {
      this.fail(turn, "engine-error", String(error));
    }
  }

  private frame(turn: Turn, frame: Float32Array, sampleRate: number): void {
    if (!turn.live) {
      turn.live = true;
      if (process.env.NODE_ENV !== "production") {
        console.debug(`voice: microphone live ${Math.round(this.deps.now() - turn.startedAt)} ms after listening`);
      }
      this.deps.onPhase({ type: "micLive" });
    }
    for (const chunk of turn.buffer.push(downsample(frame, sampleRate))) this.deps.api.sendVoiceAudio(turn.id, chunk);
    const now = this.deps.now();
    if (now - this.lastLevelAt >= LEVEL_FRAME_MS) {
      this.lastLevelAt = now;
      this.deps.onLevel(rmsLevel(frame));
    }
  }

  /** Closes the microphone. finish: send what is left and tell main the turn's audio is complete; otherwise discard it. */
  private end(finish: boolean): void {
    const turn = this.turn;
    if (!turn) return;
    this.turn = null;
    if (turn.tail !== undefined) this.deps.clearTimeout(turn.tail);
    this.release(turn);
    this.deps.onLevel(0);
    if (!finish) return;
    const rest = turn.buffer.flush();
    if (rest) this.deps.api.sendVoiceAudio(turn.id, rest);
    void this.deps.api.endVoiceAudio(turn.id).catch(() => {});
  }

  /** The renderer could not capture this turn: main ends it, the pill says why. */
  private fail(turn: Turn, reason: VoiceUnavailableReason, detail?: string): void {
    if (this.turn !== turn) return;
    this.end(false);
    void this.deps.api.cancelVoice(turn.id).catch(() => {});
    this.deps.onPhase({ type: "unavailable", reason, detail });
  }

  private release(turn: Turn): void {
    if (turn.node) {
      turn.node.port.onmessage = null;
      turn.node.disconnect();
    }
    turn.stream?.getTracks().forEach((track) => {
      track.onended = null;
      track.stop();
    });
    void turn.context?.close().catch(() => {});
  }

  private play(sampleRate: number, samples: Float32Array): void {
    this.stopPlayback();
    if (samples.length === 0) return this.deps.onPhase({ type: "playbackEnded" }); // nothing to say: done at once
    try {
      const context = this.deps.createAudioContext();
      const audio = context.createBuffer(1, samples.length, sampleRate);
      audio.copyToChannel(new Float32Array(samples), 0);
      const source = context.createBufferSource();
      source.buffer = audio;
      source.connect(context.destination);
      source.onended = () => {
        this.stopPlayback();
        this.deps.onPhase({ type: "playbackEnded" });
      };
      this.playback = { context, source };
      source.start();
    } catch {
      this.stopPlayback(); // empty or unplayable audio: nothing to wait for
      this.deps.onPhase({ type: "playbackEnded" });
    }
  }

  private stopPlayback(): void {
    const playback = this.playback;
    this.playback = null;
    if (!playback) return;
    playback.source.onended = null;
    try {
      playback.source.stop();
    } catch {
      // already stopped
    }
    void playback.context.close().catch(() => {});
  }
}
