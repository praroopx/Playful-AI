import { CATALOG, type Executor, type Observation, runPlan, runTask } from "@desktop-agent/agent-core";
import { type ActionRequest, type AskResult } from "@desktop-agent/shared";
import { NOTHING_SPEAKABLE } from "../voice/engine-protocol";
import { type Brain, BrainError, type ChatMessage, type ToolCall } from "./brain";
import type { Conversation } from "./conversation";
import { ACTING_PROMPT, PLAN_PROMPT, SYSTEM_PROMPT } from "./conversation";
import { redactSecrets } from "./guard";
import { EXPLORE_TOOL, PLAN_TOOL, catalogTools, createBrainPlanner, createReplanner, planTools } from "./planner";
import { actionFallback } from "./replies";
import { SpeechChunker, liveCaption, stripMarkdown } from "./sentences";

export const NO_KEY_REPLY = "I need a Groq key to answer.";
/** The caption is updated at most this often while the answer streams. */
const CAPTION_EVERY_MS = 50;
const NO_ANSWER = "Sorry, I don’t have an answer for that.";

type Audio = { samples: Float32Array; sampleRate: number };
/** One step of a spoken reply: the caption so far, or the audio of the next chunk. */
export type ReplyPart = { answer: string } | { audio: Audio };

export type ResponderDeps = {
  brain: Brain;
  conversation: Conversation;
  /** Whether a key is set; without one Groq is never called. */
  configured(): boolean;
  /** Text to speech (Kokoro in the speech process). */
  speak(text: string): Promise<Audio>;
  /** Structured action requests for the execution layer. Task 9 has none, so nothing runs them. */
  onActions(requests: ActionRequest[]): void;
  /** Clock in ms (default performance.now). */
  now?(): number;
  /** Task 10: how to act on this computer. Without it Reze only says honestly that it can't act yet. */
  automation?: Automation;
};

export type Automation = {
  executor: Executor;
  /** Shows what will happen and resolves true only when the user pressed Return. */
  confirm(text: string, signal: AbortSignal): Promise<boolean>;
  neverRead: readonly string[];
  /** Every executed, declined or refused step, for the action log. */
  onStep?(step: Observation): void;
  /** Cooperative Control (P3): runs plans so a person taking over pauses them. Without it plans run as in R3. */
  cooperative?: { run(options: Parameters<typeof runPlan>[0]): Promise<{ say: string }> };
};

/** Every word shown, spoken or remembered goes through here: plain text, and nothing that looks like a secret. */
const safe = (text: string) => redactSecrets(stripMarkdown(text));

/**
 * Turns a transcript into a spoken reply. The caption streams as the brain's tokens arrive; the answer is cut
 * into chunks that Kokoro speaks one at a time without ever pausing the brain's stream (no spoken filler: the
 * user found "Hmm." grating; the lavender waveform shows Reze is thinking). Also an honest line for any action it was asked to take. The brain stays provider-neutral.
 */
