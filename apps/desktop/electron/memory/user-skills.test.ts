import { describe, expect, test } from "bun:test";
import { CATALOG, type PlanStep, SKILLBOOK, validatePlan } from "@desktop-agent/agent-core";
import { createUserSkills } from "./user-skills";

const FILE = "/data/skills.json";
function fakeFs(initial?: string) {
  const files = new Map<string, string>(initial === undefined ? [] : [[FILE, initial]]);
  const ops: string[] = [];
  return {
    files,
    ops,
    fs: {
      read: (path: string) => {
        const data = files.get(path);
        if (data === undefined) throw new Error("ENOENT");
        return data;
      },
      write: (path: string, data: string) => void (ops.push(`write ${path}`), files.set(path, data)),
      rename: (from: string, to: string) => void (ops.push(`rename ${from} ${to}`), files.set(to, files.get(from)!), files.delete(from)),
      mkdir: () => {},
    },
  };
}
const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const make = (f = fakeFs()) => ({ f, skills: createUserSkills({ file: FILE, catalog: CATALOG, now: () => at(2026, 12, 6), fs: f.fs }) });
const MORNING: PlanStep[] = [
  { action: "open_app", args: { app: "Spotify" }, expect: { frontmostApp: "Spotify" } },
  { action: "play", args: { app: "Spotify" } },
  { action: "set_volume", args: { level: 30 } },
];
const problem = (r: ReturnType<ReturnType<typeof make>["skills"]["save"]>) => (r.ok ? "" : r.problem);

describe("user skills", () => {
  test("save keeps the name as typed, the validated steps and the time; written atomically", () => {
    const { f, skills } = make();
    const r = skills.save("  Morning   Music ", MORNING);
    expect(r.ok).toBe(true);
    expect(skills.list()).toEqual([{ name: "Morning Music", steps: MORNING, at: new Date(at(2026, 12, 6)).toISOString() }]);
    expect(f.ops).toEqual([`write ${FILE}.tmp`, `rename ${FILE}.tmp ${FILE}`]);
  });

  test("asSkills expands {skill} exactly like a built-in, through validatePlan", () => {
    const { skills } = make();
    skills.save("Morning Music", MORNING);
    const all = [...SKILLBOOK, ...skills.asSkills()];
    const [s] = skills.asSkills();
    expect(s!.id).toBe("morning music");
    expect(s!.description).toContain("open_app, play, set_volume");
    expect(s!.params.safeParse({}).success).toBe(true);
    expect(s!.params.safeParse({ app: "x" }).success).toBe(false); // strict: no params
    expect(validatePlan({ skill: "morning music" }, CATALOG, all)).toEqual({ ok: true, steps: MORNING });
    expect(validatePlan({ skill: "morning music", params: { app: "Music" } }, CATALOG, all).ok).toBe(false);
    // The steps handed out are a copy: a caller changing them changes nothing saved.
    s!.steps({}).pop();
    expect(s!.steps({})).toHaveLength(3);
  });

  test("names: 2 to 40 letters, digits, spaces, ' and -", () => {
    const { skills } = make();
    for (const bad of ["x", "a".repeat(41), "rm -rf /", "hello_world", "emoji 🎵"]) {
      expect(problem(skills.save(bad, MORNING))).toContain("2 to 40");
    }
    for (const good of ["ok", "Rahul's playlist", "wind-down 2", "Café time"]) expect(skills.save(good, MORNING).ok).toBe(true);
  });

  test("a name may not collide with a built-in skill or a catalog action (case, spaces and _ ignored)", () => {
    const { skills } = make();
    for (const name of ["Play Music", "play music", "OPEN APP", "set volume", "read app", "type text"]) {
      expect(problem(skills.save(name, MORNING))).toContain("already a built-in");
    }
    expect(SKILLBOOK.map((s) => s.id)).toContain("play_music");
  });

  test("1 to 10 steps, every one re-validated against the catalog; reads refused", () => {
    const { skills } = make();
    expect(problem(skills.save("empty", []))).toContain("1 to 10");
    expect(problem(skills.save("too many", Array.from({ length: 11 }, () => MORNING[1]!)))).toContain("1 to 10");
    expect(problem(skills.save("nine", Array.from({ length: 9 }, (_, i) => ({ action: "set_volume", args: { level: i } }))))).toContain("malformed"); // plans stop at 8
    expect(problem(skills.save("unknown", [{ action: "run_shell", args: { cmd: "rm" } }]))).toContain("no action called run_shell");
    expect(problem(skills.save("bad args", [{ action: "set_volume", args: { level: 500 } }]))).toContain("set_volume");
    expect(problem(skills.save("peek", [{ action: "read_app", args: { app: "Mail" } }]))).toContain("for exploring");
    expect(problem(skills.save("nested", [{ skill: "play_music", params: { app: "Music" } } as unknown as PlanStep]))).toContain("malformed");
    expect(skills.list()).toEqual([]);
  });

  test("a step holding something that looks like a key is refused, not stored", () => {
    const { f, skills } = make();
    const r = skills.save("login", [{ action: "type_text", args: { app: "Safari", target: { name: "Token" }, text: `gsk_${"A1".repeat(15)}` } }]);
    expect(problem(r)).toContain("password or key");
    expect(f.files.size).toBe(0);
  });

  test("saving an existing name replaces it; at most 30 skills", () => {
    const { skills } = make();
    skills.save("Wind Down", MORNING);
    expect(skills.save("wind down", [MORNING[1]!]).ok).toBe(true);
    expect(skills.list()).toHaveLength(1);
    expect(skills.list()[0]!.steps).toEqual([MORNING[1]!]);
    for (let i = 1; i < 30; i++) expect(skills.save(`routine ${i}`, MORNING).ok).toBe(true);
    expect(problem(skills.save("one more", MORNING))).toContain("up to 30");
    expect(skills.save("Routine 5", [MORNING[1]!]).ok).toBe(true); // replacing still works when full
  });

  test("remove matches the name case-insensitively", () => {
    const { skills } = make();
    skills.save("Wind Down", MORNING);
    expect(skills.remove("nope")).toBe(false);
    expect(skills.remove(" WIND  down ")).toBe(true);
    expect(skills.list()).toEqual([]);
  });

  test("on load, skills that no longer validate (or collide, or repeat) are dropped; a corrupt file is empty", () => {
    const stored = [
      { name: "good", steps: MORNING, at: "2026-12-01T00:00:00.000Z" },
      { name: "stale", steps: [{ action: "gone_action", args: {} }], at: "x" },
      { name: "play music", steps: MORNING, at: "x" },
      { name: "GOOD", steps: MORNING, at: "x" },
      null,
    ];
    const { skills } = make(fakeFs(JSON.stringify(stored)));
    expect(skills.list()).toEqual([{ name: "good", steps: MORNING, at: "2026-12-01T00:00:00.000Z" }]);
    expect(make(fakeFs("{oops")).skills.list()).toEqual([]);
  });
});
