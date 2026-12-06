import { z } from "@desktop-agent/shared/zod";
import { AppName, Player } from "./actions";
import type { PlanStep } from "./plan";

/**
 * The skillbook: tested recipes for common tasks. The brain names a skill and its parameters; the recipe is
 * expanded here, locally and deterministically, into an ordinary plan, which then goes through everything any
 * plan goes through (validation, prerequisites, target resolution, policy, confirmation, verification).
 *
 * A skill exists only when it adds something to the bare actions: extra steps, a check, or a safe default. A skill
 * that merely renamed one action would give the model two names for one thing (architecture review, R3). UI
 * recipes for specific apps are added only once they are verified against a recorded fixture of that app.
 */
export type Skill<S extends z.ZodType = z.ZodType> = {
  id: string;
  /** One line for the brain. */
  description: string;
  params: S;
  steps(params: z.output<S>): PlanStep[];
  /** Parameter sets the tests expand and validate (typed, so a typo fails typecheck). */
  examples: z.input<S>[];
};
const skill = <S extends z.ZodType>(s: Skill<S>): Skill => s as unknown as Skill;

export const SKILLBOOK: readonly Skill[] = [
  skill({
    id: "open_app",
    description: "open an app and check it really came to the front",
    params: z.strictObject({ app: AppName }),
    steps: ({ app }) => [{ action: "open_app", args: { app }, expect: { frontmostApp: app } }],
    examples: [{ app: "Safari" }],
  }),
  skill({
    id: "play_music",
    description: "open the music app, check it is in front, then play (never pauses what is already playing)",
    params: z.strictObject({ app: Player }),
    steps: ({ app }) => [
      { action: "open_app", args: { app }, expect: { frontmostApp: app } },
      { action: "play", args: { app } },
    ],
    examples: [{ app: "Spotify" }, { app: "Music" }],
  }),
];

/** "Quiet Time", "quiet_time" and "quiet time" are one skill name (Phase A review). */
export const skillKey = (name: string) => name.trim().toLowerCase().replace(/[\s_]+/g, " ");
export const SkillRefSchema = z.strictObject({ skill: z.string().trim().min(1).max(64), params: z.record(z.string(), z.unknown()).default({}) });
const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join(".") || "value"}: ${i.message}`).join("; ");

/** A skill reference → its recipe's plan (still to be validated and run like any other plan). */
export function expandSkill(raw: unknown, skills: readonly Skill[] = SKILLBOOK): { ok: true; plan: { steps: PlanStep[] } } | { ok: false; problem: string } {
  const ref = SkillRefSchema.safeParse(raw);
  if (!ref.success) return { ok: false, problem: `The skill reference is malformed (${issues(ref.error)}). Send {skill, params} or {steps}, not both.` };
  const found = skills.find((s) => skillKey(s.id) === skillKey(ref.data.skill)); // an array search: "__proto__" or "constructor" match nothing
  if (!found) return { ok: false, problem: `There is no skill called ${ref.data.skill}.` };
  const params = found.params.safeParse(ref.data.params);
  if (!params.success) return { ok: false, problem: `Skill ${found.id}: ${issues(params.error)}` };
  try {
    return { ok: true, plan: { steps: found.steps(params.data) } };
  } catch {
    return { ok: false, problem: `Skill ${found.id} could not be expanded.` };
  }
}
