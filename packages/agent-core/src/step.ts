import type { ActionSpec, Resolved } from "./catalog";
import { decide } from "./policy";

/** One step as the planner, the brain and the action log see it. */
export type Observation = {
  action: string;
  args: unknown;
  /** "uncertain": a person took over while the action was in flight and its effect is unknown (Cooperative Control). */
  outcome: "done" | "failed" | "declined" | "denied" | "invalid" | "uncertain";
  detail: string;
  /** Set only for actions that needed the user's confirmation. */
  confirmed?: boolean;
  /** The real element acted on (role and name only: no screen text beyond that). */
  target?: { role: string; name: string };
  /** When a target was not found or was ambiguous: a few nearby control names, for re-planning. */
  candidates?: string[];
  /** It was uncertain, then settled on resume ("checked": its effect was there; "user": the user said it happened). */
  settled?: "checked" | "user";
};

/** `retry: "safe"` means the executor knows nothing happened, so a read may be tried again. */
export type ExecFailure = { ok: false; code: string; message: string; retry: "safe" | "unsafe"; candidates?: string[] };
/** `verified: false` means the action ran but its effect could not be confirmed: treated as a failure. */
export type ExecResult = { ok: true; detail: string; verified?: boolean } | ExecFailure;
export type Executor = {
  /** Finds the real element for a targeted action, immediately before it runs. */
  resolve?(name: string, args: unknown, signal: AbortSignal): Promise<{ ok: true; target: Resolved } | ExecFailure>;
  execute(name: string, args: unknown, signal: AbortSignal, target?: Resolved): Promise<ExecResult>;
  /** Cheap state for expectations (which app is in front). */
  observe?(signal: AbortSignal): Promise<{ frontmostApp?: string }>;
  /**
   * After a pause, for a step whose outcome is uncertain: is its effect already there (a field reads back the text)?
   * "unknown" when it cannot be checked (a click). Never repeats the action.
   */
  checkEffect?(name: string, args: unknown, signal: AbortSignal, target?: Resolved): Promise<"present" | "absent" | "unknown">;
  /** The OS this executor drives ("darwin", "win32"): skills check they are eligible for it. */
  platform?: string;
  /** Whether a prerequisite holds (an app is installed), without launching or changing anything. */
  check?(requirement: { app: string }, signal: AbortSignal): Promise<{ ok: true } | ExecFailure>;
  /** The real name of the app a person means ("Brave" → "Brave Browser"), or null when unsure. Nothing is launched. */
  appName?(spoken: string, signal: AbortSignal): Promise<string | null>;
};

export type StepContext = {
  catalog: readonly ActionSpec<any>[];
  executor: Executor;
  /** Shows `text` and resolves true only when the user pressed Return; false on Escape, "no" or timeout. */
  confirm(text: string, signal: AbortSignal): Promise<boolean>;
  neverRead: readonly string[];
  signal: AbortSignal;
  /** Every executed, declined or refused step, for the action log. */
  onStep?(step: Observation): void;
  /**
   * Cooperative Control: aborted when a person takes over the target app. Separate from `signal` (Escape / Stop),
   * which wins when both fire. The host's INTERRUPTED error (its own latch) counts as a pause too.
   */
  pause?: AbortSignal;
};

/** After a pause, whether the interrupted action happened: no, yes (verified), or unknown. */
export type Delivery = "none" | "done" | "uncertain";
export type StepOutcome = {
  kind: "done" | "failed" | "invalid" | "denied" | "declined" | "cancelled" | "paused";
  observation: Observation;
  /** Set only when kind is "paused". */
  delivery?: Delivery;
};

/**
 * The one path every action takes, in plan mode and in ReAct alike: validate the arguments, resolve the real
 * target, decide policy on that target, confirm when needed (naming the real element), execute, verify.
 */
