import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { SpeechEngine, type EngineChild } from "./engine-client";
import { ENGINE_PAUSED, modelsRootFromArgv, type EngineReply, type EngineRequest } from "./engine-protocol";

class FakeChild extends EventEmitter implements EngineChild {
  sent: EngineRequest[] = [];
  stdout = new PassThrough();
  stderr = new PassThrough();
  killed = false;
  postMessage(message: EngineRequest) {
    this.sent.push(message);
  }
  kill() {
    this.killed = true;
    this.emit("exit", 1);
    return true;
  }
  reply(reply: EngineReply) {
    this.emit("message", reply);
  }
}

function setup(timeoutMs?: number) {
  const children: FakeChild[] = [];
  const forks: { entryPath: string; args: string[] }[] = [];
  const clock = { t: 0 };
  const engine = new SpeechEngine({
    entryPath: "/app/engine.cjs",
    modelsRoot: "/models",
    timeoutMs,
    now: () => clock.t,
    fork: (entryPath, args) => {
      forks.push({ entryPath, args });
      const child = new FakeChild();
      children.push(child);
      return child;
    },
  });
  return { engine, children, forks, clock };
}

describe("SpeechEngine", () => {
  test("forks lazily, once, passing the models root", async () => {
    const { engine, children, forks } = setup();
    expect(forks).toHaveLength(0);

    const a = engine.transcribe(new Float32Array([0.1]));
    const b = engine.speak("hi");
    expect(forks).toHaveLength(1);
    expect(forks[0].entryPath).toBe("/app/engine.cjs");
    expect(modelsRootFromArgv(forks[0].args)).toBe("/models");

    const [t, s] = children[0].sent;
    children[0].reply({ id: t.id, ok: true, text: "hello" });
    children[0].reply({ id: s.id, ok: true, samples: new Float32Array(3), sampleRate: 24000 });
    expect(await a).toBe("hello");
    expect((await b).sampleRate).toBe(24000);
  });

  test("matches concurrent replies by id, whatever order they arrive in", async () => {
    const { engine, children } = setup();
    const first = engine.transcribe(new Float32Array(1));
    const second = engine.transcribe(new Float32Array(2));
    const [r1, r2] = children[0].sent;
    expect(r1.id).not.toBe(r2.id);

    children[0].reply({ id: r2.id, ok: true, text: "second" });
    children[0].reply({ id: r1.id, ok: true, text: "first" });
    expect(await first).toBe("first");
    expect(await second).toBe("second");
  });

  test("sends the request payload", () => {
    const { engine, children } = setup();
    const samples = new Float32Array([0.5, -0.5]);
    void engine.transcribe(samples);
    void engine.speak("Hello there");
    expect(children[0].sent[0]).toMatchObject({ type: "transcribe", samples });
    expect(children[0].sent[1]).toMatchObject({ type: "speak", text: "Hello there" });
  });

  test("an error reply rejects with the engine's message", async () => {
    const { engine, children } = setup();
    const p = engine.speak("x");
    children[0].reply({ id: children[0].sent[0].id, ok: false, error: "models missing" });
    await expect(p).rejects.toThrow("models missing");
  });

  test("a request with no reply times out with a clear error and restarts the engine", async () => {
    const { engine, children } = setup(20);
    await expect(engine.transcribe(new Float32Array(1))).rejects.toThrow(/timed out/i);
    expect(children[0].killed).toBe(true);

    const next = engine.speak("again");
    expect(children).toHaveLength(2);
    children[1].reply({ id: children[1].sent[0].id, ok: true, samples: new Float32Array(1), sampleRate: 24000 });
    expect((await next).sampleRate).toBe(24000);
  });

  test("a crash rejects every pending request, then the next call re-forks", async () => {
    const { engine, children } = setup();
    const a = engine.transcribe(new Float32Array(1)).catch((e: Error) => e.message);
    const b = engine.speak("x").catch((e: Error) => e.message);
    children[0].emit("exit", 139);
    expect(await a).toMatch(/exited.*139/);
    expect(await b).toMatch(/exited.*139/);

    const c = engine.transcribe(new Float32Array(1));
    expect(children).toHaveLength(2);
    children[1].reply({ id: children[1].sent[0].id, ok: true, text: "back" });
    expect(await c).toBe("back");
  });

  test("dispose kills the child and rejects pending requests", async () => {
    const { engine, children } = setup();
    const a = engine.transcribe(new Float32Array(1));
    engine.dispose();
    expect(children[0].killed).toBe(true);
    await expect(a).rejects.toThrow();
  });

  test("warm asks the engine to load and resolves on a bare ok", async () => {
    const { engine, children } = setup();
    const p = engine.warm();
    expect(children[0].sent[0]).toMatchObject({ type: "warm" });
    children[0].reply({ id: children[0].sent[0].id, ok: true });
    expect(await p).toBeUndefined();
  });

  /** Forks a child at `at` seconds and crashes it. */
  function crashAt(s: ReturnType<typeof setup>, at: number) {
    s.clock.t = at * 1000;
    void s.engine.warm().catch(() => {});
    s.children.at(-1)!.emit("exit", 139);
  }

  test("three crashes within 60 s pause the engine for 60 s, then it forks again", async () => {
    const s = setup();
    crashAt(s, 0);
    crashAt(s, 10);
    crashAt(s, 20);
    expect(s.children).toHaveLength(3);

    s.clock.t = 79_000;
    await expect(s.engine.transcribe(new Float32Array(1))).rejects.toThrow(ENGINE_PAUSED);
    expect(s.children).toHaveLength(3);

    s.clock.t = 81_000;
    void s.engine.warm();
    expect(s.children).toHaveLength(4);
  });

  test("crashes spread over more than 60 s do not pause", () => {
    const s = setup();
    crashAt(s, 0);
    crashAt(s, 1);
    crashAt(s, 62);
    void s.engine.warm();
    expect(s.children).toHaveLength(4);
  });

  test("timeouts and dispose are not crashes", async () => {
    const s = setup(5);
    for (let i = 0; i < 3; i++) await s.engine.warm().catch(() => {});
    s.engine.dispose();
    void s.engine.warm().catch(() => {});
    s.engine.dispose();
    void s.engine.warm().catch(() => {});
    expect(s.children).toHaveLength(5);
  });

  describe("utility process output", () => {
    const log = spyOn(console, "log").mockImplementation(() => {});
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    afterEach(() => {
      log.mockClear();
      warn.mockClear();
    });

    test("stdout lines go to console.log, stderr lines to console.warn, prefixed", async () => {
      const { engine, children } = setup();
      void engine.warm();
      children[0].stdout.write("loaded\npart");
      children[0].stdout.end("ial\n");
      children[0].stderr.end("OOV word skipped\n");
      await Bun.sleep(5);
      expect(log.mock.calls).toEqual([["[speech] loaded"], ["[speech] partial"]]);
      expect(warn.mock.calls).toEqual([["[speech] OOV word skipped"]]);
    });
  });
});
