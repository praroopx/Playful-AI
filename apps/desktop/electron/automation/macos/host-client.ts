import { type ActivityKind, ActivityKindSchema } from "@desktop-agent/shared";
import { z } from "@desktop-agent/shared/zod";
import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

/**
 * Main-process side of reze-host (Task 10, R2): one persistent native process, JSON lines over stdio.
 * Every request has an id and a deadline. Aborting a request sends `cancel` and then WAITS for the host to say the
 * work has stopped; a host that does not answer within the grace period is killed, and the request settles only
 * after the process has exited. A crash fails what was pending; the next request starts a fresh host.
 */
export type HostFailure = { code: string; message: string; retry: "safe" | "unsafe" };
export type HostResult<T> = { ok: true; result: T } | { ok: false; error: HostFailure };
export type HostInfo = { pid: number; version: string; axTrusted: boolean };

type Pending = { resolve: (r: HostResult<unknown>) => void; timer: ReturnType<typeof setTimeout>; abort?: () => void };

export type HostClientOptions = {
  binary: string;
  /** Extra environment for the host (tests only). API keys are never passed on. */
  env?: Record<string, string>;
  /** Default deadline per request; the host enforces it, the client backs it up after `graceMs`. */
  timeoutMs?: number;
  /** How long a host may take to confirm a cancel or a deadline before it is killed. */
  graceMs?: number;
  /** How long to wait for the "ready" event. */
  startTimeoutMs?: number;
  now?: () => number;
};

/** reze-host's activity line: exactly these keys (P1 privacy contract). Anything else is treated as the monitor lost. */
const ActivityLineSchema = z.strictObject({ event: z.literal("activity"), kind: ActivityKindSchema.exclude(["monitor-lost"]), at: z.number().int().nonnegative() });

const CRASH_WINDOW_MS = 60_000;
const CRASH_LIMIT = 3;
const fail = (code: string, message: string, retry: "safe" | "unsafe" = "unsafe"): HostResult<never> => ({ ok: false, error: { code, message, retry } });

export class HostClient {
  private child: ChildProcess | null = null;
  private starting: Promise<HostInfo> | null = null;
  private exited: Promise<void> = Promise.resolve();
  private info: HostInfo | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly activity = new Set<(kind: ActivityKind) => void>();
  private crashes: number[] = [];
  private pausedUntil = 0;
  private stopping = false;
  private readonly timeoutMs: number;
  private readonly graceMs: number;
  private readonly startTimeoutMs: number;
  private readonly now: () => number;

  constructor(private readonly options: HostClientOptions) {
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.graceMs = options.graceMs ?? 1_000;
    this.startTimeoutMs = options.startTimeoutMs ?? 5_000;
    this.now = options.now ?? Date.now;
  }

  /**
   * Cooperative Control: `listener` hears each activity kind the host's monitor reports. A malformed activity line
   * or the host exiting unexpectedly is reported as "monitor-lost" (the safe direction: a running task pauses).
   */
  onEvent(listener: (kind: ActivityKind) => void): () => void {
    this.activity.add(listener);
    return () => this.activity.delete(listener);
  }

  private emit(kind: ActivityKind): void {
    for (const listener of [...this.activity]) listener(kind);
  }

  /** The running host's pid, version and Accessibility trust, or null when not running. */
  get current(): HostInfo | null {
    return this.info;
  }

