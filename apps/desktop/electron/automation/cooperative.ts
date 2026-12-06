import {
  type Executor,
  PAUSE_EXPIRY_MS,
  type PausedPlan,
  type PlanResult,
  type RunPlanOptions,
  resumePlan,
  type RunTaskOptions,
  runPlan,
  runTask,
  type TaskResult,
} from "@desktop-agent/agent-core";
import { type ActivityKind, type AutomationAnswer, type AutomationEvent, AutomationEventSchema, type AutomationResume, type AutomationStop } from "@desktop-agent/shared";

/**
 * Cooperative Control in the main process (Task 10, P3). Joins the pieces:
 *   reze-host monitor (activity events, INTERRUPTED latch) → this state holder → agent-core's pause signal (P2)
 *   → one held checkpoint → the renderer's Continue / Stop over validated IPC → resumePlan.
 * Rules it enforces: only main authorizes a resume (the renderer sends an id, nothing more) and only main clears the
 * host's latch; one active checkpoint at a time; Stop is terminal; a checkpoint lives in memory for 10 minutes and is
 * never resumed after expiry, a restart or a monitor recovery; uncertain steps are left to resumePlan's rules (never
 * replayed on their own). Escape keeps its own cancel signal, which agent-core lets win over a pause.
 * No Electron import, so it is tested with a fake host.
 */
export type CooperativeHost = {
  request(method: string, params?: unknown, opts?: { signal?: AbortSignal }): Promise<{ ok: boolean }>;
  onEvent(listener: (kind: ActivityKind) => void): () => void;
};

export type CooperativeDeps = {
  host: CooperativeHost;
  /** To the renderer (validated here first). */
  emit(event: AutomationEvent): void;
  now?: () => number;
  timers?: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
  /**
   * Escape for a resumed run: claims main's Escape key and returns its cancel signal; `release` gives the key back.
   * Escape stays independent of the pause and wins over it (agent-core checks the cancel signal first).
   */
  cancel?: () => { signal: AbortSignal; release(): void };
};

/** What a run needs again to resume: everything but the plan, the signals and the clock. */
type RunContext = Omit<RunPlanOptions, "plan" | "pause" | "signal" | "now">;
type Held = { checkpoint: PausedPlan; context: RunContext; timer: unknown };

const clip = (text: string) => (text.length > 200 ? `${text.slice(0, 199)}…` : text);

export class CooperativeControl {
  private held: Held | null = null;
  private running: { pause: AbortController; reason?: ActivityKind } | null = null;
  private armedApp: string | null = null;
  private readonly now: () => number;
  private readonly timers: NonNullable<CooperativeDeps["timers"]>;

  constructor(private readonly deps: CooperativeDeps) {
    this.now = deps.now ?? Date.now;
    this.timers = deps.timers ?? { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };
    // A person acting on the target (or the monitor lost) pauses the run in progress; at any other time it is ignored.
    deps.host.onEvent((kind) => {
      if (!this.running || this.running.pause.signal.aborted) return;
      this.running.reason = kind;
      this.running.pause.abort(kind);
    });
  }

  /** The id of the paused task, if any (for tests and diagnostics). */
  get pausedId(): string | null {
    return this.held?.checkpoint.state === "paused" ? this.held.checkpoint.id : null;
  }

  /** Runs a plan under Cooperative Control. A new task ends any paused one (one active checkpoint). */
  async run(options: Omit<RunPlanOptions, "pause" | "now">): Promise<PlanResult> {
    if (this.running) throw new Error("a task is already running");
    const pause = this.reserve(); // synchronously, before any await
    this.drop("A new task started, so I dropped the paused one.");
    const { plan, signal, ...context } = options;
    try {
      await this.begin();
      const result = await runPlan({ ...context, executor: this.watching(context.executor), plan, signal, pause, now: this.now });
      return this.settle(result, context, null);
    } catch (error) {
      this.abandon(); // a brain error mid-run (a re-plan) must not leave the control locked (review finding 2)
      throw error;
    }
  }

  /**
   * An open-ended task explored step by step (ReAct), watched like a plan: a person taking over STOPS it
   * ("interrupted", no checkpoint: P2's rule for exploration). Never alongside a plan; a paused plan is dropped.
   */
  async explore(options: Omit<RunTaskOptions, "pause">): Promise<TaskResult> {
    if (this.running) throw new Error("a task is already running");
    const pause = this.reserve();
    this.drop("A new task started, so I dropped the paused one.");
    try {
      await this.begin();
      const result = await runTask({ ...options, executor: this.watching(options.executor), pause });
      this.running = null;
      void this.deps.host.request("monitor.stop");
      return result;
    } catch (error) {
      this.abandon();
      throw error;
    }
  }

  /** IPC Continue: only for the paused task's id, once, and only main goes on to clear the latch. */
  async resume(request: AutomationResume): Promise<AutomationAnswer & { result?: PlanResult }> {
    const held = this.held;
    if (this.running || !held || held.checkpoint.state !== "paused" || held.checkpoint.id !== request.id) return { accepted: false };
    if (this.now() - held.checkpoint.createdAt > PAUSE_EXPIRY_MS) {
      this.expire(held);
      return { accepted: false };
    }
    // Reserve the run before any await: a second Continue arriving meanwhile is refused (found by the duplicate test).
    const pause = this.reserve();
    const escape = this.deps.cancel?.() ?? { signal: new AbortController().signal, release: () => {} };
    try {
      await this.begin(); // main resets the host's latch here: the renderer never can
      this.deps.emit(AutomationEventSchema.parse({ type: "resumed", id: held.checkpoint.id }));
      const result = await resumePlan({
        ...held.context,
        executor: this.watching(held.context.executor),
        checkpoint: held.checkpoint,
        permit: { id: request.id, ...(request.uncertain ? { uncertain: request.uncertain } : {}) },
        signal: escape.signal,
        pause,
        now: this.now,
      });
      return { accepted: true, result: this.settle(result, held.context, held) };
    } catch (error) {
      this.abandon();
      if (this.held === held) {
        held.checkpoint.state = "ended";
        this.timers.clear(held.timer);
        this.held = null;
        this.deps.emit(AutomationEventSchema.parse({ type: "ended", id: held.checkpoint.id, say: "Something went wrong with that task, so I dropped it." }));
      }
      throw error;
    } finally {
      escape.release(); // Escape goes back to other apps however the resumed run ended
    }
  }

