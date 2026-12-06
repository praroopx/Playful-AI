import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTaskHistory } from "./task-history";

const DIR = "/history";
function fakeFs(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial).map(([n, d]) => [join(DIR, n), d]));
  const calls = { list: 0 };
  return {
    files,
    calls,
    fs: {
      append: (path: string, data: string) => void files.set(path, (files.get(path) ?? "") + data),
      read: (path: string) => {
        const data = files.get(path);
        if (data === undefined) throw new Error("ENOENT");
        return data;
      },
      list: (dir: string) => (calls.list++, [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1))),
      remove: (path: string) => void files.delete(path),
      mkdir: () => {},
    },
  };
}
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const names = (files: Map<string, string>) => [...files.keys()].map((p) => p.slice(DIR.length + 1)).sort();

describe("task history", () => {
  test("one JSON line per task, in a file per local day; list is newest first across files", () => {
    const f = fakeFs();
    let clock = at(2026, 12, 5, 9);
    const h = createTaskHistory({ dir: DIR, now: () => clock, fs: f.fs });
    h.record({ request: "open mail", via: "voice", result: "Mail is open." });
    h.record({ request: "play music", via: "typed", plan: "play_music", result: "Playing.", tokens: { prompt: 120, completion: 30 }, model: "openai/gpt-oss-120b" });
    clock = at(2026, 12, 6, 9);
    h.record({ request: "quit safari", via: "voice", result: "Stopped.", stopped: "user said no" });
    expect(names(f.files)).toEqual(["tasks-2026-12-05.jsonl", "tasks-2026-12-06.jsonl"]);
    const all = h.list();
    expect(all.map((e) => e.request)).toEqual(["quit safari", "play music", "open mail"]);
    expect(all[0]).toEqual({ at: new Date(at(2026, 12, 6, 9)).toISOString(), request: "quit safari", via: "voice", result: "Stopped.", stopped: "user said no" });
    expect(all[1]!.tokens).toEqual({ prompt: 120, completion: 30 });
    expect(all[1]!.model).toBe("openai/gpt-oss-120b");
    expect(all[2]!.plan).toBeUndefined();
  });

  test("list defaults to 50 and never returns more than 500", () => {
    const f = fakeFs();
    const h = createTaskHistory({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    for (let i = 0; i < 600; i++) h.record({ request: `r${i}`, via: "typed", result: "ok" });
    expect(h.list()).toHaveLength(50);
    expect(h.list()[0]!.request).toBe("r599");
    expect(h.list(3).map((e) => e.request)).toEqual(["r599", "r598", "r597"]);
    expect(h.list(10_000)).toHaveLength(500);
    expect(h.list(0)).toHaveLength(50);
  });

  test("every string is redacted and capped (request 500, plan 1000, result 500)", () => {
    const f = fakeFs();
    const h = createTaskHistory({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    const key = `gsk_${"A1".repeat(15)}`;
    h.record({ request: `use ${key} ${"r".repeat(600)}`, via: "typed", plan: "p".repeat(2000), result: `done ${key}`, stopped: `key ${key}`, model: key });
    const raw = f.files.get(join(DIR, "tasks-2026-12-06.jsonl"))!;
    expect(raw).not.toContain(key);
    const [e] = h.list();
    expect(e!.request.startsWith("use [hidden] r")).toBe(true);
    expect(e!.request).toHaveLength(500);
    expect(e!.plan).toHaveLength(1000);
    expect(e!.result).toBe("done [hidden]");
    expect(e!.stopped).toBe("key [hidden]");
    expect(e!.model).toBe("[hidden]");
  });

  test("bad token counts are stored as 0; a torn line is skipped", () => {
    const f = fakeFs({ "tasks-2026-12-06.jsonl": '{"request":"old","via":"typed","result":"ok"}\n{"reque' });
    const h = createTaskHistory({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    expect(h.list().map((e) => e.request)).toEqual(["old"]);
    h.record({ request: "x", via: "typed", result: "ok", tokens: { prompt: -5, completion: Number.NaN } });
    expect(f.files.get(join(DIR, "tasks-2026-12-06.jsonl"))).toContain('"tokens":{"prompt":0,"completion":0}');
  });

  test("prune deletes day files more than 30 days old, on creation and at most once a day from record", () => {
    const f = fakeFs({ "tasks-2026-11-05.jsonl": "", "tasks-2026-11-06.jsonl": "", "tasks-2026-12-01.jsonl": "", "notes.txt": "", "actions-2025-01-01.jsonl": "" });
    let clock = at(2026, 12, 6, 8);
    const h = createTaskHistory({ dir: DIR, now: () => clock, fs: f.fs });
    expect(names(f.files)).toEqual(["actions-2025-01-01.jsonl", "notes.txt", "tasks-2026-11-06.jsonl", "tasks-2026-12-01.jsonl"]);
    const listed = f.calls.list;
    h.record({ request: "a", via: "typed", result: "ok" });
    expect(f.calls.list).toBe(listed); // already pruned today
    clock = at(2026, 12, 7, 8);
    h.record({ request: "b", via: "typed", result: "ok" });
    expect(f.files.has(join(DIR, "tasks-2026-11-06.jsonl"))).toBe(false);
    expect(f.files.has(join(DIR, "actions-2025-01-01.jsonl"))).toBe(true); // not ours
  });

  test("a failing disk never throws, and list on a missing folder is empty", () => {
    const h = createTaskHistory({
      dir: DIR,
      now: () => at(2026, 12, 6),
      fs: {
        append: () => {
          throw new Error("disk full");
        },
        read: () => {
          throw new Error("ENOENT");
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
      expect(() => h.record({ request: "x", via: "typed", result: "ok" })).not.toThrow();
      expect(h.list()).toEqual([]);
    } finally {
      console.error = original;
    }
  });

  test("on a real disk (temp dir): directory 0700, file 0600", () => {
    const root = mkdtempSync(join(tmpdir(), "task-history-"));
    try {
      const dir = join(root, "memory");
      const h = createTaskHistory({ dir, now: () => at(2026, 12, 6) });
      h.record({ request: "x", via: "voice", result: "ok" });
      const file = join(dir, "tasks-2026-12-06.jsonl");
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(file, "utf8")).request).toBe("x");
      expect(h.list()[0]!.request).toBe("x");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
