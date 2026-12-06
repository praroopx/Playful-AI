import { z } from "@desktop-agent/shared/zod";
import type { ActionSpec } from "./catalog";
import { type TaskResult, declinedSay } from "./loop";
import { appKey, onNeverRead } from "./policy";
import { SKILLBOOK, type Skill, expandSkill, skillKey } from "./skills";
import { type Observation, type StepContext, lowerFirst, runStep, sorry } from "./step";

/** The most steps one plan may have. */
export const MAX_PLAN_STEPS = 8;
/** How many times a failed plan may be replaced. */
export const MAX_REPLANS = 2;

/**
 * A whole task as one typed plan (Task 10, R3): the brain returns it in one call. Each step names a catalog
 * action and its arguments; UI steps name controls with selectors, never snapshot refs. An optional expectation
 * is checked after the step (which app should be in front).
 */
export const PlanSchema = z.strictObject({
  steps: z
    .array(
      z.strictObject({
        action: z.string().trim().min(1).max(64),
        args: z.record(z.string(), z.unknown()).default({}),
        // An empty expectation ({}), as gpt-oss sends it (R3 live), is no expectation.
        expect: z.preprocess(
          (v) => (v !== null && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0 ? undefined : v),
          z.strictObject({ frontmostApp: z.string().trim().min(1).max(100) }).optional(),
        ),
      }),
    )
    .min(1)
    .max(MAX_PLAN_STEPS),
});
export type PlanStep = z.output<typeof PlanSchema>["steps"][number];

/**
 * The whole plan is checked before anything runs: shape, every action in the catalog, every argument against
 * its action's schema. Reads (read_app) are for exploration, not plans: their screen text must not end up spoken
 * or sent back as a result.
 */
export function validatePlan(raw: unknown, catalog: readonly ActionSpec<any>[], skills: readonly Skill[] = SKILLBOOK): { ok: true; steps: PlanStep[] } | { ok: false; problem: string } {
  // A skillbook reference ({skill, params}) becomes its recipe's plan first, then is checked like any plan.
  // Models often send null for unused fields: {skill: null, steps} is a plain plan.
  if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
    const { skill: given, params: sent, ...rest } = raw as Record<string, unknown>;
    // Empty values for unused fields ("" and {}) are the same as leaving them out (gpt-oss sends them, R3 live).
    const skill = given === null || (typeof given === "string" && given.trim() === "") ? undefined : given;
    const params = sent !== null && typeof sent === "object" && !Array.isArray(sent) && Object.keys(sent).length === 0 && skill === undefined ? undefined : sent;
    // An action name sent as a skill (gpt-oss does this, R3 live) is that one step; it is checked below like any step.
    const action = typeof skill === "string" && !skills.some((k) => skillKey(k.id) === skillKey(skill)) ? catalog.find((s) => s.name === skill) : undefined;
    if (action && !("steps" in rest)) {
      raw = { steps: [{ action: action.name, args: params ?? {} }] };
    } else if (skill !== undefined && skill !== null) {
      const expanded = expandSkill({ skill, ...(params === undefined ? {} : { params }), ...rest }, skills);
      if (!expanded.ok) return expanded;
      raw = expanded.plan;
    } else if ("skill" in raw || "params" in raw) {
      if (params !== undefined && params !== null) return { ok: false, problem: "params given without a skill." };
      raw = rest;
    }
  }
  const parsed = PlanSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problem: `The plan is malformed: ${parsed.error.issues.map((i) => `${i.path.join(".") || "plan"}: ${i.message}`).join("; ")}` };
  for (const [i, step] of parsed.data.steps.entries()) {
    const spec = catalog.find((s) => s.name === step.action);
    if (!spec) return { ok: false, problem: `Step ${i + 1}: there is no action called ${step.action}.` };
    if (spec.read) return { ok: false, problem: `Step ${i + 1}: ${step.action} is for exploring, not for plans.` };
    const args = spec.args.safeParse(step.args);
    if (!args.success) return { ok: false, problem: `Step ${i + 1} (${step.action}): ${args.error.issues.map((x) => `${x.path.join(".") || "args"}: ${x.message}`).join("; ")}` };
  }
  // The same app-level step twice in a row is one step (first real run: the volume was set twice). Targeted steps
  // (clicks, typing) may repeat on purpose, so they are kept.
  const steps = parsed.data.steps.filter((step, i, all) => {
    const prev = all[i - 1];
    const spec = catalog.find((s) => s.name === step.action)!;
    return !prev || spec.targeted || prev.action !== step.action || JSON.stringify(spec.args.parse(prev.args)) !== JSON.stringify(spec.args.parse(step.args));
  });
  return { ok: true, steps };
}

