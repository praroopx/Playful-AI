import { execFile } from "node:child_process";

export type RunResult =
  | { ok: true; stdout: string }
  | { ok: false; kind: "timeout" | "aborted" | "failed"; code: number | null; stderr: string; stdout?: string };
export type RunOptions = { timeoutMs?: number; env?: Record<string, string>; input?: string };
/** Runs a program with arguments (never through a shell). */
export type Run = (file: string, args: string[], signal: AbortSignal, options?: RunOptions) => Promise<RunResult>;

/** No API keys reach the tools Reze runs. */
const childEnv = (extra: Record<string, string> = {}) =>
  ({ ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.endsWith("_API_KEY"))), ...extra }) as NodeJS.ProcessEnv;

/** execFile with a timeout and the task's abort signal (Escape kills the step). `input` is written to stdin. */
export const runCommand: Run = (file, args, signal, { timeoutMs = 10_000, env, input } = {}) =>
  new Promise((resolve) => {
    const child = execFile(file, args, { signal, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, env: childEnv(env) }, (error, stdout, stderr) => {
      if (!error) return resolve({ ok: true, stdout: String(stdout).trim() });
      const kind = signal.aborted ? "aborted" : error.killed ? "timeout" : "failed";
      resolve({ ok: false, kind, code: typeof error.code === "number" ? error.code : null, stderr: String(stderr).trim(), stdout: String(stdout).trim() });
    });
    child.stdin?.on("error", () => {}); // a child that exits early must not crash us with EPIPE
    child.stdin?.end(input ?? "");
  });
