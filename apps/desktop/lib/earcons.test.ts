import { describe, expect, test } from "bun:test";
import { EARCONS, Earcons, type Earcon } from "./earcons";

// Records every automation call, so the envelope can be checked without a real AudioContext.
class FakeParam {
  calls: { kind: "set" | "linear" | "exp"; value: number; at: number }[] = [];
  value = 1;
  setValueAtTime(value: number, at: number) {
    this.calls.push({ kind: "set", value, at });
  }
  linearRampToValueAtTime(value: number, at: number) {
    this.calls.push({ kind: "linear", value, at });
  }
  exponentialRampToValueAtTime(value: number, at: number) {
    this.calls.push({ kind: "exp", value, at });
  }
}
class FakeOscillator {
  type = "sine";
  frequency = new FakeParam();
  startAt = -1;
  stopAt = -1;
  connect<T>(node: T) {
    return node;
  }
  start(at: number) {
    this.startAt = at;
  }
  stop(at: number) {
    this.stopAt = at;
  }
}
class FakeGain {
  gain = new FakeParam();
  connect<T>(node: T) {
    return node;
  }
}
class FakeContext {
  currentTime = 2;
  destination = {};
  closed = false;
  state: "running" | "suspended" = "running";
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
  suspend() {
    this.state = "suspended";
    return Promise.resolve();
  }
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  createOscillator() {
    const oscillator = new FakeOscillator();
    this.oscillators.push(oscillator);
    return oscillator;
  }
  createGain() {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
  close() {
    this.closed = true;
    return Promise.resolve();
  }
}

function setup() {
  const contexts: FakeContext[] = [];
  const earcons = new Earcons(() => {
    const context = new FakeContext();
    contexts.push(context);
    return context as unknown as AudioContext;
  });
  return { earcons, contexts };
}

describe("Earcons", () => {
  test("each sound plays its own notes, in order, from one shared context", () => {
    const { earcons, contexts } = setup();
    for (const sound of Object.keys(EARCONS) as Earcon[]) earcons.play(sound);
    expect(contexts).toHaveLength(1);
    const played = contexts[0]!.oscillators.map((o) => o.frequency.calls[0]!.value);
    expect(played).toEqual(Object.values(EARCONS).flatMap((s) => s.notes));
  });

  test("the start chirp rises, the stop falls, the error is low", () => {
    expect(EARCONS["listen-start"].notes[1]!).toBeGreaterThan(EARCONS["listen-start"].notes[0]!);
    expect(EARCONS["listen-stop"].notes[1]!).toBeLessThan(EARCONS["listen-stop"].notes[0]!);
    expect(Math.max(...EARCONS.error.notes)).toBeLessThan(300);
  });

  test("short and quiet", () => {
    for (const sound of Object.values(EARCONS)) {
      expect(sound.notes.length * sound.noteMs).toBeLessThanOrEqual(150);
      expect(sound.peak).toBeGreaterThanOrEqual(0.08);
      expect(sound.peak).toBeLessThanOrEqual(0.12);
    }
  });

  test("every note's envelope starts silent and only ramps: no instant jump, so no click", () => {
    const { earcons, contexts } = setup();
    earcons.play("listen-start");
    const context = contexts[0]!;
    for (const [i, { gain }] of context.gains.entries()) {
      const [first, ...rest] = gain.calls;
      expect(first).toMatchObject({ kind: "set", value: 0 });
      expect(rest.length).toBeGreaterThan(0);
      expect(rest.every((call) => call.kind !== "set")).toBe(true);
      expect(Math.max(...rest.map((c) => c.value))).toBe(EARCONS["listen-start"].peak);
      expect(rest.at(-1)!.value).toBeLessThan(0.001); // faded out
      // the oscillator runs only inside its envelope
      const oscillator = context.oscillators[i]!;
      expect(oscillator.startAt).toBe(first!.at);
      expect(oscillator.stopAt).toBeGreaterThanOrEqual(rest.at(-1)!.at);
    }
  });

  test("notes follow one another from the current time", () => {
    const { earcons, contexts } = setup();
    earcons.play("listen-stop");
    const starts = contexts[0]!.oscillators.map((o) => o.startAt);
    expect(starts).toEqual([2, 2 + EARCONS["listen-stop"].noteMs / 1000]);
  });

  test("the context sleeps once a sound has finished and wakes for the next, so the audio device is not kept busy (review M4)", async () => {
    const { earcons, contexts } = setup();
    earcons.play("error");
    expect(contexts[0]!.state).toBe("running");
    await Bun.sleep(EARCONS.error.noteMs + 200);
    expect(contexts[0]!.state).toBe("suspended");
    earcons.play("listen-start");
    expect(contexts[0]!.state).toBe("running");
  });

  test("dispose closes the context and nothing plays after it", () => {
    const { earcons, contexts } = setup();
    earcons.play("error");
    earcons.dispose();
    expect(contexts[0]!.closed).toBe(true);
    earcons.play("listen-start");
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.oscillators).toHaveLength(EARCONS.error.notes.length);
  });

  test("a context that cannot be made is not an error: the sounds are decoration", () => {
    const earcons = new Earcons(() => {
      throw new Error("no audio device");
    });
    expect(() => earcons.play("listen-start")).not.toThrow();
  });
});