/** What a re-plan is told: what already ran, and what went wrong (no screen text beyond control names). */
export type ReplanContext = { done: Observation[]; failure: string; attempt: number; previousPlan?: { steps: PlanStep[] } };
/** Asks the brain for a replacement plan; null means it gave up (or answered in words instead). */
export type Replan = (context: ReplanContext, signal: AbortSignal) => Promise<unknown | null>;

export type RunPlanOptions = StepContext & { plan: unknown; replan?: Replan; maxReplans?: number; skills?: readonly Skill[]; now?: () => number };
export type PlanResult = TaskResult & {
  replans: number;
  /** Set when stopped is "paused": what resumePlan needs. */
  checkpoint?: PausedPlan;
  /** The uncertain step needs the user's "happened" or "redo" before it can resume. */
  needsDecision?: true;
};

/**
 * Before the first step of a validated plan: Never-read apps are refused, every action must exist on this
 * executor's platform (eligibility), and every app the plan names must be installed (prerequisites). All derived
 * from the steps, so raw plans and skills are checked alike. Unmet prerequisites stop the task: re-planning
 * cannot install an app.
 */
async function preflight(steps: PlanStep[], options: Omit<RunPlanOptions, "plan">): Promise<{ stopped: "denied" | "failed"; spoken: string } | null> {
  const { catalog, executor, neverRead, signal } = options;
  // People say "Brave", the app is "Brave Browser" (live, 2026-12-06): use the real name in the steps and their
  // expectations, BEFORE the Never-read check below, so a nickname can never dodge it.
  if (executor.appName) {
    const spoken = [...new Set(steps.map((s) => s.args.app).filter((a): a is string => typeof a === "string"))];
    // The spoken name is checked too (final review): a listed name must not slip through by mapping elsewhere.
    for (const name of spoken) {
      const blocked = onNeverRead(name, neverRead);
      if (blocked) return { stopped: "denied", spoken: `${blocked} is on the Never read list.` };
    }
    for (const name of spoken) {
      const real = await executor.appName(name, signal).catch(() => null);
      if (!real || appKey(real) === appKey(name)) continue;
      for (const s of steps) {
        if (s.args.app === name) s.args.app = real;
        if (s.expect?.frontmostApp && appKey(s.expect.frontmostApp) === appKey(name)) s.expect.frontmostApp = real;
      }
    }
  }
  const apps = [...new Set(steps.map((s) => s.args.app).filter((a): a is string => typeof a === "string").map((a) => a.trim()))];
  for (const app of apps) {
    const blocked = onNeverRead(app, neverRead);
    if (blocked) return { stopped: "denied", spoken: `${blocked} is on the Never read list.` };
  }
  if (executor.platform) {
    const unsupported = steps.find((s) => catalog.find((c) => c.name === s.action)?.platforms?.includes(executor.platform!) === false);
    if (unsupported) return { stopped: "failed", spoken: "That isn’t available on this computer yet." };
  }
  for (const app of apps) {
    const found = executor.check ? await executor.check({ app }, signal) : { ok: true as const };
    if (!found.ok) return { stopped: "failed", spoken: found.message };
  }
  return null;
}

function failureText(step: Observation): string {
  const near = step.candidates?.length ? ` Controls nearby: ${step.candidates.slice(0, 10).join(", ")}.` : "";
  return `${step.action} ${JSON.stringify(step.args)} ${step.outcome}: ${step.detail}${near}`;
}

