/**
 * `bun run eval:plan` (Task 10, R3): plan-then-execute against per-step ReAct, on the REAL Groq brain, with a fake
 * executor (nothing happens on the Mac). Counts Groq calls, the tokens Groq reports, and model latency per task.
 * Paces itself under the free tier's ~8,000 tokens a minute. Needs GROQ_API_KEY in the root .env.local.
 * `--runs <n>` repeats each task (default 2). `--only <text>` runs only tasks whose prompt contains it, `--mode plan|react`
 * only that mode, and `--trace` prints every plan and why a step failed (to see why a re-plan happened).
 * Writes bench/plan-eval-latest.json.
 */
import { BrainKeySchema } from "@desktop-agent/shared";
import { CATALOG, type ExecResult, type Executor, runPlan, runTask, validatePlan } from "@desktop-agent/agent-core";
import { SMALL_MODEL, createTieredBrain } from "../electron/brain/tiered";
import path from "node:path";
import { type Brain, BrainError, type BrainEvent, type ToolCall } from "../electron/brain/brain";
import { ACTING_PROMPT, PLAN_PROMPT } from "../electron/brain/conversation";
import { createGroqBrain } from "../electron/brain/groq";
import { PLAN_TOOL, catalogTools, createBrainPlanner, createReplanner, planTools } from "../electron/brain/planner";

const key = BrainKeySchema.safeParse(process.env.GROQ_API_KEY ?? "");
if (!key.success) {
  console.log("- skipped: no GROQ_API_KEY");
  process.exit(0);
}
const runsArg = process.argv.indexOf("--runs");
const RUNS = runsArg > 0 ? Number(process.argv[runsArg + 1]) : 2;
const flag = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const ONLY = flag("--only");
const MODE = flag("--mode");
const TRACE = process.argv.includes("--trace");
/** --tiered: Phase A's routing (gpt-oss-20b first, 120b only for a broken plan) instead of 120b alone. */
const TIERED = process.argv.includes("--tiered");

type Call = { ms: number; prompt: number; completion: number };
/** Wraps the real brain: one record per call (latency to the last event, tokens Groq reported). Paces under the rate limit. */
function counting(brain: Brain) {
  const calls: Call[] = [];
  const recent: { at: number; tokens: number }[] = [];
  async function pace() {
    for (;;) {
      const now = Date.now();
      while (recent.length && now - recent[0]!.at > 61_000) recent.shift();
      const used = recent.reduce((n, r) => n + r.tokens, 0);
      if (used + 2_500 < 7_500) return;
      await Bun.sleep(Math.max(500, 61_000 - (now - recent[0]!.at)));
    }
  }
  const wrapped: Brain = {
    async *stream(system, history, signal, tools) {
      for (let attempt = 1; ; attempt++) {
        await pace();
        const t = performance.now();
        const events: BrainEvent[] = [];
        try {
          // The call's own 60 s limit starts after pacing (a limit made before a long pacing wait would already be spent).
          for await (const e of brain.stream(system, history, AbortSignal.any([signal, AbortSignal.timeout(60_000)]), tools)) events.push(e);
        } catch (error) {
          if (error instanceof BrainError && error.kind === "rate-limit" && attempt < 4) {
            const wait = Math.min(30_000, (error.retryAfterMs ?? 20_000) + 500);
            console.log(`   (rate-limited: ${error.message} Waiting ${Math.round(wait / 1000)} s, try ${attempt + 1} of 4)`);
            await Bun.sleep(wait);
            continue;
          }
          console.log(`   (brain error: ${(error as Error).message})`);
          throw error;
        }
        const usage = events.find((e) => e.type === "usage") as { promptTokens: number; completionTokens: number } | undefined;
        const call = { ms: performance.now() - t, prompt: usage?.promptTokens ?? 0, completion: usage?.completionTokens ?? 0 };
        calls.push(call);
        recent.push({ at: Date.now(), tokens: call.prompt + call.completion });
        yield* events; // buffered: latency is the whole call, as the loop waits for it anyway
        return;
      }
    },
  };
  return { brain: wrapped, calls };
}

