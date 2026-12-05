import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { MAX_CHUNK_SAMPLES, type VoiceEvent } from "@desktop-agent/shared";
import { TAIL_MS, VoiceController } from "./voice-controller";
import type { VoicePhaseInput } from "./voice-phase";

// Minimal stand-ins for the Web Audio and media objects the controller touches; no DOM needed.
class FakeTrack {
  stopped = false;
  onended: (() => void) | null = null;
  stop() {
    this.stopped = true; // like the real thing, stop() does not fire onended
  }
}
class FakeStream {
  track = new FakeTrack();
  getTracks() {
    return [this.track];
  }
}
class FakeNode {
  port: { onmessage: ((event: { data: Float32Array }) => void) | null } = { onmessage: null };
  disconnected = false;
  disconnect() {
    this.disconnected = true;
  }
}
class FakeSource {
  onended: (() => void) | null = null;
  started = false;
  /** The context time it was scheduled for. */
  at = -1;
  stopped = false;
  buffer: unknown = null;
  connect() {}
  start(at = 0) {
    this.started = true;
    this.at = at;
  }
  stop() {
    this.stopped = true;
  }
}
class FakeContext {
  closed = false;
  modules: string[] = [];
  sources: FakeSource[] = [];
  destination = {};
  currentTime = 0;
  constructor(
    readonly sampleRate: number,
    private readonly worklet: () => Promise<void>,
  ) {}
  audioWorklet = { addModule: async (url: string) => (this.modules.push(url), this.worklet()) };
  createMediaStreamSource() {
    return { connect() {} };
  }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { copyToChannel() {}, duration: length / sampleRate };
  }
  createBufferSource() {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  close() {
    this.closed = true;
    return Promise.resolve();
  }
}

/** Lets pending promise callbacks (getUserMedia, addModule) run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
  const log: string[] = [];
  const sent: { turn: number; samples: number }[] = [];
  const phases: VoicePhaseInput[] = [];
  const levels: number[] = [];
  const streams: FakeStream[] = [];
  const contexts: FakeContext[] = [];
  const nodes: FakeNode[] = [];
  const sounds: string[] = [];
  let clock = 0;
  let timers: { at: number; fn: () => void; id: number }[] = [];
  let nextId = 1;
  const media = {
    /** Replace to make getUserMedia slow or refuse. */
    getUserMedia: async (): Promise<FakeStream> => {
      const stream = new FakeStream();
      streams.push(stream);
      return stream;
    },
    worklet: async () => {},
  };

  const controller = new VoiceController({
    api: {
      sendVoiceAudio: (turn, chunk) => {
        sent.push({ turn, samples: chunk.length });
        log.push(`send ${turn} ${chunk.length}`);
      },
      endVoiceAudio: async (turn) => void log.push(`end ${turn}`),
      cancelVoice: async (turn) => void log.push(`cancel ${turn}`),
    },
    getUserMedia: () => media.getUserMedia() as unknown as Promise<MediaStream>,
    createAudioContext: (options) => {
      const context = new FakeContext(options?.sampleRate ?? 48_000, () => media.worklet());
      contexts.push(context);
      return context as unknown as AudioContext;
    },
    createWorkletNode: () => {
      const node = new FakeNode();
      nodes.push(node);
      return node as unknown as AudioWorkletNode;
    },
    now: () => clock,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.push({ at: clock + ms, fn, id });
      return id;
    },
    clearTimeout: (id) => {
      timers = timers.filter((t) => t.id !== id);
    },
    onLevel: (level) => levels.push(level),
    onPhase: (input) => phases.push(input),
    earcons: { play: (sound) => void sounds.push(sound), dispose: () => void sounds.push("disposed") },
  });

  const handle = (event: VoiceEvent) => controller.handle(event);
  /** One microphone frame of `samples` samples on the newest worklet node. */
  const frame = (samples: number, node = nodes.at(-1)) => node?.port.onmessage?.({ data: new Float32Array(samples).fill(0.1) });
  const advance = (ms: number) => {
    clock += ms;
    const due = timers.filter((t) => t.at <= clock);
    timers = timers.filter((t) => t.at > clock);
    due.forEach((t) => t.fn());
  };
  const listen = async (turn: number) => {
    handle({ type: "listening", turn });
    await settle();
  };

  return { controller, handle, frame, advance, listen, media, log, sent, phases, levels, streams, contexts, nodes, sounds };
}

let t: ReturnType<typeof setup>;
beforeEach(() => {
  t = setup();
  spyOn(console, "debug").mockImplementation(() => {});
});