/** A paused plan expires after this long (decision D3): resuming later is refused and the plan is dropped. */
export const PAUSE_EXPIRY_MS = 10 * 60_000;

/**
 * Cooperative Control (P2): a plan paused because a person took over. Kept in memory only (never written to disk).
 * Single use: one explicit resume with this id, then it is ended. `uncertain` is the index of a step that was in
 * flight when the person took over and whose outcome is unknown: it is never replayed without a check or a decision.
 */
export type PausedPlan = {
  readonly id: string;
  readonly createdAt: number;
  readonly steps: PlanStep[];
  readonly next: number;
  readonly done: Observation[];
  readonly uncertain?: number;
  readonly replans: number;
  /** Paused while a failure was being re-planned: the re-plan is asked again on resume. */
  readonly pendingFailure?: Pending;
  state: "paused" | "resuming" | "ended";
};
type Pending = { failure: string; spoken: string; previousPlan?: { steps: PlanStep[] } };

/** The user's explicit permission to continue. For an uncertain step: "happened" (skip it) or "redo" (do it again, confirmed). */
export type ResumePermit = { id: string; uncertain?: "happened" | "redo" };

/** Two steps are the same when their arguments match in the catalog's canonical form (defaults filled in). */
function sameStep(catalog: readonly ActionSpec<any>[], a: { action: string; args: unknown }, b: { action: string; args: unknown }): boolean {
  if (a.action !== b.action) return false;
  const spec = catalog.find((c) => c.name === a.action);
  const canon = (args: unknown) => JSON.stringify(spec?.args.safeParse(args).data ?? args);
  return canon(a.args) === canon(b.args);
}

type DriveInit = { raw: unknown; done: Observation[]; replans: number; startAt: number; pending?: Pending };

/**
 * The plan loop, entered at the start (runPlan) or part-way through after a pause (resumePlan). Every entry
 * re-validates the whole plan and re-runs the pre-flight on what is left; every step resolves its target fresh.
 */
