import type { ActionSpec } from "./catalog";
import { type Executor, type Observation, type StepContext, lowerFirst, runStep } from "./step";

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
    if (options.pause?.aborted) return end("interrupted", "You took over, so I stopped.");
    const { kind, observation, delivery } = await runStep(options, next.action, next.args);
    if (kind === "cancelled") return end("cancelled", "Stopped.");
    if (kind === "paused") {
      // Exploration is not resumable: a person taking over ends it (what was in flight is reported as uncertain).
      if (delivery !== "none") steps.push(observation);
      return end("interrupted", "You took over, so I stopped.");
    }
    steps.push(observation);
    if (kind === "declined") return end("declined", declinedSay(options.catalog, observation));
    // A denial ends exploration: the model must not keep trying other spellings or routes (security audit, R3).
    if (kind === "denied") return end("denied", `I stopped: ${observation.detail}`);
    if (kind === "done") failures = 0;
    if ((kind === "failed" || kind === "invalid") && ++failures >= MAX_FAILURES_IN_A_ROW) return end("failures", `I stopped: ${observation.detail}`);
  }
  return end("limit", `I stopped after ${maxSteps} steps without finishing.`);
}