describe("VoiceController: capture", () => {
  test("opens a 16 kHz capture and loads the worklet once for it", async () => {
    await t.listen(1);
    expect(t.streams).toHaveLength(1);
    expect(t.contexts).toHaveLength(1);
    expect(t.contexts[0].sampleRate).toBe(16_000);
    expect(t.contexts[0].modules).toEqual(["/pcm-capture.worklet.js"]);
  });

  test("only the first captured frame reports the microphone live", async () => {
    await t.listen(1);
    expect(t.phases).toEqual([]);
    t.frame(128);
    t.frame(128);
    expect(t.phases).toEqual([{ type: "micLive" }]);
  });

  test("audio goes out in full chunks through the ChunkBuffer, tagged with the turn", async () => {
    await t.listen(7);
    t.frame(MAX_CHUNK_SAMPLES - 100);
    expect(t.sent).toEqual([]);
    t.frame(300);
    expect(t.sent).toEqual([{ turn: 7, samples: MAX_CHUNK_SAMPLES }]);
  });

  test("reports the level while capturing and zero when the microphone closes", async () => {
    await t.listen(1);
    t.frame(128);
    expect(t.levels.at(-1)).toBeGreaterThan(0);
    t.handle({ type: "cancelled" });
    expect(t.levels.at(-1)).toBe(0);
  });

  test("status-changed, thinking and answer leave the microphone open", async () => {
    await t.listen(1);
    t.handle({ type: "status-changed" });
    t.handle({ type: "thinking" });
    t.handle({ type: "answer", text: "late" });
    expect(t.streams[0].track.stopped).toBe(false);
  });
});

describe("VoiceController: the microphone is always released", () => {
  test("on cancelled, discarding what was held", async () => {
    await t.listen(1);
    t.frame(100);
    t.handle({ type: "cancelled" });
    expect(t.streams[0].track.stopped).toBe(true);
    expect(t.contexts[0].closed).toBe(true);
    expect(t.nodes[0].disconnected).toBe(true);
    expect(t.log).toEqual([]);
  });

  for (const event of [{ type: "transcribing" }, { type: "nothing-heard" }, { type: "heard", text: "hi" }, { type: "unavailable", reason: "engine-error" }] as const) {
    test(`on ${event.type}`, async () => {
      await t.listen(1);
      t.handle(event);
      expect(t.streams[0].track.stopped).toBe(true);
    });
  }

  test("on dispose (unmount)", async () => {
    await t.listen(1);
    t.controller.dispose();
    expect(t.streams[0].track.stopped).toBe(true);
    expect(t.contexts[0].closed).toBe(true);
  });

  test("when getUserMedia answers after the turn already ended (stale start)", async () => {
    let grant: (stream: FakeStream) => void = () => {};
    const late = new FakeStream();
    t.media.getUserMedia = () => new Promise((resolve) => (grant = resolve));
    t.handle({ type: "listening", turn: 1 });
    t.handle({ type: "cancelled" });
    grant(late);
    await settle();
    expect(late.track.stopped).toBe(true);
    expect(t.contexts).toHaveLength(0);
    expect(t.phases).toEqual([]);
  });

  test("when the worklet finishes loading after the turn ended", async () => {
    let loaded: () => void = () => {};
    t.media.worklet = () => new Promise<void>((resolve) => (loaded = resolve));
    await t.listen(1);
    t.handle({ type: "cancelled" });
    loaded();
    await settle();
    expect(t.streams[0].track.stopped).toBe(true);
    expect(t.nodes).toHaveLength(0);
  });
});