/** A fake executor that succeeds with realistic details; read_app returns a realistic compact app reading. */
function fakeExecutor(log: string[]): Executor {
  let front = "Finder";
  const READ = [
    "TextEdit’s controls (names for click and type_text):",
    "window \"Untitled\"",
    "  textarea \"Document\" [focused]",
    "  button \"Close\"",
    "  button \"Minimise\"",
    "  button \"Full Screen\"",
    "  menubutton \"Format\"",
  ].join("\n");
  const detail: Record<string, (a: Record<string, unknown>) => string> = {
    open_app: (a) => `${a.app} is open and in front.`,
    play_pause: (a) => `${a.app} is playing.`,
    next_track: (a) => `${a.app} skipped to the next track.`,
    set_volume: (a) => `The volume is ${a.level}%.`,
    new_note: (a) => `Created the note “${a.title}”.`,
    new_reminder: (a) => `Added the reminder “${a.title}”.`,
    read_app: () => READ,
    click: (a) => `Clicked “${(a.target as { name: string }).name}”.`,
    type_text: (a) => `Typed into ${(a.target as { name: string }).name} in ${a.app}.`,
  };
  return {
    async resolve(_name, args) {
      const a = args as { app: string; target: { name: string } };
      return { ok: true, target: { handle: "h", app: a.app, role: "AXTextArea", name: a.target.name } };
    },
    async execute(name, args): Promise<ExecResult> {
      log.push(name);
      if (name === "open_app") front = String((args as { app: string }).app);
      return { ok: true, detail: (detail[name] ?? (() => `${name} done.`))(args as Record<string, unknown>) };
    },
    async observe() {
      return { frontmostApp: front }; // the last app opened is in front
    },
  };
}

const TASKS: { prompt: string; expect: string[] }[] = [
  // R3 replaced the play/pause toggle with an explicit play (a toggle could pause music that was already playing).
  { prompt: "Open Spotify and play some music.", expect: ["open_app", "play"] },
  { prompt: "Set the volume to 30.", expect: ["set_volume"] },
  { prompt: "Make a note called Groceries that says milk, eggs and bread.", expect: ["new_note"] },
  { prompt: "Open TextEdit and type hello world into the document.", expect: ["open_app", "type_text"] },
];
const live = () => new AbortController().signal; // per-call limits are applied inside counting()
const base = (executor: Executor) => ({ catalog: CATALOG, executor, confirm: async () => true, neverRead: ["1Password"], signal: live() });

/** The T6 path: catalog tools, the brain picks every step. */
async function react(brain: Brain, prompt: string, log: string[]) {
  const chat = [{ role: "user" as const, content: prompt }];
  const tools = catalogTools(CATALOG);
  let first: ToolCall | undefined;
  let text = "";
  for await (const e of brain.stream(ACTING_PROMPT, chat, live(), tools)) {
    if (e.type === "tool") first ??= e.call;
    if (e.type === "text") text += e.delta;
  }
  if (!first) return text;
  return (await runTask({ ...base(fakeExecutor(log)), planner: createBrainPlanner({ brain, system: ACTING_PROMPT, chat, tools, first }) })).say;
}

/** R3: one plan call; re-plans only on failure. */
async function plan(brain: Brain, prompt: string, log: string[]) {
  const chat = [{ role: "user" as const, content: prompt }];
  const tools = planTools(CATALOG);
  let call: ToolCall | undefined;
  let text = "";
  for await (const e of brain.stream(PLAN_PROMPT, chat, live(), tools)) {
    if (e.type === "tool") call ??= e.call;
    if (e.type === "text") text += e.delta;
  }
  if (!call || call.name !== PLAN_TOOL) return `(no plan: ${call?.name ?? text.slice(0, 80)})`;
  if (TRACE) console.log(`      plan 1: ${JSON.stringify(call.args)}`);
  const replanner = createReplanner({ brain, system: PLAN_PROMPT, chat, tools, firstPlan: call.args });
  let n = 1;
  const replan: typeof replanner = async (...args) => {
    const next = await replanner(...args);
    if (TRACE) console.log(`      re-plan after: ${JSON.stringify(args[0]).slice(0, 600)}\n      plan ${++n}: ${JSON.stringify(next).slice(0, 600)}`);
    return next;
  };
  const result = await runPlan({ ...base(fakeExecutor(log)), plan: call.args, replan });
  return `${result.stopped}: ${result.say}`;
}

