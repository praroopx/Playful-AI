import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRICES, createUsageLedger } from "./usage-ledger";

const DIR = "/usage";
function fakeFs(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial).map(([n, d]) => [join(DIR, n), d]));
  return {
    files,
    fs: {
      append: (path: string, data: string) => void files.set(path, (files.get(path) ?? "") + data),
      read: (path: string) => {
        const data = files.get(path);
        if (data === undefined) throw new Error("ENOENT");
        return data;
      },
      list: (dir: string) => [...files.keys()].filter((p) => p.startsWith(`${dir}/`)).map((p) => p.slice(dir.length + 1)),
      remove: (path: string) => void files.delete(path),
      mkdir: () => {},
    },
  };
}
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const lines = (files: Map<string, string>, name: string) =>
  files
    .get(join(DIR, name))!
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

describe("usage ledger", () => {
  test("default prices are the Groq estimates; GLM flash is free", () => {
    expect(PRICES["openai/gpt-oss-120b"]).toEqual({ input: 0.33, output: 0.71 });
    expect(PRICES["openai/gpt-oss-20b"]).toEqual({ input: 0.17, output: 0.36 });
    expect(PRICES["glm-4.7-flash"]).toEqual({ input: 0, output: 0 });
  });

  test("cost is tokens × price per million, worked out when recorded", () => {
    const f = fakeFs();
    const ledger = createUsageLedger({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 1_000_000, completion: 1_000_000 });
    ledger.add({ model: "openai/gpt-oss-20b", prompt: 2000, completion: 500, task: "t1" });
    ledger.add({ model: "glm-4.7-flash", prompt: 5000, completion: 5000 });
    ledger.add({ model: "mystery-model", prompt: 10, completion: 10 });
    const [big, small, glm, unknown] = lines(f.files, "usage-2026-12-06.jsonl");
    expect(big.costUsd).toBeCloseTo(0.33 + 0.71, 12);
    expect(small.costUsd).toBeCloseTo((2000 * 0.17 + 500 * 0.36) / 1e6, 15);
    expect(small.task).toBe("t1");
    expect(glm).toMatchObject({ costUsd: 0, estimated: true });
    expect(unknown).toMatchObject({ costUsd: 0, estimated: false });
    expect(big.estimated).toBe(true);
    const t = ledger.today();
    expect(t.calls).toBe(4);
    expect(t.prompt).toBe(1_000_000 + 2000 + 5000 + 10);
    expect(t.completion).toBe(1_000_000 + 500 + 5000 + 10);
    expect(t.costUsd).toBeCloseTo(1.04 + 0.00052, 12);
  });

  test("custom prices; bad token counts become 0; a prototype key is not a price", () => {
    const f = fakeFs();
    const ledger = createUsageLedger({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs, prices: { m: { input: 1, output: 2 } } });
    ledger.add({ model: "m", prompt: 1_000_000, completion: -4 });
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 100, completion: 100 }); // not in the custom table
    ledger.add({ model: "__proto__", prompt: 100, completion: Number.NaN });
    const [m, gpt, proto] = lines(f.files, "usage-2026-12-06.jsonl");
    expect(m).toMatchObject({ prompt: 1_000_000, completion: 0, costUsd: 1, estimated: true });
    expect(gpt).toMatchObject({ costUsd: 0, estimated: false });
    expect(proto).toMatchObject({ completion: 0, costUsd: 0, estimated: false });
  });

  test("model and task are redacted and capped", () => {
    const f = fakeFs();
    const ledger = createUsageLedger({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    const key = `gsk_${"A1".repeat(15)}`;
    ledger.add({ model: key, prompt: 1, completion: 1, task: `send ${key} ${"x".repeat(300)}` });
    const raw = f.files.get(join(DIR, "usage-2026-12-06.jsonl"))!;
    expect(raw).not.toContain(key);
    const [e] = lines(f.files, "usage-2026-12-06.jsonl");
    expect(e.model).toBe("[hidden]");
    expect(e.task).toHaveLength(200);
  });

  test("days(n) covers the last n local days, oldest first, with empty days as zero", () => {
    const f = fakeFs();
    let clock = at(2026, 11, 30);
    const ledger = createUsageLedger({ dir: DIR, now: () => clock, fs: f.fs });
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 100, completion: 10 });
    clock = at(2026, 12, 2);
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 200, completion: 20 });
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 300, completion: 30 });
    const d = ledger.days(4);
    expect(d.map((x) => x.day)).toEqual(["2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]);
    expect(d.map((x) => x.totals.calls)).toEqual([0, 1, 0, 2]);
    expect(d[3]!.totals).toMatchObject({ prompt: 500, completion: 50 });
    expect(d[0]!.totals).toEqual({ calls: 0, prompt: 0, completion: 0, costUsd: 0 });
    expect(ledger.days(0)).toHaveLength(1);
    expect(ledger.days(1000)).toHaveLength(90);
  });

  test("perTask sums calls per task, most recent task first, limited", () => {
    const f = fakeFs();
    let clock = at(2026, 12, 5);
    const ledger = createUsageLedger({ dir: DIR, now: () => clock, fs: f.fs });
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 1000, completion: 100, task: "a" });
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 1000, completion: 100, task: "b" });
    clock = at(2026, 12, 6);
    ledger.add({ model: "openai/gpt-oss-120b", prompt: 1000, completion: 100, task: "a" });
    ledger.add({ model: "glm-4.7-flash", prompt: 50, completion: 5 }); // no task: left out
    ledger.add({ model: "openai/gpt-oss-20b", prompt: 10, completion: 1, task: "c" });
    const rows = ledger.perTask();
    expect(rows.map((r) => r.task)).toEqual(["c", "a", "b"]);
    expect(rows[1]!.totals).toMatchObject({ calls: 2, prompt: 2000, completion: 200 });
    expect(rows[1]!.totals.costUsd).toBeCloseTo((2 * (1000 * 0.33 + 100 * 0.71)) / 1e6, 15);
    expect(rows[1]!.last).toBe(new Date(at(2026, 12, 6)).toISOString());
    expect(ledger.perTask(2).map((r) => r.task)).toEqual(["c", "a"]);
    expect(ledger.perTask(2)[1]!.totals.calls).toBe(2); // older calls of a listed task still count
  });

  test("prune keeps 90 days", () => {
    const f = fakeFs({ "usage-2026-09-06.jsonl": "", "usage-2026-09-07.jsonl": "", "tasks-2020-01-01.jsonl": "" });
    createUsageLedger({ dir: DIR, now: () => at(2026, 12, 6), fs: f.fs });
    expect([...f.files.keys()].map((p) => p.slice(DIR.length + 1)).sort()).toEqual(["tasks-2020-01-01.jsonl", "usage-2026-09-07.jsonl"]);
  });

  test("a failing disk never throws", () => {
    const fail = () => {
      throw new Error("disk full");
    };
    const ledger = createUsageLedger({ dir: DIR, now: () => at(2026, 12, 6), fs: { append: fail, read: fail, list: fail, remove: fail, mkdir: fail } });
    const original = console.error;
    console.error = () => {};
    try {
      expect(() => ledger.add({ model: "m", prompt: 1, completion: 1 })).not.toThrow();
      expect(ledger.today()).toEqual({ calls: 0, prompt: 0, completion: 0, costUsd: 0 });
      expect(ledger.perTask()).toEqual([]);
    } finally {
      console.error = original;
    }
  });

  test("on a real disk (temp dir): directory 0700, file 0600", () => {
    const root = mkdtempSync(join(tmpdir(), "usage-ledger-"));
    try {
      const dir = join(root, "usage");
      const ledger = createUsageLedger({ dir, now: () => at(2026, 12, 6) });
      ledger.add({ model: "openai/gpt-oss-120b", prompt: 10, completion: 10 });
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(join(dir, "usage-2026-12-06.jsonl")).mode & 0o777).toBe(0o600);
      expect(ledger.today().calls).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
