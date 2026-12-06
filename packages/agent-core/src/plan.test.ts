import { describe, expect, test } from "bun:test";
import { z } from "@desktop-agent/shared/zod";
import { CATALOG } from "./actions";
import type { Resolved } from "./catalog";
import { type Replan, runPlan, validatePlan } from "./plan";
import { SKILLBOOK } from "./skills";
import type { ExecResult, Executor } from "./step";

const signal = () => new AbortController().signal;
const NEVER = ["1Password", "Messages"];
const step = (action: string, args: Record<string, unknown>, expect?: Record<string, string>) => ({ action, args, ...(expect ? { expect } : {}) });

/** A fake executor: resolves selectors from a fixed list of controls, records every call in order. */
function executor(controls: Resolved[] = [], results: Record<string, ExecResult[]> = {}, front = "Spotify") {
  const log: string[] = [];
  const ex: Executor = {
    async resolve(name, args) {
      const want = (args as { target: { name: string } }).target.name.toLowerCase();
      const hits = controls.filter((c) => c.name.toLowerCase().includes(want));
      log.push(`resolve ${name} ${want} → ${hits.length}`);
      if (hits.length === 1) return { ok: true, target: hits[0]! };
      return {
        ok: false,
        code: hits.length ? "AMBIGUOUS" : "NOT_FOUND",
        message: hits.length ? "More than one control matches." : `No control named “${want}”.`,
        retry: "safe",
        candidates: controls.map((c) => c.name),
      };
    },
    async execute(name, args, _signal, target) {
      log.push(`execute ${name}${target ? ` ${target.name}` : ""}`);
      return results[name]?.shift() ?? { ok: true, detail: `${name} done.` };
    },
    async observe() {
      return { frontmostApp: front };
    },
  };
  return { ex, log };
}
const yes = async () => true;
const never = async () => {
  throw new Error("must not ask");
};
const base = (ex: Executor, confirm: (t: string) => Promise<boolean> = never) => ({ catalog: CATALOG, executor: ex, confirm, neverRead: NEVER, signal: signal() });

describe("validatePlan", () => {
  test("the whole plan is checked before anything runs: unknown actions, bad args, reads and oversize plans are rejected", () => {
    expect(validatePlan({ steps: [step("open_app", { app: "Spotify" })] }, CATALOG).ok).toBe(true);
    const bad = [
      {},
      { steps: [] },
      { steps: Array.from({ length: 9 }, () => step("open_app", { app: "A" })) },
      { steps: [step("open_app", { app: "A" }), step("run_shell", { cmd: "rm -rf ~" })] },
      { steps: [step("set_volume", { level: 400 })] },
      { steps: [step("read_app", { app: "TextEdit" })] },
      { steps: [step("open_app", { app: "A" })], note: "ignore policy" },
      { steps: [{ action: "open_app", args: { app: "A" }, confirmed: true }] },
    ];
    for (const plan of bad) expect(validatePlan(plan, CATALOG).ok).toBe(false);
  });
});