async function drive(options: Omit<RunPlanOptions, "plan">, init: DriveInit): Promise<PlanResult> {
  const { catalog, executor, signal, replan, maxReplans = MAX_REPLANS, pause } = options;
  const done = init.done;
  let replans = init.replans;
  let raw = init.raw;
  let startAt = init.startAt;
  let pending = init.pending;
  const live = pause ? AbortSignal.any([signal, pause]) : signal;
  const end = (stopped: TaskResult["stopped"], say: string, checkpoint?: PausedPlan): PlanResult => ({ stopped, say, steps: done, replans, ...(checkpoint ? { checkpoint } : {}) });
  const paused = (at: { steps: PlanStep[]; next: number; uncertain?: number; pendingFailure?: Pending }) =>
    end("paused", "You took over, so I paused. Tell me when to carry on.", {
      id: crypto.randomUUID(),
      createdAt: (options.now ?? Date.now)(),
      done: [...done],
      replans,
      state: "paused",
      ...at,
    });

  for (;;) {
    let failure = pending?.failure; // for the brain: what ran and what went wrong
    let spoken = pending?.spoken ?? ""; // for the user: plain words only
    let previousPlan = pending?.previousPlan;
    pending = undefined;
    if (failure === undefined) {
      const plan = validatePlan(raw, catalog, options.skills);
      if (!plan.ok) {
        failure = plan.problem;
        spoken = "I couldn’t work out a safe way to do that.";
      } else {
        previousPlan = { steps: plan.steps };
        const remaining = plan.steps.slice(startAt);
        // Never do something twice: a create-once step already done, or ANY step whose outcome is uncertain.
        const repeat = remaining.find(
          (s) =>
            (catalog.find((c) => c.name === s.action)?.once && done.some((d) => d.outcome === "done" && sameStep(catalog, d, s))) ||
            done.some((d) => (d.outcome === "uncertain" || d.settled !== undefined) && sameStep(catalog, d, s)),
        );
        if (repeat) {
          failure = `${repeat.action} ${JSON.stringify(repeat.args)} already ran or may have; plan only what is left.`;
          spoken = "I almost did the same thing twice, so I held off.";
        }
        const blocked = failure ? null : await preflight(remaining, options);
        if (signal.aborted) return end("cancelled", "Stopped.");
        if (blocked) return end(blocked.stopped, blocked.stopped === "denied" ? `Sorry, I can’t do that: ${blocked.spoken}` : sorry(blocked.spoken));
        for (let i = startAt; !failure && i < plan.steps.length; i++) {
          if (signal.aborted) return end("cancelled", "Stopped.");
          if (pause?.aborted) return paused({ steps: plan.steps, next: i });
          const step = plan.steps[i]!;
          const { kind, observation, delivery } = await runStep(options, step.action, step.args);
          if (kind === "cancelled") return end("cancelled", "Stopped.");
          if (kind === "paused") {
            if (delivery !== "none") done.push(observation);
            return paused({ steps: plan.steps, next: delivery === "none" ? i : i + 1, ...(delivery === "uncertain" ? { uncertain: i } : {}) });
          }
          done.push(observation);
          if (kind === "denied") return end("denied", `Sorry, I can’t do that: ${observation.detail}`); // never re-planned around
          if (kind === "declined") return end("declined", declinedSay(catalog, observation));
          if (kind !== "done") {
            failure = failureText(observation);
            spoken = observation.detail;
            break;
          }
          if (step.expect?.frontmostApp) {
            // An expectation that cannot be checked fails closed (test audit, R3).
            const state = executor.observe ? await executor.observe(signal) : {};
            // Compared like the Never-read list: macOS names some apps with invisible marks ("\u200EWhatsApp").
            if (state.frontmostApp === undefined || appKey(state.frontmostApp) !== appKey(step.expect.frontmostApp)) {
              failure = `Unexpected state after ${step.action}: expected ${step.expect.frontmostApp} in front, but ${state.frontmostApp ?? "nothing"} is.`;
              spoken = `${step.expect.frontmostApp} didn’t come to the front.`;
            }
          }
        }
        if (!failure) return end("finished", done.filter((s) => s.outcome === "done").map((s) => s.detail).join(" ") || "Done.");
      }
    }
    if (signal.aborted) return end("cancelled", "Stopped.");
    const pendingHere: Pending = { failure, spoken, ...(previousPlan ? { previousPlan } : {}) };
    const nothingLeft = { steps: previousPlan?.steps ?? [], next: previousPlan?.steps.length ?? 0 };
    if (pause?.aborted) return paused({ ...nothingLeft, pendingFailure: pendingHere });
    if (!replan || replans >= maxReplans) return end("failed", sorry(spoken));
    replans++;
    raw = await replan({ done: [...done], failure, attempt: replans, ...(previousPlan ? { previousPlan } : {}) }, live);
    if (signal.aborted) return end("cancelled", "Stopped.");
    if (pause?.aborted) {
      replans--; // the interrupted re-plan is asked again on resume
      return paused({ ...nothingLeft, pendingFailure: pendingHere });
    }
    if (raw === null) return end("failed", sorry(spoken));
    startAt = 0;
  }
}

/**
 * Runs a validated plan step by step. Never blindly: every step resolves its real target, is judged by policy
 * against that target, is confirmed when sensitive, and is verified before the next one. Policy denial, the
 * user's "no" and Escape stop the task. A failure, an ambiguous or missing control, a failed verification or an
 * unexpected state stops the plan; it may be replaced at most `maxReplans` times. What Reze says at the end is
 * built from verified results, never from the model's own claims. A person taking over (`pause`) pauses it:
 * the result carries a checkpoint for resumePlan.
 */
export async function runPlan(options: RunPlanOptions): Promise<PlanResult> {
  return drive(options, { raw: options.plan, done: [], replans: 0, startAt: 0 });
}

