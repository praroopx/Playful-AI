import { describe, expect, test } from "bun:test";
import { CATALOG } from "./actions";
import { validatePlan } from "./plan";
import { SKILLBOOK, expandSkill } from "./skills";

describe("the skillbook", () => {
  test("every skill's examples expand to a plan that passes full validation", () => {
    expect(SKILLBOOK.map((s) => s.id)).toEqual(["open_app", "play_music"]);
    for (const skill of SKILLBOOK) {
      expect(skill.examples.length).toBeGreaterThan(0);
      for (const params of skill.examples) {
        const expanded = expandSkill({ skill: skill.id, params });
        expect(expanded.ok).toBe(true);
        if (expanded.ok) expect(validatePlan(expanded.plan, CATALOG)).toMatchObject({ ok: true });
      }
    }
  });

  test("every skill adds something over a bare action (more steps or a check), and uses no reads", () => {
    for (const skill of SKILLBOOK) {
      const expanded = expandSkill({ skill: skill.id, params: skill.examples[0] });
      if (!expanded.ok) throw new Error(expanded.problem);
      const steps = expanded.plan.steps;
      expect(steps.length > 1 || steps.some((s) => s.expect)).toBe(true);
      for (const step of steps) expect(CATALOG.find((s) => s.name === step.action && !s.read)).toBeDefined();
    }
  });

  test("play_music opens the player, checks it is in front, then plays (never the play/pause toggle)", () => {
    expect(expandSkill({ skill: "play_music", params: { app: "Spotify" } })).toEqual({
      ok: true,
      plan: {
        steps: [
          { action: "open_app", args: { app: "Spotify" }, expect: { frontmostApp: "Spotify" } },
          { action: "play", args: { app: "Spotify" } },
        ],
      },
    });
  });

  test("unknown skills and bad or extra parameters are rejected, saying why", () => {
    expect(expandSkill({ skill: "format_disk", params: {} })).toEqual({ ok: false, problem: "There is no skill called format_disk." });
    expect(expandSkill({ skill: "play_music", params: { app: "Terminal" } })).toMatchObject({ ok: false, problem: expect.stringContaining("Skill play_music: app") });
    expect(expandSkill({ skill: "open_app", params: { app: "Safari", extra: 1 } })).toMatchObject({ ok: false, problem: expect.stringContaining("Skill open_app") });
    expect(expandSkill({ skill: "open_app", params: { app: "Safari" }, steps: [] })).toMatchObject({ ok: false, problem: expect.stringContaining("not both") });
  });
});