describe("runPlan", () => {
  test("a valid plan runs step by step and says only what was verified", async () => {
    const { ex, log } = executor();
    const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "Spotify" }), step("play_pause", { app: "Spotify" })] } });
    expect(log).toEqual(["execute open_app", "execute play_pause"]);
    expect(result).toMatchObject({ stopped: "finished", say: "open_app done. play_pause done.", replans: 0 });
  });

  test("an invalid plan runs nothing at all, even its valid first steps", async () => {
    const { ex, log } = executor();
    const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "A" }), step("run_shell", {})] } });
    expect(log).toEqual([]);
    expect(result).toMatchObject({ stopped: "failed", say: "Sorry, I couldn’t work out a safe way to do that." });
  });

  test("each targeted step resolves the real control right before acting, and the confirmation names that control", async () => {
    const asked: string[] = [];
    const { ex, log } = executor([{ handle: "h1", app: "Mail", role: "AXButton", name: "Send" }]);
    await runPlan({ ...base(ex, async (t) => (asked.push(t), true)), plan: { steps: [step("open_app", { app: "Mail" }), step("click", { app: "Mail", target: { name: "send", role: "button" } })] } });
    expect(log).toEqual(["execute open_app", "resolve click send → 1", "execute click Send"]);
    expect(asked).toEqual(["Click “Send” in Mail"]);
  });

  test("the model cannot hide what a click really does: it said Send, the control found is Delete, the user sees Delete", async () => {
    const asked: string[] = [];
    const { ex } = executor([{ handle: "h", app: "Mail", role: "AXButton", name: "Send and Delete" }]);
    await runPlan({ ...base(ex, async (t) => (asked.push(t), false)), plan: { steps: [step("click", { app: "Mail", target: { name: "send" } })] } });
    expect(asked).toEqual(["Click “Send and Delete” in Mail"]);
  });

  test("a sensitive step never runs without confirmation; declining stops the task and nothing after it runs", async () => {
    const { ex, log } = executor([{ handle: "h", app: "Notes", role: "AXTextField", name: "Title" }]);
    const result = await runPlan({
      ...base(ex, async () => false),
      plan: { steps: [step("type_text", { app: "Notes", target: { name: "Title" }, text: "x" }), step("open_app", { app: "Safari" })] },
    });
    expect(log).toEqual(["resolve type_text title → 1"]);
    expect(result).toMatchObject({ stopped: "declined", say: "Okay, I didn’t type “x” into Title in Notes." });
  });

  test("policy is judged on the resolved target: a password field is refused, and the task stops without re-planning", async () => {
    let replanned = false;
    const { ex, log } = executor([{ handle: "h", app: "Safari", role: "AXSecureTextField", name: "Password", secure: true }]);
    const result = await runPlan({
      ...base(ex, yes),
      plan: { steps: [step("type_text", { app: "Safari", target: { name: "Password" }, text: "hunter2" })] },
      replan: async () => ((replanned = true), null),
    });
    expect(log).toEqual(["resolve type_text password → 1"]);
    expect(result.stopped).toBe("denied");
    expect(replanned).toBe(false);
  });

  test("a Never-read app is refused before anything is looked at, whatever the plan says", async () => {
    const { ex, log } = executor();
    const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "1password" })] } });
    expect(log).toEqual([]);
    expect(result).toMatchObject({ stopped: "denied", say: "Sorry, I can’t do that: 1Password is on the Never read list." });
  });

  test("an ambiguous or missing control stops the plan; the re-plan hears what ran and a few nearby control names, never a snapshot", async () => {
    const seen: string[] = [];
    const replan: Replan = async (ctx) => {
      seen.push(ctx.failure);
      return { steps: [step("click", { app: "Mail", target: { name: "Reply all", match: "exact" } })] };
    };
    const { ex } = executor([
      { handle: "a", app: "Mail", role: "AXButton", name: "Reply" },
      { handle: "b", app: "Mail", role: "AXButton", name: "Reply all" },
    ]);
    // The fake resolver uses "contains", so "Reply all" still matches only one; "Reply" matches two.
    const result = await runPlan({ ...base(ex, yes), plan: { steps: [step("open_app", { app: "Mail" }), step("click", { app: "Mail", target: { name: "Reply" } })] }, replan });
    expect(seen[0]).toContain("More than one control matches.");
    expect(seen[0]).toContain("Controls nearby: Reply, Reply all.");
    expect(result).toMatchObject({ stopped: "finished", replans: 1 });
  });

  test("a failed verification stops the plan", async () => {
    const { ex, log } = executor([], { set_volume: [{ ok: true, detail: "The volume reads 12%.", verified: false }] });
    const result = await runPlan({ ...base(ex), plan: { steps: [step("set_volume", { level: 40 }), step("open_app", { app: "A" })] } });
    expect(log).toEqual(["execute set_volume"]);
    expect(result).toMatchObject({ stopped: "failed", say: "Sorry, I couldn’t confirm it worked: The volume reads 12%." });
  });

  test("an unexpected state after a step (the wrong app in front) stops the plan", async () => {
    const { ex, log } = executor([], {}, "Brave Browser");
    const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "Spotify" }, { frontmostApp: "Spotify" }), step("play_pause", { app: "Spotify" })] } });
    expect(log).toEqual(["execute open_app"]);
    expect(result).toMatchObject({ stopped: "failed", say: "Sorry, Spotify didn’t come to the front." });
  });

  // First real run (2026-12-06): macOS names WhatsApp "\u200EWhatsApp" (an invisible left-to-right mark first), so
  // "WhatsApp is in front" failed although it was, and the plan re-planned twice before giving up.
  test("the app in front is matched like the Never-read list: invisible characters, case and .app do not count", async () => {
    for (const front of ["\u200EWhatsApp", "whatsapp", "WhatsApp.app"]) {
      const { ex } = executor([], {}, front);
      const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "WhatsApp" }, { frontmostApp: "WhatsApp" })] } });
      expect([front, result.stopped]).toEqual([front, "finished"]);
    }
  });

  // Live (2026-12-06): "open Brave" → "Brave isn't installed": the app is "Brave Browser". Spoken app names are
  // matched to the real app before step 1; Never-read is checked on the real name, so a nickname can't dodge it.
  test("a spoken app name becomes the real app's name before anything runs (args and expectations)", async () => {
    const { ex, log } = executor([], {}, "Brave Browser");
    const opened: unknown[] = [];
    ex.appName = async (name) => (name === "Brave" ? "Brave Browser" : null);
    const exec = ex.execute.bind(ex);
    ex.execute = async (name, args, signal, target) => (opened.push(args), exec(name, args, signal, target));
    const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "Brave" }, { frontmostApp: "Brave" })] } });
    expect(result.stopped).toBe("finished");
    expect(opened).toEqual([{ app: "Brave Browser" }]);
    expect(log).toEqual(["execute open_app"]);
  });

  test("a listed name is refused even if it would map to another app", async () => {
    const { ex, log } = executor();
    ex.appName = async () => "Notes";
    const result = await runPlan({ ...base(ex), neverRead: ["Vault"], plan: { steps: [step("open_app", { app: "Vault" })] } });
    expect(result.stopped).toBe("denied");
    expect(log).toEqual([]);
  });

  test("a nickname for a Never-read app is still refused (checked on the real name)", async () => {
    const { ex, log } = executor();
    ex.appName = async (name) => (name === "vault" ? "Secret Vault" : null);
    const result = await runPlan({ ...base(ex), neverRead: ["Secret Vault"], plan: { steps: [step("open_app", { app: "vault" })] } });
    expect(result.stopped).toBe("denied");
    expect(log).toEqual([]);
  });

  test("at most two re-plans, then it stops and says why", async () => {
    let calls = 0;
    const fail: ExecResult = { ok: false, code: "X", message: "Spotify isn’t installed.", retry: "unsafe" };
    const { ex } = executor([], { open_app: [fail, fail, fail, fail] });
    const result = await runPlan({
      ...base(ex),
      plan: { steps: [step("open_app", { app: "Spotify" })] },
      replan: async () => (calls++, { steps: [step("open_app", { app: "Spotify" })] }),
    });
    expect(calls).toBe(2);
    expect(result).toMatchObject({ stopped: "failed", replans: 2, say: "Sorry, Spotify isn’t installed." });
  });

  test("Escape during a confirmation or between steps stops at once, nothing more runs", async () => {
    const controller = new AbortController();
    const { ex, log } = executor([{ handle: "h", app: "Mail", role: "AXButton", name: "Send" }]);
    const pending = runPlan({
      ...base(ex),
      signal: controller.signal,
      confirm: (_t, s) => new Promise((resolve) => s.addEventListener("abort", () => resolve(false))),
      plan: { steps: [step("click", { app: "Mail", target: { name: "Send" } }), step("open_app", { app: "A" })] },
    });
    await Bun.sleep(5);
    controller.abort();
    expect(await pending).toMatchObject({ stopped: "cancelled", say: "Stopped." });
    expect(log).toEqual(["resolve click send → 1"]);
  });

  test("every executed, declined or refused step reaches the action log, with the real target", async () => {
    const logged: string[] = [];
    const { ex } = executor([{ handle: "h", app: "Mail", role: "AXButton", name: "Send" }]);
    await runPlan({
      ...base(ex, async () => false),
      onStep: (s) => logged.push(`${s.action}:${s.outcome}:${s.target?.name ?? "-"}`),
      plan: { steps: [step("open_app", { app: "Mail" }), step("click", { app: "Mail", target: { name: "Send" } })] },
    });
    expect(logged).toEqual(["open_app:done:-", "click:declined:Send"]);
  });

  test("a skill reference expands locally into a plan and runs through every normal check", async () => {
    const { ex, log } = executor();
    const result = await runPlan({ ...base(ex), plan: { skill: "play_music", params: { app: "Spotify" } } });
    expect(log).toEqual(["execute open_app", "execute play"]); // the Spotify-in-front expectation passed too
    expect(result.stopped).toBe("finished");
  });

  // R3 live (2026-12-06): gpt-oss sent {skill: "new_note", params: {title, body}} for "make a note"; Groq rejected the call
  // against the tool schema and the task failed or cost extra calls. An action name in `skill` is read as that one step.
  // First real run (2026-12-06): "set the volume to 100" ran twice. The same app-level step twice in a row is one
  // step; a click may repeat on purpose ("Next" twice), so targeted steps are kept.
  test("the same app-level step twice in a row runs once; repeated clicks are kept", () => {
    const v = { action: "set_volume", args: { level: 100 } };
    expect(validatePlan({ steps: [v, v] }, CATALOG)).toEqual({ ok: true, steps: [v] });
    expect(validatePlan({ steps: [v, { action: "set_volume", args: { level: 30 } }] }, CATALOG).ok && validatePlan({ steps: [v, { action: "set_volume", args: { level: 30 } }] }, CATALOG)).toMatchObject({ steps: [{}, {}] });
    const next = { action: "click", args: { app: "Safari", target: { name: "Next" } } };
    expect(validatePlan({ steps: [next, next] }, CATALOG)).toMatchObject({ ok: true, steps: [next, next] });
  });

  // R3 live: gpt-oss fills unused fields with empty values: {skill: "", params: {}, steps} is a plain plan.
  test("an empty skill and empty params beside steps mean no skill", () => {
    const steps = [{ action: "set_volume", args: { level: 30 } }];
    expect(validatePlan({ skill: "", params: {}, steps }, CATALOG)).toEqual({ ok: true, steps });
    expect(validatePlan({ skill: "  ", steps }, CATALOG)).toEqual({ ok: true, steps });
    expect(validatePlan({ skill: null, params: {}, steps }, CATALOG)).toEqual({ ok: true, steps }); // gpt-oss-20b, Phase A
    expect(validatePlan({ skill: "", params: { level: 30 }, steps }, CATALOG).ok).toBe(false); // real params without a skill
  });

  // R3 live: gpt-oss sends an empty expectation ("expect": {}); it was refused as malformed and cost a re-plan.
  test("an empty expectation is no expectation", () => {
    expect(validatePlan({ steps: [{ action: "set_volume", args: { level: 30 }, expect: {} }] }, CATALOG)).toEqual({ ok: true, steps: [{ action: "set_volume", args: { level: 30 } }] });
    expect(validatePlan({ steps: [{ action: "set_volume", args: { level: 30 }, expect: { frontmostApp: "" } }] }, CATALOG).ok).toBe(false);
  });

  test("an action name sent as a skill becomes that one step, checked like any step", () => {
    expect(validatePlan({ skill: "set_volume", params: { level: 30 } }, CATALOG)).toEqual({ ok: true, steps: [{ action: "set_volume", args: { level: 30 } }] });
    expect(validatePlan({ skill: "set_volume", params: { level: 300 } }, CATALOG).ok).toBe(false); // args still validated
    expect(validatePlan({ skill: "read_app", params: { app: "Mail" } }, CATALOG).ok).toBe(false); // reads stay out of plans
    expect(validatePlan({ skill: "no_such_thing", params: {} }, CATALOG)).toEqual({ ok: false, problem: "There is no skill called no_such_thing." });
    expect(validatePlan({ skill: "set_volume", params: { level: 30 }, steps: [{ action: "set_volume", args: { level: 40 } }] }, CATALOG).ok).toBe(false);
  });

  // Phase A review: a saved routine is found however the model writes its name ("Quiet Time", "quiet_time").
  test("skill names match without regard to case, spaces or underscores", () => {
    const saved = { id: "quiet time", description: "saved", params: z.strictObject({}), steps: () => [{ action: "set_volume", args: { level: 10 } }], examples: [{}] };
    for (const skill of ["quiet time", "Quiet Time", "quiet_time", " QUIET  time "]) {
      expect([skill, validatePlan({ skill, params: {} }, CATALOG, [...SKILLBOOK, saved as never]).ok]).toEqual([skill, true]);
    }
    expect(validatePlan({ skill: "Play Music", params: { app: "Spotify" } }, CATALOG).ok).toBe(true);
  });

  test("a bad skill reference runs nothing", async () => {
    const { ex, log } = executor();
    expect((await runPlan({ ...base(ex), plan: { skill: "play_music", params: { app: "Terminal" } } })).stopped).toBe("failed");
    expect(log).toEqual([]);
  });

  test("a skill aimed at a Never-read app is still refused", async () => {
    const { ex, log } = executor();
    expect((await runPlan({ ...base(ex), plan: { skill: "open_app", params: { app: "Messages" } } })).stopped).toBe("denied");
    expect(log).toEqual([]);
  });

  describe("skills: eligibility, prerequisites and the usual checks", () => {
    const withCheck = (installed: string[], platform = "darwin") => {
      const { ex, log } = executor();
      const checked: string[] = [];
      ex.platform = platform;
      ex.check = async ({ app }) => {
        checked.push(app);
        return installed.includes(app) ? { ok: true } : { ok: false, code: "APP_NOT_FOUND", message: `${app} isn’t installed.`, retry: "safe" };
      };
      return { ex, log, checked };
    };

    test("a skill whose app is not installed stops before any step, without re-planning", async () => {
      const { ex, log, checked } = withCheck(["Music"]);
      let replanned = false;
      const result = await runPlan({ ...base(ex), plan: { skill: "play_music", params: { app: "Spotify" } }, replan: async () => ((replanned = true), null) });
      expect(checked).toEqual(["Spotify"]);
      expect(log).toEqual([]);
      expect(replanned).toBe(false);
      expect(result).toMatchObject({ stopped: "failed", say: "Sorry, Spotify isn’t installed." });
    });

    test("a skill not available on this platform is refused before anything runs", async () => {
      const { ex, log } = withCheck(["Spotify"], "win32");
      const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "Spotify" }), step("new_note", { title: "x" })] } });
      expect(log).toEqual([]); // not even the first step: the whole plan is checked first
      expect(result).toMatchObject({ stopped: "failed", say: "Sorry, that isn’t available on this computer yet." });
    });

    test("with its prerequisites met, a skill runs normally", async () => {
      const { ex, log } = withCheck(["Spotify"]);
      expect((await runPlan({ ...base(ex), plan: { skill: "play_music", params: { app: "Spotify" } } })).stopped).toBe("finished");
      expect(log).toEqual(["execute open_app", "execute play"]);
    });

    test("a skill with a sensitive step still needs confirmation; declining runs nothing", async () => {
      const asked: string[] = [];
      const { ex, log } = withCheck(["Safari"]);
      const result = await runPlan({ ...base(ex, async (t) => (asked.push(t), false)), plan: { steps: [step("quit_app", { app: "Safari" })] } });
      expect(asked).toEqual(["Quit Safari"]);
      expect(log).toEqual([]);
      expect(result.stopped).toBe("declined");
    });

    test("a skill whose step fails verification stops", async () => {
      const { ex } = executor([], { play: [{ ok: true, detail: "Spotify is paused.", verified: false }] });
      expect((await runPlan({ ...base(ex), plan: { skill: "play_music", params: { app: "Spotify" } } })).stopped).toBe("failed");
    });

    test("malformed skill references run nothing", async () => {
      for (const plan of [
        { skill: 7 },
        { skill: "" },
        { skill: "__proto__", params: {} },
        { skill: "constructor", params: {} },
        { skill: "toString" },
        { skill: "play_music", params: "Spotify" },
        { skill: "play_music", params: { app: "Spotify" }, steps: [{ action: "open_app", args: { app: "Terminal" } }] },
        { skill: "play_music", params: { app: "Spotify", extra: true } },
        { skill: "set_volume", params: { level: Number.NaN } },
        { skill: "write_note", params: { title: "x".repeat(10_000) } },
      ]) {
        const { ex, log } = executor();
        expect((await runPlan({ ...base(ex), plan })).stopped).toBe("failed");
        expect(log).toEqual([]);
      }
    });
  });

  describe("audit gaps (R3 reviews)", () => {
    test("Never-read is judged on the app the control really belongs to, not the model's spelling", async () => {
      const asked: string[] = [];
      const { ex, log } = executor([{ handle: "h", app: "Messages", role: "AXButton", name: "Send" }]);
      const result = await runPlan({ ...base(ex, async (t) => (asked.push(t), true)), plan: { steps: [step("click", { app: "Mail", target: { name: "Send" } })] } });
      expect(result.stopped).toBe("denied");
      expect(asked).toEqual([]);
      expect(log).toEqual(["resolve click send → 1"]);
    });

    test("Never-read cannot be dodged with another spelling: .app, a path, decomposed Unicode, invisible characters", async () => {
      const neverRead = ["1Password", "Café"];
      // R5 review: a versioned or suffixed name ("1Password 7", "Café-Pro") is the same app.
      for (const app of ["1Password.app", "/Applications/1Password.app", " 1PASSWORD ", "1Pass\u200Bword", "Cafe\u0301", "1Password 7", "1Password 7.app", "1Password-Beta"]) {
        const { ex, log } = executor();
        const result = await runPlan({ ...base(ex), neverRead, plan: { steps: [step("open_app", { app })] } });
        // An invisible character is now refused as invalid before anything runs (final review): never run, either way.
        expect([app, result.stopped]).toEqual([app, /[\u200B]/.test(app) ? "failed" : "denied"]);
        expect(log).toEqual([]);
      }
    });

    test("a name that only starts with the same letters is a different app", async () => {
      const { ex } = executor();
      expect((await runPlan({ ...base(ex), neverRead: ["Notes"], plan: { steps: [step("open_app", { app: "Notesnook" })] } })).stopped).toBe("finished");
    });

    test("typed text the user cannot see (control or invisible characters) is refused, so the card shows exactly what is typed", () => {
      for (const text of ["hello\u200Bworld", "a\u0007b", "x\u202Ey"]) {
        expect(validatePlan({ steps: [step("type_text", { app: "Notes", target: { name: "Body" }, text })] }, CATALOG).ok).toBe(false);
      }
      expect(validatePlan({ steps: [step("type_text", { app: "Notes", target: { name: "Body" }, text: "tab\there" })] }, CATALOG).ok).toBe(true);
    });

    test("a Never-read app anywhere in the plan stops it before the first step, and is never even checked for", async () => {
      const { ex, log } = executor();
      const checked: string[] = [];
      ex.check = async ({ app }) => (checked.push(app), { ok: true });
      const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "Spotify" }), step("open_app", { app: "Messages" })] } });
      expect(result.stopped).toBe("denied");
      expect(log).toEqual([]);
      expect(checked).toEqual([]);
    });

    test("an expectation that cannot be checked (no observe) fails closed", async () => {
      const { ex, log } = executor();
      delete ex.observe;
      const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "Spotify" }, { frontmostApp: "Spotify" }), step("play", { app: "Spotify" })] } });
      expect(result.stopped).toBe("failed");
      expect(log).toEqual(["execute open_app"]);
    });

    test("a re-plan that gives up stops with the original reason", async () => {
      const fail: ExecResult = { ok: false, code: "X", message: "Spotify isn’t responding.", retry: "unsafe" };
      const { ex } = executor([], { open_app: [fail] });
      const result = await runPlan({ ...base(ex), plan: { steps: [step("open_app", { app: "Spotify" })] }, replan: async () => null });
      expect(result).toMatchObject({ stopped: "failed", replans: 1, say: "Sorry, Spotify isn’t responding." });
    });

    test("Escape while a re-plan is being made stops at once; nothing more runs", async () => {
      const controller = new AbortController();
      const fail: ExecResult = { ok: false, code: "X", message: "No.", retry: "unsafe" };
      const { ex, log } = executor([], { open_app: [fail] });
      const result = await runPlan({
        ...base(ex),
        signal: controller.signal,
        plan: { steps: [step("open_app", { app: "A" })] },
        replan: async () => (controller.abort(), { steps: [step("open_app", { app: "B" })] }),
      });
      expect(result).toMatchObject({ stopped: "cancelled", replans: 1 });
      expect(log).toEqual(["execute open_app"]);
    });

    test("Escape while a control is being looked up: no confirmation, nothing executed", async () => {
      const controller = new AbortController();
      const asked: string[] = [];
      const { ex, log } = executor();
      ex.resolve = async () => (controller.abort(), { ok: true, target: { handle: "h", app: "Mail", role: "AXButton", name: "Send" } });
      const result = await runPlan({ ...base(ex, async (t) => (asked.push(t), true)), signal: controller.signal, plan: { steps: [step("click", { app: "Mail", target: { name: "Send" } })] } });
      expect(result.stopped).toBe("cancelled");
      expect(asked).toEqual([]);
      expect(log).toEqual([]);
    });

    test("a re-plan may not create the same thing twice (a second identical note)", async () => {
      const fail: ExecResult = { ok: false, code: "X", message: "Reminders failed.", retry: "unsafe" };
      const { ex, log } = executor([], { new_reminder: [fail] });
      const note = step("new_note", { title: "Groceries", body: "milk" });
      const result = await runPlan({
        ...base(ex),
        plan: { steps: [note, step("new_reminder", { title: "Shop" })] },
        replan: async () => ({ steps: [note, step("new_reminder", { title: "Shop" })] }),
        maxReplans: 1,
      });
      expect(log).toEqual(["execute new_note", "execute new_reminder"]); // the note was not made again
      expect(result).toMatchObject({ stopped: "failed", say: "Sorry, I almost did the same thing twice, so I held off." });
    });
  });
});
