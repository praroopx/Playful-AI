import { describe, expect, test } from "bun:test";
import type { ActionRequest } from "@desktop-agent/shared";
import { NOTHING_SPEAKABLE } from "../voice/engine-protocol";
import { type Brain, BrainError, type BrainEvent } from "./brain";
import { Conversation } from "./conversation";
import { type Automation, NO_KEY_REPLY, createResponder, type ReplyPart } from "./responder";

const audio = (text: string) => ({ samples: new Float32Array(text.length), sampleRate: 24_000 });

function fakeBrain(events: BrainEvent[] | (() => never)): Brain & { seen: { system: string; history: unknown[] }[] } {
  const seen: { system: string; history: unknown[] }[] = [];
  return {
    seen,
    async *stream(system, history) {
      seen.push({ system, history });
      if (typeof events === "function") events();
      else yield* events;
    },
  };
}

type Audio = { samples: Float32Array; sampleRate: number };
type SetupOptions = { configured?: boolean; speak?: (t: string) => Promise<Audio>; now?: () => number; automation?: Automation };

function setup(brain: Brain, options: SetupOptions = {}) {
  const spoken: string[] = [];
  const actions: ActionRequest[][] = [];
  const conversation = new Conversation(() => 0);
  const responder = createResponder({
    brain,
    conversation,
    configured: () => options.configured ?? true,
    speak:
      options.speak ??
      (async (text) => {
        spoken.push(text);
        return audio(text);
      }),
    onActions: (list) => actions.push(list),
    now: options.now ?? (() => 0),
    automation: options.automation,
  });
  return { responder, spoken, actions, conversation };
}

/** A speech engine whose results arrive only when the test releases them, one call at a time in order. */
function gatedSpeak() {
  const calls: { text: string; release: () => void }[] = [];
  let active = 0;
  let most = 0;
  const speak = (text: string) =>
    new Promise<Audio>((resolve) => {
      most = Math.max(most, ++active);
      calls.push({
        text,
        release: () => {
          active--;
          resolve(audio(text));
        },
      });
    });
  return { calls, speak, mostAtOnce: () => most, texts: () => calls.map((c) => c.text) };
}

/** Starts reading a reply in the background; `parts` fills as it streams. */
function consume(parts: AsyncIterable<ReplyPart>) {
  const out: ReplyPart[] = [];
  let finished = false;
  const done = (async () => {
    for await (const p of parts) out.push(p);
    finished = true;
  })();
  return { out, done, finished: () => finished };
}
const tick = () => Bun.sleep(1);
const audioLengths = (parts: ReplyPart[]) => parts.flatMap((p) => ("audio" in p ? [p.audio.samples.length] : []));

async function collect(parts: AsyncIterable<ReplyPart>) {
  const out: ReplyPart[] = [];
  for await (const p of parts) out.push(p);
  return out;
}
const answers = (parts: ReplyPart[]) => parts.flatMap((p) => ("answer" in p ? [p.answer] : []));