describe("VoiceController: tail capture after release", () => {
  test(`keeps recording ${TAIL_MS} ms after stopped, then flushes and ends the turn`, async () => {
    await t.listen(3);
    t.frame(MAX_CHUNK_SAMPLES + 50);
    t.handle({ type: "stopped" });
    expect(t.streams[0].track.stopped).toBe(false);
    t.frame(100); // the last syllable, after the key came up
    t.advance(TAIL_MS - 1);
    expect(t.log).toEqual([`send 3 ${MAX_CHUNK_SAMPLES}`]);
    t.advance(1);
    expect(t.streams[0].track.stopped).toBe(true);
    expect(t.log).toEqual([`send 3 ${MAX_CHUNK_SAMPLES}`, "send 3 150", "end 3"]); // the remainder goes before end
  });

  test("a turn with no leftover audio still ends", async () => {
    await t.listen(1);
    t.handle({ type: "stopped" });
    t.advance(TAIL_MS);
    expect(t.log).toEqual(["end 1"]);
  });

  test("cancelled during the tail stops at once and discards", async () => {
    await t.listen(1);
    t.frame(100);
    t.handle({ type: "stopped" });
    t.handle({ type: "cancelled" });
    expect(t.streams[0].track.stopped).toBe(true);
    t.advance(TAIL_MS);
    expect(t.log).toEqual([]);
  });

  test("a new listening during the tail ends the old turn at once, under its own id", async () => {
    await t.listen(1);
    t.frame(100);
    t.handle({ type: "stopped" });
    await t.listen(2);
    expect(t.streams[0].track.stopped).toBe(true);
    expect(t.log).toEqual(["send 1 100", "end 1"]);
    t.frame(200);
    t.frame(MAX_CHUNK_SAMPLES, t.nodes[0]); // a late frame on turn 1's node goes nowhere
    t.handle({ type: "stopped" });
    t.advance(TAIL_MS);
    expect(t.log).toEqual(["send 1 100", "end 1", "send 2 200", "end 2"]);
  });

  test("audio of turn 1 is never sent with turn 2's id", async () => {
    await t.listen(1);
    t.frame(MAX_CHUNK_SAMPLES - 10);
    await t.listen(2); // no stopped: turn 1 is discarded, not carried over
    t.frame(MAX_CHUNK_SAMPLES);
    expect(t.sent).toEqual([{ turn: 2, samples: MAX_CHUNK_SAMPLES }]);
  });

  test("a microphone that opens during the tail still sends its frames", async () => {
    let grant: (stream: FakeStream) => void = () => {};
    const slow = new FakeStream();
    t.media.getUserMedia = () => new Promise((resolve) => (grant = resolve));
    t.handle({ type: "listening", turn: 1 });
    t.handle({ type: "stopped" });
    grant(slow);
    await settle();
    t.frame(100);
    t.advance(TAIL_MS);
    expect(slow.track.stopped).toBe(true);
    expect(t.log).toEqual(["send 1 100", "end 1"]);
  });
});

describe("VoiceController: failures cancel the turn", () => {
  test("no microphone at all is reported as lost, not as refused permission (review finding 7)", async () => {
    for (const name of ["NotFoundError", "NotReadableError", "OverconstrainedError"]) {
      t = setup();
      t.media.getUserMedia = () => Promise.reject(Object.assign(new Error("no device"), { name }));
      await t.listen(4);
      expect(t.log).toEqual(["cancel 4"]);
      expect(t.phases).toEqual([{ type: "unavailable", reason: "microphone-lost", detail: undefined }]);
    }
  });

  test("a refused microphone cancels the turn and says so", async () => {
    t.media.getUserMedia = () => Promise.reject(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }));
    await t.listen(4);
    expect(t.log).toEqual(["cancel 4"]);
    expect(t.phases).toEqual([{ type: "unavailable", reason: "microphone-denied", detail: undefined }]);
  });

  test("a lost microphone mid-turn stops capture, cancels the turn and says so", async () => {
    await t.listen(5);
    t.frame(100);
    t.streams[0].track.onended?.();
    expect(t.contexts[0].closed).toBe(true);
    expect(t.log).toEqual(["cancel 5"]);
    expect(t.phases.at(-1)).toEqual({ type: "unavailable", reason: "microphone-lost", detail: undefined });
    t.handle({ type: "stopped" });
    t.advance(TAIL_MS);
    expect(t.log).toEqual(["cancel 5"]); // nothing more for a cancelled turn
  });

  test("losing the microphone during the tail just ends the turn early", async () => {
    await t.listen(1);
    t.frame(100);
    t.handle({ type: "stopped" });
    t.streams[0].track.onended?.();
    expect(t.log).toEqual(["send 1 100", "end 1"]);
  });

  test("a worklet that fails to load cancels the turn as an engine error", async () => {
    t.media.worklet = () => Promise.reject(new Error("no worklet"));
    await t.listen(6);
    expect(t.streams[0].track.stopped).toBe(true);
    expect(t.contexts[0].closed).toBe(true);
    expect(t.log).toEqual(["cancel 6"]);
    expect(t.phases).toEqual([{ type: "unavailable", reason: "engine-error", detail: "Error: no worklet" }]);
  });
});

