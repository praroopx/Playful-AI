import { appendFileSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { redactSecrets } from "../brain/guard";

/**
 * Task history (Phase A): one JSON line per finished task, in a file per local day, deleted after 30 days (the
 * action log's rule). Every string is redacted and capped. No Electron import (main passes `dir`), so it is tested
 * with a fake fs and clock. Also home to the day-file helper the usage ledger shares.
 */
export type DayFilesFs = {
  append(path: string, data: string): void;
  read(path: string): string;
  list(dir: string): string[];
  remove(path: string): void;
  mkdir(dir: string): void;
};

export const nodeDayFs: DayFilesFs = {
  append: (path, data) => appendFileSync(path, data, { mode: 0o600 }),
  read: (path) => readFileSync(path, "utf8"),
  list: (dir) => readdirSync(dir),
  remove: (path) => unlinkSync(path),
  mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
};

/** Local calendar day, YYYY-MM-DD. */
export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Redacted, then cut to `max` characters. */
export const cleanText = (s: string, max: number) => {
  const out = redactSecrets(s);
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
};
/** A token count as a non-negative integer (anything else is 0). */
export const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

/** `<prefix>-YYYY-MM-DD.jsonl` files in `dir`, deleted after `keepDays`. `append` throws; callers swallow. */
export function createDayFiles(deps: { dir: string; prefix: string; keepDays: number; now: () => number; fs: DayFilesFs }) {
  const { dir, fs } = deps;
  const pattern = new RegExp(`^${deps.prefix}-(\\d{4}-\\d{2}-\\d{2})\\.jsonl$`);
  const path = (day: string) => join(dir, `${deps.prefix}-${day}.jsonl`);
  let prunedOn: string | null = null;
  let ready = false;

  /** Days that have a file, newest first. */
  const days = (): string[] => {
    try {
      return fs
        .list(dir)
        .map((name) => pattern.exec(name)?.[1])
        .filter((d): d is string => d !== undefined)
        .sort()
        .reverse();
    } catch {
      return []; // nothing written yet
    }
  };

  const prune = () => {
    const today = new Date(deps.now());
    const cutoff = localDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - deps.keepDays));
    prunedOn = localDay(today);
    for (const day of days()) {
      if (day >= cutoff) continue;
      try {
        fs.remove(path(day));
      } catch {
        // gone already or locked: tried again tomorrow
      }
    }
  };

  const append = (entry: object) => {
    const today = localDay(new Date(deps.now()));
    if (prunedOn !== today) prune();
    if (!ready) {
      fs.mkdir(dir);
      ready = true;
    }
    fs.append(path(today), `${JSON.stringify(entry)}\n`);
  };

  /** One day's entries, oldest first; unreadable files and lines are skipped. */
  const read = (day: string): Record<string, unknown>[] => {
    let raw: string;
    try {
      raw = fs.read(path(day));
    } catch {
      return [];
    }
    const out: Record<string, unknown>[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        const value: unknown = JSON.parse(line);
        if (value !== null && typeof value === "object" && !Array.isArray(value)) out.push(value as Record<string, unknown>);
      } catch {
        // a torn last line after a crash
      }
    }
    return out;
  };

  return { append, read, days, prune };
}

export type TaskEntry = {
  at: string;
  request: string;
  via: "voice" | "typed";
  plan?: string;
  result: string;
  stopped?: string;
  tokens?: { prompt: number; completion: number };
  model?: string;
};
export type TaskRecord = Omit<TaskEntry, "at">;

const KEEP_DAYS = 30;

export function createTaskHistory(deps: { dir: string; now?: () => number; fs?: DayFilesFs }) {
  const now = deps.now ?? Date.now;
  const files = createDayFiles({ dir: deps.dir, prefix: "tasks", keepDays: KEEP_DAYS, now, fs: deps.fs ?? nodeDayFs });

  const record = (entry: TaskRecord) => {
    try {
      const line: TaskEntry = {
        at: new Date(now()).toISOString(),
        request: cleanText(entry.request, 500),
        via: entry.via === "voice" ? "voice" : "typed",
        ...(entry.plan ? { plan: cleanText(entry.plan, 1000) } : {}),
        result: cleanText(entry.result, 500),
        ...(entry.stopped ? { stopped: cleanText(entry.stopped, 500) } : {}),
        ...(entry.tokens ? { tokens: { prompt: count(entry.tokens.prompt), completion: count(entry.tokens.completion) } } : {}),
        ...(entry.model ? { model: cleanText(entry.model, 100) } : {}),
      };
      files.append(line);
    } catch (error) {
      // The history must never stop a task.
      console.error("task history:", error instanceof Error ? error.message : error);
    }
  };

  /** Newest first, across day files: `limit` defaults to 50, at most 500. */
  const list = (limit = 50): TaskEntry[] => {
    const max = Math.min(500, Math.max(1, Math.floor(limit) || 50));
    const out: TaskEntry[] = [];
    for (const day of files.days()) {
      for (const entry of files.read(day).reverse()) {
        out.push(entry as TaskEntry);
        if (out.length >= max) return out;
      }
    }
    return out;
  };

  files.prune();
  return { record, list, prune: files.prune };
}
