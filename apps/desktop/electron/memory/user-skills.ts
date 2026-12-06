import { type ActionSpec, type PlanStep, SKILLBOOK, type Skill, validatePlan } from "@desktop-agent/agent-core";
import { z } from "@desktop-agent/shared/zod";
import { redactSecrets } from "../brain/guard";
import { type JsonFileFs, nodeJsonFs, readJsonFile, writeJsonFile } from "./memory-store";

/**
 * User skills (Phase A): a plan that worked, saved under a name the user chose, so "do my morning thing" expands
 * like a built-in skill. Saved steps are only a plan: they still go through validation, policy, confirmation and
 * verification every time they run. Re-checked on every load, so a catalog change retires a stale skill.
 */
export type UserSkill = { name: string; steps: PlanStep[]; at: string };
export type SaveResult = { ok: true; skill: UserSkill } | { ok: false; problem: string };

const MAX_SKILLS = 30;
const MAX_STEPS = 10; // validatePlan also applies MAX_PLAN_STEPS (8), which wins while it is lower
const NAME = /^[\p{L}\p{N}' -]{2,40}$/u;
/** The id a skill is matched by: lowercase, single spaces, and "_" read as a space (so "Open App" ≠ open_app). */
const key = (name: string) => name.replace(/_/g, " ").replace(/\s+/g, " ").trim().toLowerCase();

export function createUserSkills(deps: { file: string; catalog: readonly ActionSpec<unknown>[]; now?: () => number; fs?: JsonFileFs }) {
  const now = deps.now ?? Date.now;
  const fs = deps.fs ?? nodeJsonFs;
  const reserved = new Set([...SKILLBOOK.map((s) => key(s.id)), ...deps.catalog.map((a) => key(a.name))]);

  /** The checked skill, or why it is refused. */
  const check = (rawName: unknown, rawSteps: unknown): SaveResult => {
    if (typeof rawName !== "string") return { ok: false, problem: "A skill needs a name." };
    const name = rawName.replace(/\s+/g, " ").trim();
    if (!NAME.test(name)) return { ok: false, problem: "A skill name is 2 to 40 letters, digits, spaces, apostrophes or hyphens." };
    if (reserved.has(key(name))) return { ok: false, problem: `“${name}” is already a built-in skill or action.` };
    if (!Array.isArray(rawSteps) || rawSteps.length < 1 || rawSteps.length > MAX_STEPS) return { ok: false, problem: `A skill has 1 to ${MAX_STEPS} steps.` };
    // No skills passed: a saved skill is plain steps, never a reference to another skill.
    const plan = validatePlan({ steps: rawSteps }, deps.catalog, []);
    if (!plan.ok) return plan;
    // Saved steps sit on disk in plain text: anything that looks like a key or token is refused, not stored.
    const json = JSON.stringify(plan.steps);
    if (redactSecrets(json) !== json) return { ok: false, problem: "A step contains something that looks like a password or key, so it can't be saved." };
    return { ok: true, skill: { name, steps: plan.steps, at: new Date(now()).toISOString() } };
  };

  const list = (): UserSkill[] => {
    const raw = readJsonFile(fs, deps.file);
    if (!Array.isArray(raw)) return [];
    const out: UserSkill[] = [];
    for (const item of raw as Partial<UserSkill>[]) {
      const checked = item && typeof item === "object" ? check(item.name, item.steps) : null;
      if (checked?.ok && !out.some((s) => key(s.name) === key(checked.skill.name))) out.push({ ...checked.skill, at: typeof item.at === "string" ? item.at : checked.skill.at });
    }
    return out.slice(-MAX_SKILLS);
  };

  /** Saves a new skill, or replaces the one with the same name. */
  const save = (name: string, steps: PlanStep[]): SaveResult => {
    const checked = check(name, steps);
    if (!checked.ok) return checked;
    const skills = list();
    const others = skills.filter((s) => key(s.name) !== key(checked.skill.name));
    if (others.length === skills.length && skills.length >= MAX_SKILLS) return { ok: false, problem: `You can keep up to ${MAX_SKILLS} skills. Remove one first.` };
    if (!writeJsonFile(fs, deps.file, [...others, checked.skill])) return { ok: false, problem: "The skill couldn't be saved to disk." };
    return checked;
  };

  const remove = (name: string): boolean => {
    const skills = list();
    const kept = skills.filter((s) => key(s.name) !== key(name));
    return kept.length < skills.length && writeJsonFile(fs, deps.file, kept);
  };

  /** Each saved skill as an agent-core Skill, for validatePlan/runPlan's `skills` (alongside SKILLBOOK). */
  const asSkills = (): Skill[] =>
    list().map((s) => ({
      id: key(s.name),
      description: `the user's saved routine “${s.name}”: ${s.steps.map((step) => step.action).join(", ")}`,
      params: z.strictObject({}),
      steps: () => structuredClone(s.steps),
      examples: [{}],
    }));

  return { list, save, remove, asSkills };
}
