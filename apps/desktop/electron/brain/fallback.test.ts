import { describe, expect, test } from "bun:test";
import { type Brain, BrainError, type BrainEvent } from "./brain";
import { createFallbackBrain } from "./fallback";

const text = (delta: string): BrainEvent => ({ type: "text", delta });

function fake(name: string, behave: () => BrainEvent[] | BrainError, log: string[]): Brain {
  return {
    async *stream() {
      log.push(name);
      const out = behave();
      if (out instanceof BrainError) throw out;
      yield* out;
    },
  };
}

async function run(brain: Brain) {
  const out: BrainEvent[] = [];
  for await (const e of brain.stream("s", [], new AbortController().signal)) out.push(e);
  return out;
}

const limit = (ms?: number) => new BrainError("rate-limit", "Groq’s limit is reached. Try again in 12 seconds.", ms);

describe("fallback brain", () => {
  test("Groq answers: GLM is never called", async () => {
    const log: string[] = [];
    const brain = createFallbackBrain([
      { brain: fake("groq", () => [text("Hi.")], log), available: () => true },
      { brain: fake("glm", () => [text("Yo.")], log), available: () => true },
    ]);
    expect(await run(brain)).toEqual([text("Hi.")]);
    expect(log).toEqual(["groq"]);
  });

  test("Groq rate-limited before answering: GLM answers, and Groq is skipped until its wait is over", async () => {
    const log: string[] = [];
    let clock = 0;
    const brain = createFallbackBrain(
      [
        { brain: fake("groq", () => (clock < 12_000 ? limit(12_000) : [text("Back.")]), log), available: () => true },
        { brain: fake("glm", () => [text("Yo.")], log), available: () => true },
      ],
      () => clock,
    );
    expect(await run(brain)).toEqual([text("Yo.")]);
    clock = 5_000;
    expect(await run(brain)).toEqual([text("Yo.")]);
    clock = 12_001;
    expect(await run(brain)).toEqual([text("Back.")]);
    expect(log).toEqual(["groq", "glm", "glm", "groq"]);
  });

  test("an error after the answer started is not retried elsewhere (no repeated words)", async () => {
    const log: string[] = [];
    const brain = createFallbackBrain([
      {
        brain: {
          async *stream() {
            log.push("groq");
            yield text("Half");
            throw new BrainError("offline", "dropped");
          },
        },
        available: () => true,
      },
      { brain: fake("glm", () => [text("Yo.")], log), available: () => true },
    ]);
    await expect(run(brain)).rejects.toMatchObject({ kind: "offline" });
    expect(log).toEqual(["groq"]);
  });

  test("no backup key: Groq's own error comes through", async () => {
    const log: string[] = [];
    const brain = createFallbackBrain([
      { brain: fake("groq", () => limit(), log), available: () => true },
      { brain: fake("glm", () => [text("Yo.")], log), available: () => false },
    ]);
    await expect(run(brain)).rejects.toMatchObject({ kind: "rate-limit" });
  });

  test("only a GLM key: GLM answers", async () => {
    const log: string[] = [];
    const brain = createFallbackBrain([
      { brain: fake("groq", () => [text("Hi.")], log), available: () => false },
      { brain: fake("glm", () => [text("Yo.")], log), available: () => true },
    ]);
    expect(await run(brain)).toEqual([text("Yo.")]);
  });

  test("a wrong key or bad request is not hidden by switching", async () => {
    const log: string[] = [];
    const brain = createFallbackBrain([
      { brain: fake("groq", () => new BrainError("auth", "Groq didn’t accept the key."), log), available: () => true },
      { brain: fake("glm", () => [text("Yo.")], log), available: () => true },
    ]);
    await expect(run(brain)).rejects.toMatchObject({ kind: "auth" });
  });

  test("everyone cooling down: try them anyway rather than refuse", async () => {
    const log: string[] = [];
    const brain = createFallbackBrain([
      { brain: fake("groq", () => limit(60_000), log), available: () => true },
      { brain: fake("glm", () => limit(60_000), log), available: () => true },
    ], () => 0);
    await expect(run(brain)).rejects.toMatchObject({ kind: "rate-limit" });
    await expect(run(brain)).rejects.toMatchObject({ kind: "rate-limit" });
    expect(log).toEqual(["groq", "glm", "groq", "glm"]);
  });

  test("a stalled or failing Groq is skipped for a while too, so each turn does not wait out the timeout again (review M3)", async () => {
    const log: string[] = [];
    let clock = 0;
    const brain = createFallbackBrain(
      [
        { brain: fake("groq", () => new BrainError("timeout", "Groq took too long"), log), available: () => true },
        { brain: fake("glm", () => [text("Yo.")], log), available: () => true },
      ],
      () => clock,
    );
    await run(brain);
    clock = 10_000;
    await run(brain);
    clock = 61_000;
    await run(brain);
    expect(log).toEqual(["groq", "glm", "glm", "groq", "glm"]);
  });
});