describe("VoiceController: playback", () => {
  // 240 samples at 24 kHz: 10 ms of speech.
  const sentence = (last: boolean, length = 240) => ({ type: "speaking", sampleRate: 24_000, samples: new Float32Array(length), last }) as const;
  const speaking = sentence(true);

  test("an empty reply (nothing speakable) ends at once without opening audio (review finding 2)", () => {
    t.handle(sentence(true, 0));
    expect(t.contexts).toHaveLength(0);
    expect(t.phases).toEqual([{ type: "playbackEnded" }]);
  });

  test("plays the reply and reports when it ends", () => {
    t.handle(speaking);
    const source = t.contexts[0].sources[0];
    expect(source.started).toBe(true);
    source.onended?.();
    expect(t.contexts[0].closed).toBe(true);
    expect(t.phases).toEqual([{ type: "playbackEnded" }]);
  });

  test("sentences queue back to back in one context, each starting where the previous ends", () => {
    t.handle(sentence(false));
    t.handle(sentence(false));
    t.handle(sentence(true));
    expect(t.contexts).toHaveLength(1);
    const [a, b, c] = t.contexts[0].sources;
    expect([a.at, b.at, c.at].map((at) => Math.round(at * 1000))).toEqual([0, 10, 20]);
    a.onended?.();
    b.onended?.();
    expect(t.phases).toEqual([]);
    c.onended?.();
    expect(t.contexts[0].closed).toBe(true);
    expect(t.phases).toEqual([{ type: "playbackEnded" }]);
  });

  test("a sentence that has played does not end the reply; the end is reported once, after the last", () => {
    t.handle(sentence(false));
    t.contexts[0].sources[0].onended?.(); // the next sentence is still being synthesized
    expect(t.phases).toEqual([]);
    expect(t.contexts[0].closed).toBe(false);
    t.contexts[0].currentTime = 0.5;
    t.handle(sentence(true));
    expect(t.contexts).toHaveLength(1);
    expect(t.contexts[0].sources[1].at).toBe(0.5); // a late sentence starts now, not in the past
    t.contexts[0].sources[1].onended?.();
    expect(t.phases).toEqual([{ type: "playbackEnded" }]);
  });

  test("an empty last chunk ends the reply once what is queued has played", () => {
    t.handle(sentence(false));
    t.handle(sentence(true, 0));
    expect(t.phases).toEqual([]);
    t.contexts[0].sources[0].onended?.();
    expect(t.phases).toEqual([{ type: "playbackEnded" }]);
  });

  test("an empty last chunk after everything played ends the reply at once", () => {
    t.handle(sentence(false));
    t.contexts[0].sources[0].onended?.();
    t.handle(sentence(true, 0));
    expect(t.contexts[0].closed).toBe(true);
    expect(t.phases).toEqual([{ type: "playbackEnded" }]);
  });

  for (const stop of [{ type: "cancelled" }, { type: "listening", turn: 2 }] as const) {
    test(`${stop.type} stops the reply and drops the queue at once`, async () => {
      t.handle(sentence(false));
      t.handle(sentence(false));
      t.handle(stop);
      await settle();
      const [a, b] = t.contexts[0].sources;
      expect([a.stopped, b.stopped]).toEqual([true, true]);
      expect([a.onended, b.onended]).toEqual([null, null]);
      expect(t.contexts[0].closed).toBe(true);
      t.handle(sentence(true, 0)); // a stray end after the stop: nothing was playing, so it ends at once
      expect(t.phases.filter((p) => p.type === "playbackEnded")).toHaveLength(1);
    });
  }

  test("an error mid-reply stops the speech already queued, so nothing plays that cannot be stopped (review finding 5)", () => {
    t.handle(speaking);
    t.handle({ type: "unavailable", reason: "brain-error", detail: "Groq had a problem answering. Try again." });
    expect(t.contexts[0].sources[0].stopped).toBe(true);
    expect(t.contexts[0].closed).toBe(true);
  });

  test("dispose stops a playing reply", () => {
    t.handle(speaking);
    t.controller.dispose();
    expect(t.contexts[0].sources[0].stopped).toBe(true);
  });
});

describe("VoiceController: earcons", () => {
  test("listening chirps up once, stopped chirps down once", async () => {
    await t.listen(1);
    expect(t.sounds).toEqual(["listen-start"]);
    t.handle({ type: "stopped" });
    t.handle({ type: "stopped" }); // a repeat while the tail runs is the same release
    expect(t.sounds).toEqual(["listen-start", "listen-stop"]);
  });

  test("stopped with no microphone open makes no sound", () => {
    t.handle({ type: "stopped" });
    expect(t.sounds).toEqual([]);
  });

  test("main's unavailable (a brain error) plays the error sound once", () => {
    t.handle({ type: "unavailable", reason: "brain-error", detail: "Groq is busy." });
    expect(t.sounds).toEqual(["error"]);
  });

  test("a capture failure plays the error sound once", async () => {
    t.media.getUserMedia = async () => {
      throw Object.assign(new Error("no"), { name: "NotAllowedError" });
    };
    await t.listen(1);
    expect(t.sounds).toEqual(["listen-start", "error"]);
  });

  test("cancelled, thinking, answer and speaking are silent", async () => {
    await t.listen(1);
    t.handle({ type: "cancelled" });
    t.handle({ type: "thinking" });
    t.handle({ type: "answer", text: "Hi." });
    t.handle({ type: "speaking", sampleRate: 24_000, samples: new Float32Array(0), last: true });
    expect(t.sounds).toEqual(["listen-start"]);
  });

  test("dispose closes the earcons", () => {
    t.controller.dispose();
    expect(t.sounds).toEqual(["disposed"]);
  });
});