export function createResponder(deps: ResponderDeps) {
  const now = deps.now ?? (() => performance.now());
  // Plan mode by default (Task 10, R3): the first call offers only submit_plan and explore.
  const tools = deps.automation ? planTools(CATALOG) : undefined;
  const system = deps.automation ? PLAN_PROMPT : SYSTEM_PROMPT;

  /**
   * Runs the task the brain started with `call`; returns what to say. submit_plan → runPlan (validated whole, every
   * step resolved, judged by policy, confirmed if sensitive and verified; at most two re-plans). explore → the
   * step-by-step loop (ReAct) for open-ended tasks. `caption` hears each step as it starts.
   */
  async function act(call: ToolCall, chat: ChatMessage[], signal: AbortSignal, caption?: (text: string) => void): Promise<string> {
    const automation = deps.automation!;
    const executor: Executor = {
      ...automation.executor,
      execute(name, args, stepSignal, target) {
        const spec = CATALOG.find((s) => s.name === name);
        if (spec && caption) caption(`${spec.describe(args, target)}…`);
        return automation.executor.execute(name, args, stepSignal, target);
      },
    };
    const context = { catalog: CATALOG, executor, confirm: automation.confirm, neverRead: automation.neverRead, signal, onStep: automation.onStep };
    if (call.name === PLAN_TOOL) {
      const replan = createReplanner({ brain: deps.brain, system, chat, tools: tools!, firstPlan: call.args });
      const options = { ...context, plan: call.args, replan };
      return (await (automation.cooperative ? automation.cooperative.run(options) : runPlan(options))).say;
    }
    if (call.name === EXPLORE_TOOL) {
      const planner = createBrainPlanner({ brain: deps.brain, system: ACTING_PROMPT, chat, tools: catalogTools(CATALOG) });
      return (await runTask({ ...context, planner })).say;
    }
    return "I can’t do that yet.";
  }
  let noKeyAudio: Promise<Audio> | null = null;

  /** Speaks one chunk; text Kokoro cannot say keeps its caption and is skipped. */
  const say = async (text: string): Promise<Audio | null> => {
    try {
      return await deps.speak(text);
    } catch (error) {
      if ((error as Error).message === NOTHING_SPEAKABLE) return null;
      throw error;
    }
  };

  /** Loads the voice ahead of the first reply (Kokoro takes about a second to load). Nothing is played. */
  async function warmSpeech(): Promise<void> {
    await say("Hi.");
  }

  async function* respond(transcript: string, signal: AbortSignal): AsyncIterable<ReplyPart> {
    if (!deps.configured()) {
      yield { answer: NO_KEY_REPLY };
      noKeyAudio ??= deps.speak(NO_KEY_REPLY).catch((error: unknown) => {
        noKeyAudio = null; // try again next time
        throw error;
      });
      yield { audio: await noKeyAudio };
      return;
    }

    // Two producers (brain stream, speech queue) feed one ordered queue that this generator drains.
    const stop = new AbortController(); // the caller's abort, or the caller stopped reading
    const queue: ReplyPart[] = [];
    let wake = () => {};
    let finished = false;
    let failure = null as { error: unknown } | null; // set from a callback, so TS must not narrow it to null
    let caption = "";
    const put = (part: ReplyPart) => {
      if (stop.signal.aborted) return;
      const last = queue.at(-1);
      if ("answer" in part && last && "answer" in last) queue[queue.length - 1] = part; // the reader fell behind: newest caption wins
      else queue.push(part);
      wake();
    };
    const show = (text: string) => {
      const clean = redactSecrets(text);
      if (clean && clean !== caption) put({ answer: (caption = clean) });
    };
    const onAbort = () => {
      stop.abort();
      wake();
    };
    signal.addEventListener("abort", onAbort, { once: true });

    // One chunk at a time, in order; the brain keeps streaming meanwhile.
    let speech = Promise.resolve();
    const speak = (text: string) => {
      const clean = safe(text);
      if (!clean) return;
      speech = speech.then(async () => {
        if (stop.signal.aborted) return;
        const audio = await say(clean);
        if (audio) put({ audio });
      });
      speech.catch(() => {}); // surfaced by `await speech` below; this only keeps an abandoned chain quiet
    };

    // The question and the answer are remembered together, and only when the answer completes.
    const question = redactSecrets(transcript); // a key the user reads out or pastes is never sent or remembered
    const history = [...deps.conversation.messages(), { role: "user" as const, content: question }];
    const run = async () => {
      const chunker = new SpeechChunker();
      const actions: ActionRequest[] = [];
      const toolCalls: ToolCall[] = [];
      let raw = "";
      let shownAt = -Infinity;
      for await (const event of deps.brain.stream(system, history, stop.signal, tools)) {
        if (stop.signal.aborted) return;
        if (event.type === "tool") {
          toolCalls.push(event.call);
          continue;
        }
        if (event.type === "action") {
          actions.push(event.request);
          continue;
        }
        if (event.type !== "text") continue;
        raw += event.delta;
        for (const chunk of chunker.push(event.delta)) speak(chunk);
        if (now() - shownAt >= CAPTION_EVERY_MS) {
          shownAt = now();
          show(liveCaption(raw));
        }
      }
      for (const chunk of chunker.flush()) speak(chunk);
      if (stop.signal.aborted) return;
      let answer = safe(raw);
      if (toolCalls[0] && deps.automation) {
        const done = await act(toolCalls[0], history, stop.signal, show);
        if (stop.signal.aborted) return;
        speak(done);
        answer = [answer, safe(done)].filter(Boolean).join(" ");
      }
      if (actions.length) {
        deps.onActions(actions); // handed on, never executed here
        if (!answer) speak((answer = actionFallback(actions))); // Reze's own words win when it gave some
      }
      if (!answer) speak((answer = NO_ANSWER));
      show(answer);
      await speech;
      if (stop.signal.aborted) return;
      deps.conversation.add("user", question);
      deps.conversation.add("assistant", answer);
    };
    run().then(
      () => (finished = true),
      (error: unknown) => (failure = { error }),
    ).finally(() => wake());

    try {
      for (;;) {
        if (signal.aborted) return;
        const part = queue.shift();
        if (part) yield part;
        else if (failure) throw failure.error;
        else if (finished) return;
        else await new Promise<void>((resolve) => (wake = resolve));
      }
    } finally {
      signal.removeEventListener("abort", onAbort);
      stop.abort();
    }
  }

  /** A typed task: the whole answer as text, not spoken. */
  async function ask(task: string, signal: AbortSignal): Promise<AskResult> {
    if (!deps.configured()) return { ok: false, message: NO_KEY_REPLY };
    const question = redactSecrets(task);
    const history = [...deps.conversation.messages(), { role: "user" as const, content: question }];
    let text = "";
    const actions: ActionRequest[] = [];
    const toolCalls: ToolCall[] = [];
    try {
      for await (const event of deps.brain.stream(system, history, signal, tools)) {
        if (event.type === "action") actions.push(event.request);
        else if (event.type === "tool") toolCalls.push(event.call);
        else if (event.type === "text") text += event.delta;
      }
      if (toolCalls[0] && deps.automation && !signal.aborted) text = [text, await act(toolCalls[0], history, signal)].filter(Boolean).join(" ");
    } catch (error) {
      return { ok: false, message: error instanceof BrainError ? error.message : "Answers hit a snag. Try again." };
    }
    // The brain stops quietly on abort; for a typed task that means the time limit ran out.
    if (signal.aborted) return { ok: false, message: "That took too long to answer. Try again." };
    if (actions.length) deps.onActions(actions);
    const answer = safe(text) || (actions.length ? actionFallback(actions) : "") || NO_ANSWER;
    deps.conversation.add("user", question);
    deps.conversation.add("assistant", answer);
    return { ok: true, text: answer };
  }

  return { respond, ask, warmSpeech };
}