  /** IPC Stop: terminal. The paused task is dropped and can never resume. */
  stop(request: AutomationStop): AutomationAnswer {
    const held = this.held;
    if (this.running || !held || held.checkpoint.state !== "paused" || held.checkpoint.id !== request.id) return { accepted: false };
    held.checkpoint.state = "ended";
    this.timers.clear(held.timer);
    this.held = null;
    void this.deps.host.request("monitor.stop");
    this.deps.emit(AutomationEventSchema.parse({ type: "ended", id: held.checkpoint.id, say: "Okay, I stopped that task." }));
    return { accepted: true };
  }

  /** A run ended by an exception: nothing is running any more and the monitor is disarmed (its latch reset). */
  private abandon(): void {
    this.running = null;
    void this.deps.host.request("monitor.stop");
  }

  /** Marks a run as started and returns its pause signal. Synchronous, so two requests can never both start one. */
  private reserve(): AbortSignal {
    const pause = new AbortController();
    this.running = { pause };
    return pause.signal;
  }

  /** A fresh run: disarm and reset the host's latch (main only); the monitor is then armed per step. */
  private async begin(): Promise<void> {
    await this.deps.host.request("monitor.stop");
    this.armedApp = null;
  }

  /** Arms the monitor on each step's target app before acting, and again after open_app (the app now runs). */
  private watching(executor: Executor): Executor {
    const arm = async (args: unknown) => {
      const app = (args as { app?: unknown })?.app;
      if (typeof app !== "string" || app === this.armedApp) return;
      const armed = await this.deps.host.request("monitor.watch", { app: { name: app }, clear: false });
      if (armed.ok) this.armedApp = app;
    };
    return {
      ...executor,
      ...(executor.resolve
        ? {
            resolve: async (name, args, signal) => {
              await arm(args);
              return executor.resolve!(name, args, signal);
            },
          }
        : {}),
      execute: async (name, args, signal, target) => {
        await arm(args);
        const result = await executor.execute(name, args, signal, target);
        if (name === "open_app" && result.ok) await arm(args);
        return result;
      },
    };
  }

  /** After a run: hold the checkpoint (paused) or end everything (finished, failed, cancelled, rejected, expired). */
  private settle(result: PlanResult, context: RunContext, previous: Held | null): PlanResult {
    const reason = this.running?.reason;
    this.running = null;
    if (result.stopped === "paused" && result.checkpoint) {
      const sameCheckpoint = previous && previous.checkpoint === result.checkpoint; // still waiting for a decision
      if (previous && !sameCheckpoint) this.timers.clear(previous.timer);
      const checkpoint = result.checkpoint;
      const timer = sameCheckpoint ? previous.timer : this.timers.set(() => this.held?.checkpoint === checkpoint && this.expire(this.held), PAUSE_EXPIRY_MS);
      this.held = { checkpoint, context, timer };
      this.deps.emit(AutomationEventSchema.parse(this.pausedEvent(checkpoint, context.catalog, reason ?? "app", result)));
      return result;
    }
    if (previous) this.timers.clear(previous.timer);
    this.held = null;
    void this.deps.host.request("monitor.stop");
    if (previous) this.deps.emit(AutomationEventSchema.parse({ type: "ended", id: previous.checkpoint.id, say: clip(result.say).slice(0, 500) }));
    return result;
  }

  private pausedEvent(cp: PausedPlan, catalog: RunContext["catalog"], reason: ActivityKind, result: PlanResult): AutomationEvent {
    const words = (step: { action: string; args: unknown }) => {
      const spec = catalog.find((c) => c.name === step.action);
      return clip(spec ? spec.describe(spec.args.safeParse(step.args).data ?? step.args) : step.action);
    };
    const uncertain = cp.uncertain !== undefined ? cp.steps[cp.uncertain] : undefined;
    const question = result.needsDecision ? clip(result.say) : uncertain ? clip(`Did I ${words(uncertain).replace(/^\w/, (c) => c.toLowerCase())} before you took over?`) : undefined;
    return {
      type: "paused",
      id: cp.id,
      reason,
      done: cp.done.filter((d) => d.outcome === "done").map(words).slice(-20),
      left: cp.steps.slice(cp.next).map(words).slice(0, 20),
      ...(question ? { question } : {}),
    };
  }

  private expire(held: Held | null): void {
    if (!held || this.held !== held) return;
    held.checkpoint.state = "ended";
    this.timers.clear(held.timer);
    this.held = null;
    void this.deps.host.request("monitor.stop");
    this.deps.emit(AutomationEventSchema.parse({ type: "ended", id: held.checkpoint.id, say: "That paused task expired, so I dropped it." }));
  }

  private drop(say: string): void {
    const held = this.held;
    if (!held) return;
    held.checkpoint.state = "ended";
    this.timers.clear(held.timer);
    this.held = null;
    this.deps.emit(AutomationEventSchema.parse({ type: "ended", id: held.checkpoint.id, say }));
  }
}
