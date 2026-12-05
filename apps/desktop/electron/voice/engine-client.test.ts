import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { SpeechEngine, type EngineChild } from "./engine-client";
import { modelsRootFromArgv, type EngineReply, type EngineRequest } from "./engine-protocol";

class FakeChild extends EventEmitter implements EngineChild {
  sent: EngineRequest[] = [];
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
  const engine = new SpeechEngine({
    entryPath: "/app/engine.cjs",
    modelsRoot: "/models",
    timeoutMs,
    fork: (entryPath, args) => {
      forks.push({ entryPath, args });
      const child = new FakeChild();
      children.push(child);
      return child;
    },
  });
  return { engine, children, forks };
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
});