type Row = { task: string; mode: "react" | "plan"; run: number; calls: number; prompt: number; completion: number; modelMs: number; actions: string[]; correct: boolean; say: string };
const rows: Row[] = [];
/** --trace: a copy of each streamed reply is scanned for Groq's in-stream error, and only its type and code (plus the
 *  start of the model's failed output) are printed. Nothing from the request or the key is ever printed. */
const tracingFetch: typeof fetch = Object.assign(async (...args: Parameters<typeof fetch>) => {
  const response = await fetch(...args);
  if (!response.body) return response;
  const [mine, theirs] = response.body.tee();
  void (async () => {
    const text = await new Response(theirs).text();
    for (const line of text.split("\n")) {
      if (!line.startsWith("data: {") || !line.includes('"error"')) continue;
      const error = (JSON.parse(line.slice(6)) as { error?: { type?: string; code?: string; failed_generation?: string } }).error;
      console.log(`      groq error: type=${error?.type} code=${error?.code} failed_generation=${JSON.stringify(error?.failed_generation ?? "").slice(0, 400)}`);
    }
  })();
  return new Response(mine, { status: response.status, statusText: response.statusText, headers: response.headers });
}, fetch);
const groqLarge = createGroqBrain({ key: () => key.data, ...(TRACE ? { fetch: tracingFetch } : {}) });
const groq = TIERED
  ? createTieredBrain({
      small: createGroqBrain({ key: () => key.data, model: SMALL_MODEL, ...(TRACE ? { fetch: tracingFetch } : {}) }),
      large: groqLarge,
      validPlan: (plan) => validatePlan(plan, CATALOG).ok,
      log: (line) => console.log(`      ${line}`),
    })
  : groqLarge;
for (let run = 1; run <= RUNS; run++) {
  for (const task of TASKS.filter((t) => !ONLY || t.prompt.includes(ONLY))) {
    for (const mode of (["react", "plan"] as const).filter((m) => !MODE || m === MODE)) {
      console.log(`… ${mode} | ${task.prompt}`);
      const { brain, calls } = counting(groq);
      const log: string[] = [];
      let say: string;
      try {
        say = mode === "react" ? await react(brain, task.prompt, log) : await plan(brain, task.prompt, log);
      } catch (error) {
        say = `ERROR: ${(error as Error).message}`;
      }
      const row: Row = {
        task: task.prompt,
        mode,
        run,
        calls: calls.length,
        prompt: calls.reduce((n, c) => n + c.prompt, 0),
        completion: calls.reduce((n, c) => n + c.completion, 0),
        modelMs: Math.round(calls.reduce((n, c) => n + c.ms, 0)),
        actions: log.filter((a) => a !== "read_app"),
        correct: task.expect.every((a, i) => log.filter((x) => x !== "read_app")[i] === a),
        say: say.replace(/\s+/g, " ").slice(0, 120),
      };
      rows.push(row);
      console.log(
        `${mode.padEnd(5)} run ${run}  calls ${row.calls}  tokens ${String(row.prompt).padStart(5)}+${String(row.completion).padStart(4)}  model ${String(row.modelMs).padStart(5)} ms  ${row.correct ? "✓" : "✗"} ${row.actions.join(",")}  | ${task.prompt}${row.correct ? "" : `\n      → ${row.say}`}`,
      );
    }
  }
}

const sum = (mode: string, f: (r: Row) => number) => rows.filter((r) => r.mode === mode).reduce((n, r) => n + f(r), 0);
const n = (mode: string) => rows.filter((r) => r.mode === mode).length;
for (const mode of ["react", "plan"]) {
  console.log(
    `\n${mode}: ${n(mode)} tasks, avg calls ${(sum(mode, (r) => r.calls) / n(mode)).toFixed(2)}, avg tokens ${Math.round(sum(mode, (r) => r.prompt + r.completion) / n(mode))}, avg model time ${Math.round(sum(mode, (r) => r.modelMs) / n(mode))} ms, correct ${sum(mode, (r) => (r.correct ? 1 : 0))}/${n(mode)}`,
  );
}
await Bun.write(path.join(import.meta.dir, "..", "bench", "plan-eval-latest.json"), JSON.stringify({ createdAt: new Date().toISOString(), model: "groq openai/gpt-oss-120b", rows }, null, 2) + "\n");
process.exit(0);