  /** Starts the host if needed and waits for its ready event. */
  start(): Promise<HostInfo> {
    if (this.info && this.child) return Promise.resolve(this.info);
    if (this.starting) return this.starting;
    if (this.now() < this.pausedUntil) return Promise.reject(new Error("reze-host keeps crashing; paused for a minute"));
    this.stopping = false;
    const child = spawn(this.options.binary, [], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.endsWith("_API_KEY"))), ...this.options.env } as NodeJS.ProcessEnv,
    });
    this.child = child;
    this.exited = new Promise((resolve) => child.once("exit", () => resolve()));
    child.stdin?.on("error", () => {}); // a dead host must not crash the app with EPIPE
    child.stderr?.on("data", () => {}); // drained; Swift writes crash reports here
    this.starting = new Promise<HostInfo>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error("reze-host did not start in time"));
        void this.kill();
      }, this.startTimeoutMs);
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      createInterface({ input: child.stdout! }).on("line", (line) => {
        let message: { event?: string; id?: unknown; ok?: unknown; result?: unknown; error?: HostFailure; pid?: number; version?: string; axTrusted?: boolean };
        try {
          message = JSON.parse(line);
        } catch {
          return; // not ours: ignore
        }
        if (message.event === "activity") {
          const parsed = ActivityLineSchema.safeParse(message);
          this.emit(parsed.success ? parsed.data.kind : "monitor-lost");
          return;
        }
        if (message.event === "ready") {
          clearTimeout(timer);
          this.info = { pid: Number(message.pid), version: String(message.version), axTrusted: message.axTrusted === true };
          resolve(this.info);
          return;
        }
        if (typeof message.id !== "number") return;
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.settle(message.id, message.ok === true ? { ok: true, result: message.result } : { ok: false, error: normalise(message.error) });
      });
    }).finally(() => (this.starting = null));
    child.once("exit", () => this.onExit(child));
    return this.starting;
  }

  /**
   * Sends one request. Resolves with the host's answer, never rejects. With `signal` aborted, the result is the
   * host's own final answer for the request: CANCELLED when it stopped, or its real result if it had already finished.
   */
  async request<T = Record<string, unknown>>(method: string, params?: unknown, opts: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<HostResult<T>> {
    if (opts.signal?.aborted) return fail("CANCELLED", "Stopped.", "safe");
    try {
      await this.start();
    } catch (error) {
      return fail("HOST_UNAVAILABLE", (error as Error).message);
    }
    const id = this.nextId++;
    const timeoutMs = opts.timeoutMs ?? this.timeoutMs;
    return new Promise<HostResult<T>>((resolve) => {
      const onAbort = () => this.cancel(id);
      const timer = setTimeout(() => void this.unresponsive(id, "HOST_UNRESPONSIVE", "reze-host did not answer in time; restarted."), timeoutMs + this.graceMs);
      this.pending.set(id, {
        resolve: (r) => {
          opts.signal?.removeEventListener("abort", onAbort);
          resolve(r as HostResult<T>);
        },
        timer,
      });
      opts.signal?.addEventListener("abort", onAbort, { once: true });
      this.write({ id, method, ...(params === undefined ? {} : { params }), timeoutMs });
    });
  }

  /** Stops the host (stdin closes, it exits; killed if it lingers) and fails anything pending. */
  async stop(): Promise<void> {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    child.stdin?.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), this.graceMs);
    await this.exited;
    clearTimeout(timer);
  }

  private write(message: object): void {
    this.child?.stdin?.write(JSON.stringify(message) + "\n");
  }

  private settle(id: number, result: HostResult<unknown>): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(id);
    pending.resolve(result);
  }

  /** Asks the host to stop request `id`, then gives it `graceMs` to confirm before killing it. */
  private cancel(id: number): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    this.write({ id: this.nextId++, method: "cancel", params: { target: id } });
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => void this.unresponsive(id, "CANCELLED", "Stopped (the host had to be restarted)."), this.graceMs);
  }

  /** The host ignored a deadline or a cancel: kill it, and answer only once the process is gone. */
  private async unresponsive(id: number, code: string, message: string): Promise<void> {
    if (!this.pending.has(id)) return;
    const pending = this.pending.get(id)!;
    this.pending.delete(id); // answered below, after the exit
    await this.kill();
    pending.resolve(fail(code, message));
  }

  private async kill(): Promise<void> {
    const child = this.child;
    if (!child) return;
    child.kill("SIGKILL");
    await this.exited;
  }

  private onExit(child: ChildProcess): void {
    if (this.child !== child) return;
    this.child = null;
    this.info = null;
    for (const id of [...this.pending.keys()]) this.settle(id, fail("HOST_CRASHED", "reze-host stopped unexpectedly; it restarts on the next request."));
    if (this.stopping) return;
    this.emit("monitor-lost"); // a restarted host is NOT armed and its latch is gone: a running task must pause
    const now = this.now();
    this.crashes = [...this.crashes.filter((t) => now - t < CRASH_WINDOW_MS), now];
    if (this.crashes.length >= CRASH_LIMIT) {
      this.pausedUntil = now + CRASH_WINDOW_MS;
      this.crashes = [];
    }
  }
}

function normalise(error: HostFailure | undefined): HostFailure {
  return {
    code: typeof error?.code === "string" ? error.code : "FAILED",
    message: typeof error?.message === "string" ? error.message : "reze-host failed.",
    retry: error?.retry === "safe" ? "safe" : "unsafe",
  };
}
