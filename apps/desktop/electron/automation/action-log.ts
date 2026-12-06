import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { CATALOG, type Observation } from "@desktop-agent/agent-core";
import { redactSecrets } from "../brain/guard";

/**
 * The local action log (Task 10, decision 4): JSON Lines in userData, one file per local day, deleted after 30 days.
 * Each line says what was done, when, how it went and whether the user confirmed it. Never typed text: text-like
 * arguments are stored as their length only, and a read's detail (the app's screen text) is left out.
 * No Electron import (main passes `dir`), so it is tested with a fake fs and clock.
 */
export type ActionLogFs = {
  append(path: string, data: string): void;
  list(dir: string): string[];
  remove(path: string): void;
  mkdir(dir: string): void;
};

const nodeFs: ActionLogFs = {
  append: (path, data) => appendFileSync(path, data, { mode: 0o600 }),
  list: (dir) => readdirSync(dir),
  remove: (path) => unlinkSync(path),
  mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
};

const KEEP_DAYS = 30;
const FILE = /^actions-(\d{4}-\d{2}-\d{2})\.jsonl$/;
// What a person writes (a note's body and title, a reminder's notes, typed text) is logged as its length only.
const SECRET_ARGS = new Set(["text", "value", "password", "body", "notes", "title", "content", "message", "scene"]);
const READS = new Set(CATALOG.filter((s) => s.read).map((s) => s.name));

const clean = (s: string) => {
  const out = redactSecrets(s);
  return out.length > 200 ? `${out.slice(0, 199)}…` : out;
};
/** Local calendar day, YYYY-MM-DD. */
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Arguments as logged: strings redacted and capped; any text/value/password replaced by its length. */
const siteOf = (url: string) => {
  try {
    return new URL(url).origin;
  } catch {
    return "(not a link)";
  }
};

function scrub(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return clean(value);
  if (typeof value !== "object" || value === null) return value;
  if (depth > 4) return "…";
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrub(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [
      k,
      SECRET_ARGS.has(k.toLowerCase())
        ? { length: typeof v === "string" ? v.length : 0 }
        : k.toLowerCase() === "url" && typeof v === "string"
          ? siteOf(v) // a path or query can carry private data (final review): only the site is kept
          : scrub(v, depth + 1),
    ]),
  );
}

export function createActionLog(deps: { dir: string; now?: () => number; fs?: ActionLogFs }) {
  const now = deps.now ?? Date.now;
  const fs = deps.fs ?? nodeFs;
  let prunedOn: string | null = null;
  let ready = false;

  const prune = () => {
    const today = new Date(now());
    const cutoff = day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - KEEP_DAYS));
    prunedOn = day(today);
    let files: string[];
    try {
      files = fs.list(deps.dir);
    } catch {
      return; // no log yet
    }
    for (const name of files) {
      const m = FILE.exec(name);
      if (!m || m[1]! >= cutoff) continue;
      try {
        fs.remove(join(deps.dir, name));
      } catch {
        // gone already or locked: tried again tomorrow
      }
    }
  };

  const record = (step: Observation & { task?: string }) => {
    try {
      const at = new Date(now());
      if (prunedOn !== day(at)) prune();
      if (!ready) {
        fs.mkdir(deps.dir);
        ready = true;
      }
      const args = step.args as { app?: unknown } | null | undefined;
      const entry = {
        at: at.toISOString(),
        ...(step.task ? { task: clean(step.task) } : {}),
        action: clean(step.action),
        outcome: step.outcome,
        ...(step.confirmed === undefined ? {} : { confirmed: step.confirmed }),
        ...(typeof args?.app === "string" ? { app: clean(args.app) } : {}),
        ...(step.target ? { target: clean(step.target.name) } : {}),
        args: scrub(step.args),
        // A finished read's detail is the app's screen text: never logged.
        ...(step.detail && !(READS.has(step.action) && step.outcome === "done") ? { detail: clean(step.detail) } : {}),
      };
      fs.append(join(deps.dir, `actions-${day(at)}.jsonl`), `${JSON.stringify(entry)}\n`);
    } catch (error) {
      // The log must never stop a task.
      console.error("action log:", error instanceof Error ? error.message : error);
    }
  };

  prune();
  return { record, prune };
}