export async function runStep(ctx: StepContext, action: string, rawArgs: unknown): Promise<StepOutcome> {
  const { catalog, executor, signal, onStep } = ctx;
  const out = (kind: StepOutcome["kind"], observation: Observation, log = true): StepOutcome => {
    if (log && kind !== "cancelled") onStep?.(observation);
    return { kind, observation };
  };
  const spec = catalog.find((s) => s.name === action);
  if (!spec) return out("invalid", { action, args: rawArgs, outcome: "invalid", detail: `There is no action called ${action}.` }, false);
  const parsed = spec.args.safeParse(rawArgs);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join(".") || "args"}: ${i.message}`).join("; ");
    return out("invalid", { action, args: rawArgs, outcome: "invalid", detail: `Bad arguments (${detail}).` }, false);
  }
  const args = parsed.data;
  const cancelled = () => out("cancelled", { action, args, outcome: "failed", detail: "Stopped." });
  const pause = ctx.pause;
  /** Executors, resolution and confirmation see both: Escape and a person taking over both stop the work in flight. */
  const live = pause ? AbortSignal.any([signal, pause]) : signal;
  /** Escape wins; then a pause, before anything was done. */
  const halted = (): StepOutcome | null =>
    signal.aborted ? cancelled() : pause?.aborted ? { kind: "paused", delivery: "none", observation: { action, args, outcome: "failed", detail: "Paused before acting." } } : null;
  const early0 = halted();
  if (early0) return early0;

  // Policy on the model's words first: a Never-read app is refused before anything is even looked at.
  const early = decide(spec, args, ctx.neverRead);
  if (early.verdict === "deny") return out("denied", { action, args, outcome: "denied", detail: early.reason });

  let target: Resolved | undefined;
  if (spec.targeted) {
    if (!executor.resolve) return out("failed", { action, args, outcome: "failed", detail: "This computer can’t find controls by name yet." });
    const found = await executor.resolve(action, args, live);
    const stop = halted();
    if (stop) return stop;
    if (!found.ok) return out("failed", { action, args, outcome: "failed", detail: found.message, ...(found.candidates ? { candidates: found.candidates } : {}) });
    target = found.target;
  }
  const seen = target ? { target: { role: target.role, name: target.name } } : {};
  const decision = decide(spec, args, ctx.neverRead, target);
  if (decision.verdict === "deny") return out("denied", { action, args, outcome: "denied", detail: decision.reason, ...seen });
  let confirmed: boolean | undefined;
  if (decision.verdict === "confirm") {
    confirmed = await ctx.confirm(spec.describe(args, target), live);
    const stop = halted(); // a pause during the confirmation means nothing was done, whatever was answered
    if (stop) return stop;
    if (!confirmed) return out("declined", { action, args, outcome: "declined", detail: "The user said no.", confirmed, ...seen });
  }

  const before = halted(); // the last moment to stop with nothing done
  if (before) return before;
  let result = await executor.execute(action, args, live, target);
  if (!result.ok && spec.read && result.retry === "safe" && !live.aborted) result = await executor.execute(action, args, live, target);
  if (signal.aborted) return cancelled();
  const extra = { ...(confirmed === undefined ? {} : { confirmed }), ...seen };
  // A person took over during the action (our pause, or the host's own latch): did it happen?
  const interrupted = !result.ok && result.code === "INTERRUPTED";
  if (pause?.aborted || interrupted) {
    if (result.ok && result.verified !== false) {
      return { kind: "paused", delivery: "done", observation: out("done", { action, args, outcome: "done", detail: result.detail, ...extra }).observation };
    }
    if (!result.ok && (result.code === "INTERRUPTED" || result.code === "CANCELLED") && result.retry === "safe") {
      return { kind: "paused", delivery: "none", observation: { action, args, outcome: "failed", detail: "Paused before it took effect.", ...extra } };
    }
    const why = result.ok ? result.detail : result.message;
    return {
      kind: "paused",
      delivery: "uncertain",
      observation: out("failed", { action, args, outcome: "uncertain", detail: `Interrupted; it may or may not have happened (${why}).`, ...extra }).observation,
    };
  }
  if (!result.ok) return out("failed", { action, args, outcome: "failed", detail: result.message, ...extra, ...(result.candidates ? { candidates: result.candidates } : {}) });
  if (result.verified === false) return out("failed", { action, args, outcome: "failed", detail: `I couldn’t confirm it worked: ${result.detail}`, ...extra });
  return out("done", { action, args, outcome: "done", detail: result.detail, ...extra });
}

/**
 * A failure said like a person, not a log line ("Sorry, WhatsApp didn’t come to the front.", instead of "I stopped: …";
 * the user asked for it to be more conversational, 2026-12-06). A leading "The/This/It…" is lowered, names are kept.
 */
export const sorry = (text: string) => `Sorry, ${/^(The|This|That|It|There|A|An|Nothing|No|Your|Something|Some)\b/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text}`;
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
