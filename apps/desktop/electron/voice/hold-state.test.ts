import { describe, expect, test } from "bun:test";
import { type HoldInput, type HoldOutput, type HoldState, IDLE, MIN_HOLD_MS, step } from "./hold-state";

/** Feeds inputs in order and returns every output. */
function run(inputs: HoldInput[], from: HoldState = IDLE): { outputs: HoldOutput[]; state: HoldState } {
  let state = from;
  const outputs: HoldOutput[] = [];
  for (const input of inputs) {
    const next = step(state, input);
    state = next.state;
    outputs.push(next.output);
  }
  return { outputs, state };
}

describe("hold mode", () => {
  test("Space down while Alt is held starts", () => {
    const { outputs, state } = run([{ type: "spaceDown", altHeld: true, time: 0 }]);
    expect(outputs).toEqual(["start"]);
    expect(state).toEqual({ kind: "holding", since: 0 });
  });

  test("Space down without Alt does nothing", () => {
    const { outputs, state } = run([
      { type: "spaceDown", altHeld: false, time: 0 },
      { type: "spaceUp", time: 1000 },
    ]);
    expect(outputs).toEqual([null, null]);
    expect(state).toEqual(IDLE);
  });

  test("key auto-repeat while holding is ignored", () => {
    const { outputs, state } = run([
      { type: "spaceDown", altHeld: true, time: 0 },
      { type: "spaceDown", altHeld: true, time: 500 },
      { type: "spaceDown", altHeld: true, time: 530 },
      { type: "spaceUp", time: 1000 },
    ]);
    expect(outputs).toEqual(["start", null, null, "stop"]);
    expect(state).toEqual(IDLE);
  });

  test("releasing Space first stops, and the later Alt release does nothing", () => {
    const { outputs, state } = run([
      { type: "spaceDown", altHeld: true, time: 0 },
      { type: "spaceUp", time: 800 },
      { type: "altUp", time: 900 },
    ]);
    expect(outputs).toEqual(["start", "stop", null]);
    expect(state).toEqual(IDLE);
  });

  test("releasing Alt first stops, and the later Space release does nothing", () => {
    const { outputs, state } = run([
      { type: "spaceDown", altHeld: true, time: 0 },
      { type: "altUp", time: 800 },
      { type: "spaceUp", time: 900 },
    ]);
    expect(outputs).toEqual(["start", "stop", null]);
    expect(state).toEqual(IDLE);
  });

  test("a hold shorter than MIN_HOLD_MS cancels", () => {
    expect(run([{ type: "spaceDown", altHeld: true, time: 100 }, { type: "spaceUp", time: 100 + MIN_HOLD_MS - 1 }]).outputs).toEqual(["start", "cancel"]);
    expect(run([{ type: "spaceDown", altHeld: true, time: 100 }, { type: "altUp", time: 150 }]).outputs).toEqual(["start", "cancel"]);
  });

  test("a hold of exactly MIN_HOLD_MS stops", () => {
    expect(run([{ type: "spaceDown", altHeld: true, time: 0 }, { type: "spaceUp", time: MIN_HOLD_MS }]).outputs).toEqual(["start", "stop"]);
  });

  test("auto-repeat does not reset the hold start", () => {
    const { outputs } = run([
      { type: "spaceDown", altHeld: true, time: 0 },
      { type: "spaceDown", altHeld: true, time: 240 },
      { type: "spaceUp", time: 300 },
    ]);
    expect(outputs).toEqual(["start", null, "stop"]);
  });

  test("a second hold after the first works", () => {
    const { outputs } = run([
      { type: "spaceDown", altHeld: true, time: 0 },
      { type: "spaceUp", time: 1000 },
      { type: "spaceDown", altHeld: true, time: 2000 },
      { type: "altUp", time: 3000 },
    ]);
    expect(outputs).toEqual(["start", "stop", "start", "stop"]);
  });

  test("key releases while idle do nothing", () => {
    expect(run([{ type: "spaceUp", time: 0 }, { type: "altUp", time: 1 }]).outputs).toEqual([null, null]);
  });
});

describe("toggle mode", () => {
  test("a press starts and the next press stops", () => {
    const { outputs, state } = run([
      { type: "shortcutPressed", time: 0 },
      { type: "shortcutPressed", time: 2000 },
      { type: "shortcutPressed", time: 3000 },
    ]);
    expect(outputs).toEqual(["start", "stop", "start"]);
    expect(state).toEqual({ kind: "toggled-on" });
  });

  test("a quick second press still stops (no tap guard in toggle mode)", () => {
    expect(run([{ type: "shortcutPressed", time: 0 }, { type: "shortcutPressed", time: 10 }]).outputs).toEqual(["start", "stop"]);
  });

  test("key events are ignored while toggled on", () => {
    const { outputs, state } = run([{ type: "spaceUp", time: 0 }, { type: "altUp", time: 1 }, { type: "spaceDown", altHeld: true, time: 2 }], {
      kind: "toggled-on",
    });
    expect(outputs).toEqual([null, null, null]);
    expect(state).toEqual({ kind: "toggled-on" });
  });

  test("a shortcut press while holding is ignored", () => {
    expect(run([{ type: "shortcutPressed", time: 10 }], { kind: "holding", since: 0 }).outputs).toEqual([null]);
  });
});
