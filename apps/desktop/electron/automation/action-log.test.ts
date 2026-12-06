import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Observation } from "@desktop-agent/agent-core";
import { createActionLog } from "./action-log";

const DIR = "/logs";
function fakeFs(initial: string[] = []) {
  const files = new Map<string, string>(initial.map((n) => [join(DIR, n), ""]));
  const calls = { mkdir: 0, list: 0 };
  return {
    files,
    calls,
    fs: {
      append: (path: string, data: string) => files.set(path, (files.get(path) ?? "") + data),
      list: (dir: string) => (calls.list++, [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1))),
      remove: (path: string) => void files.delete(path),
      mkdir: () => void calls.mkdir++,
    },
  };
}
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const lines = (files: Map<string, string>, name: string) =>
  (files.get(join(DIR, name)) ?? "")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const step = (o: Partial<Observation> & Pick<Observation, "action" | "args">): Observation => ({ outcome: "done", detail: "ok", ...o });

describe("action log (R5)", () => {
  test("one JSON line per step, in a file per local day", () => {
    const f = fakeFs();
    let clock = at(2026, 12, 6, 9);
    const log = createActionLog({ dir: DIR, now: () => clock, fs: f.fs });
    log.record({ ...step({ action: "open_app", args: { app: "Mail" } }), task: "open mail" });
    log.record(step({ action: "click", args: { app: "Mail", target: { name: "Send" } }, confirmed: true, target: { role: "AXButton", name: "Send" } }));
    clock = at(2026, 12, 7, 9);
    log.record(step({ action: "set_volume", args: { level: 10 }, outcome: "failed", detail: "No." }));
    expect(lines(f.files, "actions-2026-12-06.jsonl")).toEqual([
      { at: new Date(at(2026, 12, 6, 9)).toISOString(), task: "open mail", action: "open_app", outcome: "done", app: "Mail", args: { app: "Mail" }, detail: "ok" },
      { at: new Date(at(2026, 12, 6, 9)).toISOString(), action: "click", outcome: "done", confirmed: true, app: "Mail", target: "Send", args: { app: "Mail", target: { name: "Send" } }, detail: "ok" },
    ]);
    expect(lines(f.files, "actions-2026-12-07.jsonl")).toEqual([{ at: new Date(at(2026, 12, 7, 9)).toISOString(), action: "set_volume", outcome: "failed", args: { level: 10 }, detail: "No." }]);
    expect(f.calls.mkdir).toBe(1);
  });

  test("never writes typed text: text, value and password are stored as their length only", () => {
    const f = fakeFs();
    const log = createActionLog({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    log.record(step({ action: "type_text", args: { app: "Notes", target: { name: "body" }, text: "my secret diary" }, confirmed: true }));
    log.record(step({ action: "other", args: { nested: { Value: "hunter2", password: "pw" } } }));
    const raw = f.files.get(join(DIR, "actions-2026-12-06.jsonl"))!;
    expect(raw).not.toContain("diary");
    expect(raw).not.toContain("hunter2");
    const [typed, other] = lines(f.files, "actions-2026-12-06.jsonl");
    expect(typed.args).toEqual({ app: "Notes", target: { name: "body" }, text: { length: 15 } });
    expect(other.args).toEqual({ nested: { Value: { length: 7 }, password: { length: 2 } } });
  });

  test("what a person writes in a note or reminder (body, title, notes) is stored as its length only (R5 review)", () => {
    const f = fakeFs();
    const log = createActionLog({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    log.record(step({ action: "new_note", args: { title: "Diagnosis", body: "private words" } }));
    const raw = f.files.get(join(DIR, "actions-2026-12-06.jsonl"))!;
    expect(raw).not.toContain("Diagnosis");
    expect(raw).not.toContain("private");
    expect(lines(f.files, "actions-2026-12-06.jsonl")[0].args).toEqual({ title: { length: 9 }, body: { length: 13 } });
  });

  test("every string is redacted and capped at 200 characters; a finished read's screen text is left out", () => {
    const f = fakeFs();
    const log = createActionLog({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    const key = `gsk_${"A1".repeat(15)}`;
    log.record({ ...step({ action: "open_url", args: { url: `https://x.test/?k=${key}` }, detail: "z".repeat(500) }), task: `use ${key}` });
    log.record(step({ action: "read_app", args: { app: "Mail" }, detail: "Inbox: Dear Bob, the code is 1234" }));
    log.record(step({ action: "read_app", args: { app: "Mail" }, outcome: "failed", detail: "Mail isn’t open." }));
    const raw = f.files.get(join(DIR, "actions-2026-12-06.jsonl"))!;
    expect(raw).not.toContain(key);
    expect(raw).not.toContain("Dear Bob");
    const [url, read, failedRead] = lines(f.files, "actions-2026-12-06.jsonl");
    expect(url.task).toBe("use [hidden]");
    expect(url.args.url).toBe("https://x.test" /* only the site is kept (final review) */);
    expect(url.detail).toHaveLength(200);
    expect(read.detail).toBeUndefined();
    expect(failedRead.detail).toBe("Mail isn’t open.");
  });

  test("prune deletes day files more than 30 days old, on creation and at most once a day from record", () => {
    const f = fakeFs(["actions-2026-11-05.jsonl", "actions-2026-11-06.jsonl", "actions-2026-12-01.jsonl", "notes.txt", "actions-2025-01-01.jsonl"]);
    let clock = at(2026, 12, 6, 8);
    const log = createActionLog({ dir: DIR, now: () => clock, fs: f.fs });
    expect([...f.files.keys()].map((p) => p.slice(DIR.length + 1)).sort()).toEqual(["actions-2026-11-06.jsonl", "actions-2026-12-01.jsonl", "notes.txt"]);
    expect(f.calls.list).toBe(1);
    log.record(step({ action: "play", args: {} }));
    log.record(step({ action: "play", args: {} }));
    expect(f.calls.list).toBe(1); // already pruned today
    clock = at(2026, 12, 7, 8);
    log.record(step({ action: "play", args: {} }));
    expect(f.calls.list).toBe(2);
    expect(f.files.has(join(DIR, "actions-2026-11-06.jsonl"))).toBe(false);
  });

  test("a failing disk never throws into the task", () => {
    const log = createActionLog({
      dir: DIR,
      now: () => at(2026, 12, 6),
      fs: {
        append: () => {
          throw new Error("disk full");
        },
        list: () => {
          throw new Error("ENOENT");
        },
        remove: () => {},
        mkdir: () => {},
      },
    });
    const original = console.error;
    console.error = () => {};
    try {
      expect(() => log.record(step({ action: "play", args: {} }))).not.toThrow();
    } finally {
      console.error = original;
    }
  });

  test("on a real disk (temp dir): directory 0700, file 0600", () => {
    const root = mkdtempSync(join(tmpdir(), "action-log-"));
    try {
      const dir = join(root, "automation");
      createActionLog({ dir, now: () => at(2026, 12, 6) }).record(step({ action: "play", args: {} }));
      const file = join(dir, "actions-2026-12-06.jsonl");
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(file, "utf8")).action).toBe("play");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