export type ResumeOptions = Omit<RunPlanOptions, "plan"> & { checkpoint: PausedPlan; permit: ResumePermit };

/**
 * Continues a paused plan, only with the user's explicit permit, once. Before anything runs: the uncertain step is
 * settled (its effect checked; otherwise the user's "happened" or "redo" is required: it is never replayed on its
 * own), the last finished step's expectation is checked again, the whole plan is re-validated and re-checked
 * (pre-flight, policy), and every remaining step resolves its target fresh and is confirmed and verified as usual.
 */
export async function resumePlan(options: ResumeOptions): Promise<PlanResult> {
  const { checkpoint: cp, permit, catalog, executor, signal } = options;
  const now = options.now ?? Date.now;
  const result = (stopped: TaskResult["stopped"], say: string, extra: Partial<PlanResult> = {}): PlanResult => ({ stopped, say, steps: cp.done, replans: cp.replans, ...extra });
  if (cp.state !== "paused") return result("rejected", "That task isn’t paused any more.");
  if (permit.id !== cp.id) return result("rejected", "That isn’t the paused task.");
  if (now() - cp.createdAt > PAUSE_EXPIRY_MS) {
    cp.state = "ended";
    return result("expired", "That paused task expired, so I dropped it.");
  }
  cp.state = "resuming"; // single use: set before anything awaits, so a second resume is refused
  const live = options.pause ? AbortSignal.any([signal, options.pause]) : signal;
  try {
    const done = [...cp.done];
    let startAt = cp.next;
    let pending = cp.pendingFailure;
    if (cp.uncertain !== undefined) {
      const step = cp.steps[cp.uncertain]!;
      const spec = catalog.find((c) => c.name === step.action);
      const args = spec?.args.safeParse(step.args).data ?? step.args;
      let effect: "present" | "absent" | "unknown" = "unknown";
      if (spec && executor.checkEffect) {
        const found = spec.targeted && executor.resolve ? await executor.resolve(step.action, args, live) : undefined;
        effect = await executor.checkEffect(step.action, args, live, found?.ok ? found.target : undefined);
      }
      if (signal.aborted) return result("cancelled", "Stopped.");
      const at = done.findIndex((d) => d.outcome === "uncertain");
      if (effect === "present" || (effect === "unknown" && permit.uncertain === "happened")) {
        done[at] = { ...done[at]!, outcome: "done", settled: effect === "present" ? "checked" : "user", detail: effect === "present" ? "Checked after the pause: it had happened." : "You said it happened." };
      } else if (permit.uncertain === "redo") {
        done.splice(at, 1); // the user asked for it again: it runs through the whole pipeline, confirmation included
        startAt = cp.uncertain;
      } else {
        cp.state = "paused"; // not consumed: the user still has to decide
        const what = spec ? lowerFirst(spec.describe(args)) : step.action;
        return result("paused", effect === "absent" ? `It looks like I didn’t ${what}. Should I do it again?` : `Did I ${what} before you took over? Tell me it happened, or to do it again.`, {
          checkpoint: cp,
          needsDecision: true,
        });
      }
    }
    // The app may have changed while paused: the last finished step's expectation must still hold.
    const lastExpect = cp.steps.slice(0, startAt).findLast((s) => s.expect?.frontmostApp)?.expect?.frontmostApp;
    if (!pending && lastExpect) {
      const state = executor.observe ? await executor.observe(live) : {};
      if (state.frontmostApp === undefined || appKey(state.frontmostApp) !== appKey(lastExpect)) {
        pending = {
          failure: `After the pause, ${lastExpect} is no longer in front (${state.frontmostApp ?? "nothing"} is).`,
          spoken: `${lastExpect} isn’t in front any more.`,
          previousPlan: { steps: cp.steps },
        };
      }
    }
    if (signal.aborted) return result("cancelled", "Stopped.");
    return await drive(options, { raw: { steps: cp.steps }, done, replans: cp.replans, startAt, ...(pending ? { pending } : {}) });
  } finally {
    if (cp.state === "resuming") cp.state = "ended";
  }
}
