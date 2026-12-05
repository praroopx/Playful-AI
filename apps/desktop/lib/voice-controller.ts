import { VOICE_SAMPLE_RATE, type DesktopApi, type VoiceEvent, type VoiceUnavailableReason } from "@desktop-agent/shared";
import type { Earcons } from "./earcons";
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
  /** The little sounds for the microphone opening, closing and errors; none when absent. */
  earcons?: Pick<Earcons, "play" | "dispose">;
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

/** A reply being played: one context, its sentences scheduled back to back. */
interface Playback {
  context: AudioContext;
  /** Scheduled sentences that have not finished. */
  sources: Set<AudioBufferSourceNode>;
  /** Context time the last scheduled sentence ends. */
  endAt: number;
  /** The reply's last chunk has arrived: the end is reported when nothing is left playing. */
  last: boolean;
}

/**
 * The renderer side of hold-to-talk, without React: opens the microphone on "listening", streams 16 kHz
 * chunks to main tagged with the turn, keeps recording TAIL_MS after "stopped", plays the "speaking" sentences
 * back to back and reports playbackEnded once, after the last.
 * Audio only goes to main. Every path that ends a turn goes through end(), which releases the microphone.
 */
export class VoiceController {
  private turn: Turn | null = null;
  private playback: Playback | null = null;
  private lastLevelAt = -Infinity;

  constructor(private readonly deps: VoiceControllerDeps) {}

  handle(event: VoiceEvent): void {
    switch (event.type) {
      case "listening":
        this.stopPlayback(); // talking over the reply interrupts it
        this.end(this.turn?.tail !== undefined); // a turn in its tail is complete: finish it; any other is stale
        this.deps.earcons?.play("listen-start"); // short, and echo cancellation keeps it out of the recording
        void this.start(event.turn);
        return;
      case "stopped": {
        const turn = this.turn;
        if (!turn || turn.tail !== undefined) return;
        turn.tail = this.deps.setTimeout(() => this.end(true), TAIL_MS);
        this.deps.earcons?.play("listen-stop");
        return;
      }
      case "speaking":
        return this.play(event.sampleRate, event.samples, event.last);
      case "status-changed":
      case "thinking":
      case "answer":
        return;
      case "cancelled":
        this.stopPlayback(); // Escape: silence the reply too
        return this.end(false);
      case "unavailable":
        this.stopPlayback(); // an error mid-reply: stop what is queued (Escape is no longer held to stop it)
        this.deps.earcons?.play("error");
        return this.end(false);
      default:
        this.end(false); // the microphone is only open while listening
    }
  }

  dispose(): void {
    this.end(false);
    this.stopPlayback();
    this.deps.earcons?.dispose();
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
    this.deps.earcons?.play("error"); // main answers cancelVoice with cancelled, not unavailable: this is the only one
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

  private play(sampleRate: number, samples: Float32Array, last: boolean): void {
    try {
      if (samples.length > 0) this.schedule(sampleRate, samples);
    } catch {
      // unplayable audio: skip this sentence
    }
    if (!last) return;
    if (this.playback?.sources.size) {
      this.playback.last = true; // reported when the queue drains
      return;
    }
    this.stopPlayback(); // nothing (left) to say: done at once
    this.deps.onPhase({ type: "playbackEnded" });
  }

  /** Queues one sentence to start exactly where the previous one ends, so there is no gap or click. */
  private schedule(sampleRate: number, samples: Float32Array): void {
    const playback = (this.playback ??= { context: this.deps.createAudioContext(), sources: new Set(), endAt: 0, last: false });
    const { context } = playback;
    const audio = context.createBuffer(1, samples.length, sampleRate);
    audio.copyToChannel(new Float32Array(samples), 0);
    const source = context.createBufferSource();
    source.buffer = audio;
    source.connect(context.destination);
    source.onended = () => {
      playback.sources.delete(source);
      if (playback.sources.size || !playback.last) return; // more is queued, or still on its way
      this.stopPlayback();
      this.deps.onPhase({ type: "playbackEnded" });
    };
    const at = Math.max(context.currentTime, playback.endAt);
    source.start(at);
    playback.endAt = at + audio.duration;
    playback.sources.add(source);
  }

  private stopPlayback(): void {
    const playback = this.playback;
    this.playback = null;
    if (!playback) return;
    for (const source of playback.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // already stopped
      }
    }
    void playback.context.close().catch(() => {});
  }
}