describe("responder", () => {
  test("speaks the answer chunk by chunk as it streams, with the caption growing alongside", async () => {
    let clock = 0;
    const brain: Brain = {
      async *stream() {
        yield { type: "text", delta: "Tokyo is the capital. It is " };
        clock = 100;
        yield { type: "text", delta: "**huge**." };
      },
    };
    const { responder, spoken, conversation } = setup(brain, { now: () => clock });
    const parts = await collect(responder.respond("capital of Japan?", new AbortController().signal));
    expect(spoken).toEqual(["Tokyo is the capital.", "It is huge."]);
    expect(answers(parts)).toEqual(["Tokyo is the capital. It is", "Tokyo is the capital. It is huge."]);
    expect(parts.filter((p) => "audio" in p)).toHaveLength(2);
    expect(conversation.messages()).toEqual([
      { role: "user", content: "capital of Japan?" },
      { role: "assistant", content: "Tokyo is the capital. It is huge." },
    ]);
  });

  test("an action request is handed on (not executed) and answered naturally and honestly", async () => {
    const request = { intent: "open app and play music", app: "Spotify", summary: "open Spotify and play jazz", sensitive: false };
    const { responder, spoken, actions } = setup(fakeBrain([{ type: "action", request }]));
    const parts = await collect(responder.respond("open spotify", new AbortController().signal));
    expect(actions).toEqual([[request]]);
    expect(answers(parts).at(-1)).toBe("I can’t open Spotify and play jazz yet, but controlling your Mac is coming soon.");
    expect(spoken).toHaveLength(1);
  });

  test("when Reze says its own words with an action, no canned line is added", async () => {
    const request = { intent: "open app", app: "Spotify", sensitive: false };
    const { responder } = setup(fakeBrain([{ type: "text", delta: "Can’t open Spotify just yet, sorry." }, { type: "action", request }]));
    const parts = await collect(responder.respond("open spotify", new AbortController().signal));
    expect(answers(parts).at(-1)).toBe("Can’t open Spotify just yet, sorry.");
  });

  test("a secret in an answer is hidden from the caption, the speech and the memory", async () => {
    const key = `gsk_${"a1B2".repeat(13)}`;
    const { responder, spoken, conversation } = setup(fakeBrain([{ type: "text", delta: `Sure, it is ${key} okay.` }]));
    const parts = await collect(responder.respond("key?", new AbortController().signal));
    expect(answers(parts).join(" ")).not.toContain(key);
    expect(spoken.join(" ")).not.toContain(key);
    expect(JSON.stringify(conversation.messages())).not.toContain(key);
    expect(answers(parts).at(-1)).toContain("[hidden]");
  });

  test("no key: the honest no-key reply, spoken once and reused, and Groq is never called", async () => {
    const brain = fakeBrain([]);
    const { responder, spoken } = setup(brain, { configured: false });
    for (let i = 0; i < 2; i++) {
      const parts = await collect(responder.respond("hello", new AbortController().signal));
      expect(answers(parts)).toEqual([NO_KEY_REPLY]);
    }
    expect(spoken).toEqual([NO_KEY_REPLY]);
    expect(brain.seen).toHaveLength(0);
  });

  test("a sentence Kokoro cannot say keeps its caption and is skipped in speech", async () => {
    const { responder } = setup(fakeBrain([{ type: "text", delta: "😀 Hello." }]), {
      speak: async () => Promise.reject(new Error(NOTHING_SPEAKABLE)),
    });
    const parts = await collect(responder.respond("hi", new AbortController().signal));
    expect(answers(parts)).toEqual(["😀 Hello."]);
    expect(parts.filter((p) => "audio" in p)).toHaveLength(0);
  });

  test("brain errors reach the caller (the session shows them); nothing half-done is remembered", async () => {
    const { responder, conversation } = setup(
      fakeBrain(() => {
        throw new BrainError("rate-limit", "Groq’s limit is reached. Try again in 12 seconds.");
      }),
    );
    await expect(collect(responder.respond("hi", new AbortController().signal))).rejects.toMatchObject({ kind: "rate-limit" });
    expect(conversation.messages()).toEqual([]);
  });

  test("after an abort nothing more is spoken or yielded", async () => {
    const controller = new AbortController();
    const spoken: string[] = [];
    const { responder } = setup(fakeBrain([{ type: "text", delta: "One. Two. Three. " }]), {
      speak: async (text) => {
        spoken.push(text);
        if (text === "One.") controller.abort();
        return audio(text);
      },
    });
    const parts = await collect(responder.respond("count", controller.signal));
    expect(spoken).toEqual(["One."]);
    expect(parts).toEqual([]); // the caption was queued but not yet read when the abort came: dropped too
  });

  test("the caption streams token by token, at most one update per 50 ms, with no markdown flicker", async () => {
    let clock = 0;
    const brain: Brain = {
      async *stream() {
        for (const [at, delta] of [[0, "**Tok"], [10, "yo** is"], [20, " big."], [70, " It has"], [80, " 14 million people."]] as const) {
          clock = at;
          yield { type: "text", delta };
        }
      },
    };
    const { responder, conversation } = setup(brain, { now: () => clock });
    const parts = await collect(responder.respond("tokyo?", new AbortController().signal));
    expect(answers(parts)).toEqual(["Tok", "Tokyo is big. It has", "Tokyo is big. It has 14 million people."]);
    expect(conversation.messages().at(-1)).toEqual({ role: "assistant", content: "Tokyo is big. It has 14 million people." });
  });

  test("reading the brain never waits for speech: chunks are spoken one at a time, in order, as each is ready", async () => {
    let clock = 0;
    let streamed = false;
    const brain: Brain = {
      async *stream() {
        for (const delta of ["One. ", "Two. ", "Three."]) {
          clock += 100;
          yield { type: "text", delta };
        }
        streamed = true;
      },
    };
    const gate = gatedSpeak();
    const { responder } = setup(brain, { speak: gate.speak, now: () => clock });
    const reply = consume(responder.respond("count", new AbortController().signal));
    await tick();
    expect(streamed).toBe(true); // the whole answer was read while Kokoro still works on the first chunk
    expect(answers(reply.out)).toEqual(["One.", "One. Two.", "One. Two. Three."]);
    expect(gate.texts()).toEqual(["One."]);
    for (let i = 0; i < 3; i++) {
      gate.calls[i].release();
      await tick();
    }
    await reply.done;
    expect(gate.texts()).toEqual(["One.", "Two.", "Three."]);
    expect(gate.mostAtOnce()).toBe(1);
    expect(audioLengths(reply.out)).toEqual([4, 4, 6]);
  });

  test("the first spoken chunk is short: a long first sentence is cut at its first clause", async () => {
    const { responder, spoken } = setup(fakeBrain([{ type: "text", delta: "A large language model, or LLM, is a program that predicts the next word." }]));
    await collect(responder.respond("llm?", new AbortController().signal));
    expect(spoken).toEqual(["A large language model, or LLM,", "is a program that predicts the next word."]);
  });

  test("an abort while a chunk is being synthesised ends the reply at once, and its audio is dropped", async () => {
    const controller = new AbortController();
    const gate = gatedSpeak();
    const { responder } = setup(fakeBrain([{ type: "text", delta: "One. Two. " }]), { speak: gate.speak });
    const reply = consume(responder.respond("count", controller.signal));
    await tick();
    controller.abort();
    await reply.done;
    gate.calls[0].release();
    await tick();
    expect(audioLengths(reply.out)).toEqual([]);
    expect(gate.texts()).toEqual(["One."]);
  });

  test("no filler: even when the answer is slow, only the answer is ever spoken (the user found the \"Hmm\" grating)", async () => {
    let release: () => void = () => {};
    const slowBrain: Brain = {
      async *stream() {
        await new Promise<void>((resolve) => (release = resolve));
        yield { type: "text", delta: "Sure." };
      },
    };
    const { responder, spoken } = setup(slowBrain);
    const reply = consume(responder.respond("q", new AbortController().signal));
    await tick();
    await Bun.sleep(800); // longer than the old filler delay
    await tick();
    release();
    await reply.done;
    expect(spoken).toEqual(["Sure."]);
  });

  test("warmSpeech loads the voice once at startup so the first reply is quick", async () => {
    const { responder, spoken } = setup(fakeBrain([]));
    await responder.warmSpeech();
    expect(spoken).toHaveLength(1);
  });
  test("a typed task gets the whole answer as text, nothing spoken", async () => {
    const { responder, spoken } = setup(fakeBrain([{ type: "text", delta: "Ten **thirty**." }]));
    expect(await responder.ask("time?", new AbortController().signal)).toEqual({ ok: true, text: "Ten thirty." });
    expect(spoken).toEqual([]);
  });

  test("a key the user types is hidden before it is sent or remembered (review L7)", async () => {
    const brain = fakeBrain([{ type: "text", delta: "Got it." }]);
    const { responder, conversation } = setup(brain);
    await responder.ask("my key is gsk_abcdEFGH1234ijklMNOP5678qrstUVWX", new AbortController().signal);
    expect(JSON.stringify(brain.seen)).not.toContain("gsk_");
    expect(JSON.stringify(conversation.messages())).not.toContain("gsk_");
  });

  test("a typed task with no key or a brain error gets a plain message", async () => {
    expect(await setup(fakeBrain([]), { configured: false }).responder.ask("x", new AbortController().signal)).toEqual({ ok: false, message: NO_KEY_REPLY });
    const failing = setup(
      fakeBrain(() => {
        throw new BrainError("offline", "I can’t reach Groq. Check your internet connection.");
      }),
    );
    expect(await failing.responder.ask("x", new AbortController().signal)).toEqual({ ok: false, message: "I can’t reach Groq. Check your internet connection." });
  });

  test("an aborted or failed question is not left in memory without its answer (review finding 7)", async () => {
    const failing = setup(
      fakeBrain(() => {
        throw new BrainError("offline", "offline");
      }),
    );
    await collect(failing.responder.respond("first", new AbortController().signal)).catch(() => {});
    expect(failing.conversation.messages()).toEqual([]);
    const ok = setup(fakeBrain([{ type: "text", delta: "Yes." }]));
    await collect(ok.responder.respond("q", new AbortController().signal));
    expect(ok.conversation.messages()).toEqual([
      { role: "user", content: "q" },
      { role: "assistant", content: "Yes." },
    ]);
  });

  test("a typed task that runs out of time says so instead of passing off a partial answer (review finding 3)", async () => {
    const controller = new AbortController();
    const { responder, conversation } = setup({
      async *stream() {
        yield { type: "text", delta: "Half an ans" };
        controller.abort(new DOMException("timed out", "TimeoutError"));
      },
    });
    expect(await responder.ask("x", controller.signal)).toEqual({ ok: false, message: "That took too long to answer. Try again." });
    expect(conversation.messages()).toEqual([]);
  });

  describe("Task 10: acting on the computer", () => {
    const executor = (log: string[]) => ({
      execute: async (name: string, args: unknown) => (log.push(`${name} ${JSON.stringify(args)}`), { ok: true as const, detail: name === "open_app" ? "Spotify is open." : `${name} done` }),
    });
    const automation = (log: string[], confirm = async () => true): Automation => ({ executor: executor(log), confirm, neverRead: ["1Password"] });
    /** A brain that answers the request with one plan (plan mode), and counts its calls. */
    const actingBrain = (plan: unknown = { steps: [{ action: "open_app", args: { app: "Spotify" } }] }) => {
      const calls: { tools: string[]; history: unknown[] }[] = [];
      const brain: Brain = {
        async *stream(_system, history, _signal, tools) {
          calls.push({ tools: (tools ?? []).map((t) => t.name), history });
          yield { type: "tool", call: { id: "c1", name: "submit_plan", args: plan } };
        },
      };
      return { brain, calls };
    };
    test("a spoken request becomes ONE plan call: the plan runs locally and the verified result is spoken and remembered", async () => {
      const log: string[] = [];
      const { brain, calls } = actingBrain();
      const { responder, spoken, conversation } = setup(brain, { automation: automation(log) });
      const parts = await collect(responder.respond("open spotify", new AbortController().signal));
      expect(log).toEqual(['open_app {"app":"Spotify"}']);
      expect(calls).toHaveLength(1); // one brain call for the whole task
      expect(calls[0]!.tools).toEqual(["submit_plan", "explore"]); // no per-step tools, no read_app
      expect(answers(parts).at(-1)).toBe("Spotify is open.");
      expect(spoken).toContain("Spotify is open.");
      expect(conversation.messages()).toEqual([
        { role: "user", content: "open spotify" },
        { role: "assistant", content: "Spotify is open." },
      ]);
    });

    test("a typed task acts the same way and returns the closing words", async () => {
      const log: string[] = [];
      const { responder } = setup(actingBrain().brain, { automation: automation(log) });
      expect(await responder.ask("open spotify", new AbortController().signal)).toEqual({ ok: true, text: "Spotify is open." });
      expect(log).toHaveLength(1);
    });

    test("while a step runs, the caption says what it is doing", async () => {
      const { responder } = setup(actingBrain().brain, { automation: automation([]) });
      const parts = await collect(responder.respond("open spotify", new AbortController().signal));
      expect(answers(parts)).toContain("Open Spotify…");
    });

    test("explore hands an open-ended task to the step-by-step loop, which may read the app", async () => {
      const log: string[] = [];
      const seen: string[][] = [];
      let turn = 0;
      const brain: Brain = {
        async *stream(_system, _history, _signal, tools) {
          seen.push((tools ?? []).map((t) => t.name));
          turn++;
          if (turn === 1) yield { type: "tool", call: { id: "e", name: "explore", args: { goal: "find the export option" } } };
          else if (turn === 2) yield { type: "tool", call: { id: "r", name: "read_app", args: { app: "Pages" } } };
          else yield { type: "text", delta: "Export is under File." };
        },
      };
      const { responder } = setup(brain, { automation: automation(log) });
      expect(await responder.ask("where is export in pages", new AbortController().signal)).toEqual({ ok: true, text: "Export is under File." });
      expect(seen[1]).toContain("read_app");
      expect(log).toEqual(['read_app {"app":"Pages"}']);
    });

    test("an invalid plan runs nothing and is re-planned at most twice", async () => {
      const log: string[] = [];
      const { brain, calls } = actingBrain({ steps: [{ action: "run_shell", args: { cmd: "id" } }] });
      const { responder } = setup(brain, { automation: automation(log) });
      const result = await responder.ask("do the thing", new AbortController().signal);
      expect(log).toEqual([]);
      expect(calls).toHaveLength(3); // the plan, then two re-plans, then it stops
      expect(result).toEqual({ ok: true, text: "I stopped: I couldn’t work out a safe way to do that." });
    });

    test("without automation the old honest reply stays: the brain gets no tools", async () => {
      const seen: (number | undefined)[] = [];
      const brain: Brain = {
        async *stream(_s, _h, _sig, tools) {
          seen.push(tools?.length);
          yield { type: "text", delta: "Hi." };
        },
      };
      await collect(setup(brain).responder.respond("hi", new AbortController().signal));
      expect(seen).toEqual([undefined]);
    });
  });
});
