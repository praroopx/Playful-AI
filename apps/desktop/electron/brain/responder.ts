import { type ActionRequest, type AskResult } from "@desktop-agent/shared";
import { NOTHING_SPEAKABLE } from "../voice/engine-protocol";
import { type Brain, BrainError } from "./brain";
import type { Conversation } from "./conversation";
import { SYSTEM_PROMPT } from "./conversation";
import { redactSecrets } from "./guard";
import { actionFallback } from "./replies";
import { SpeechChunker, liveCaption, stripMarkdown } from "./sentences";

export const NO_KEY_REPLY = "I need a Groq key to answer. Add one in the panel.";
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
      let raw = "";
      let shownAt = -Infinity;
      for await (const event of deps.brain.stream(SYSTEM_PROMPT, history, stop.signal)) {
        if (stop.signal.aborted) return;
        if (event.type === "action") {
          actions.push(event.request);
          continue;
        }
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
    try {
      for await (const event of deps.brain.stream(SYSTEM_PROMPT, history, signal)) {
        if (event.type === "action") actions.push(event.request);
        else text += event.delta;
      }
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
