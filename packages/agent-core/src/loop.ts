import type { ActionSpec } from "./catalog";
import { onNeverRead } from "./policy";
import { type Executor, type Observation, type StepContext, lowerFirst, runStep, sorry } from "./step";

export type { ExecFailure, ExecResult, Executor, Observation } from "./step";

/** ReAct: what the model wants next, one step at a time (open-ended exploration only; plans are the default). */
export type NextStep = { type: "act"; action: string; args: unknown } | { type: "finish"; say: string };
export type Planner = { next(history: Observation[], signal: AbortSignal): Promise<NextStep> };

export type TaskResult = {
  /** Always says what happened, for the caption and speech. */
  say: string;
  /**
   * paused: a person took over a plan (resumePlan continues it). interrupted: they took over an exploration, which
   * stops instead. rejected / expired: a resume that was refused.
   */
  stopped: "finished" | "declined" | "denied" | "failures" | "failed" | "limit" | "cancelled" | "paused" | "interrupted" | "rejected" | "expired";
  steps: Observation[];
};

export type RunTaskOptions = Omit<StepContext, "catalog"> & {
  catalog: readonly ActionSpec<any>[];
  planner: Planner;
  executor: Executor;
  maxSteps?: number;
};

const MAX_FAILURES_IN_A_ROW = 2;

/** The user's "no" in words: "Okay, I didn’t click “Send” in Mail." */
export function declinedSay(catalog: readonly ActionSpec<any>[], step: Observation): string {
  const spec = catalog.find((s) => s.name === step.action);
  const target = step.target ? { handle: "", app: "", ...step.target } : undefined;
  return spec ? `Okay, I didn’t ${lowerFirst(spec.describe(step.args, target))}.` : "Okay, I stopped.";
}

/**
 * ReAct, kept for genuinely open-ended exploration: the model chooses every step after seeing the last one. Every
 * step still goes through runStep (resolve, policy on the real target, confirm, verify). Stops on the user's "no",
 * on a policy denial, on two failed or invalid steps in a row, at the step limit, or on Escape (the abort signal).
 */
export async function runTask(options: RunTaskOptions): Promise<TaskResult> {
  const { planner, signal, maxSteps = 8 } = options;
  const steps: Observation[] = [];
  const end = (stopped: TaskResult["stopped"], say: string): TaskResult => ({ stopped, say, steps });
  let failures = 0;

  for (let turn = 0; turn < maxSteps; turn++) {
    if (signal.aborted) return end("cancelled", "Stopped.");
    const next = await planner.next(steps, signal);
    if (signal.aborted) return end("cancelled", "Stopped.");
    if (next.type === "finish") return end("finished", next.say);
    if (options.pause?.aborted) return end("interrupted", "You took over, so I’ll leave it to you.");
    // The real app name first ("Brave" → "Brave Browser"), so the policy in runStep judges the app that will be used.
    const spoken = (next.args as { app?: unknown })?.app;
    const real = typeof spoken === "string" && options.executor.appName ? await options.executor.appName(spoken, signal).catch(() => null) : null;
    // A listed name is never remapped (final review): the policy below then refuses it, and the refusal is logged.
    const listed = typeof spoken === "string" && onNeverRead(spoken, options.neverRead) !== undefined;
    const args = real && !listed ? { ...(next.args as Record<string, unknown>), app: real } : next.args;
    // The same app-level step it just did is not done again (first real run: the volume was set twice).
    const last = steps.at(-1);
    const spec = options.catalog.find((s) => s.name === next.action);
    if (last?.outcome === "done" && spec && !spec.targeted && !spec.read && last.action === next.action) {
      const same = (a: unknown) => JSON.stringify(spec.args.safeParse(a).data ?? a);
      if (same(last.args) === same(args)) return end("finished", last.detail || "Done.");
    }
    const { kind, observation, delivery } = await runStep(options, next.action, args);
    if (kind === "cancelled") return end("cancelled", "Stopped.");
    if (kind === "paused") {
      // Exploration is not resumable: a person taking over ends it (what was in flight is reported as uncertain).
      if (delivery !== "none") steps.push(observation);
      return end("interrupted", "You took over, so I’ll leave it to you.");
    }
    steps.push(observation);
    if (kind === "declined") return end("declined", declinedSay(options.catalog, observation));
    // A denial ends exploration: the model must not keep trying other spellings or routes (security audit, R3).
    if (kind === "denied") return end("denied", `Sorry, I can’t do that: ${observation.detail}`);
    if (kind === "done") failures = 0;
    if ((kind === "failed" || kind === "invalid") && ++failures >= MAX_FAILURES_IN_A_ROW) {
      // An invalid step is the model's mistake ("Bad arguments (app: …)"): never read that aloud (live, 2026-12-06).
      return end("failures", kind === "invalid" ? "Sorry, I couldn’t work out how to do that." : sorry(observation.detail));
    }
  }
  return end("limit", `That was taking more than ${maxSteps} steps, so I left it there.`);
}
