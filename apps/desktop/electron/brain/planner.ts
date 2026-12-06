import { type ActionSpec, MAX_PLAN_STEPS, type NextStep, type Observation, type Planner, ROLES, type Replan, SKILLBOOK, type Skill } from "@desktop-agent/agent-core";
import { z } from "@desktop-agent/shared/zod";
import type { Brain, BrainMessage, ChatMessage, ToolCall, ToolSpec } from "./brain";
import { redactSecrets } from "./guard";
import { stripMarkdown } from "./sentences";

/** The catalog as brain tools: each action's arguments as a JSON Schema (input side, so defaults are optional). */
export function catalogTools(catalog: readonly ActionSpec<unknown>[]): ToolSpec[] {
  return catalog.map((spec) => {
    const parameters = z.toJSONSchema(spec.args, { io: "input" }) as Record<string, unknown>;
    delete parameters.$schema; // noise for the model
    return { name: spec.name, description: spec.description, parameters };
  });
}

export type BrainPlannerOptions = {
  brain: Brain;
  system: string;
  /** The conversation so far, ending with the user's request. */
  chat: ChatMessage[];
  tools: ToolSpec[];
  /** The tool call the brain made while answering the request: the task's first step. */
  first?: ToolCall;
};

/**
 * agent-core's Planner backed by the provider-neutral Brain. Every earlier step is replayed as a tool call and
 * its result (outcome and detail), so the brain re-plans after failures. A reply in words finishes the task.
 */
export function createBrainPlanner({ brain, system, chat, tools, first }: BrainPlannerOptions): Planner {
  return {
    async next(steps: Observation[], signal: AbortSignal): Promise<NextStep> {
      if (first && steps.length === 0) return { type: "act", action: first.name, args: first.args };
      const history: BrainMessage[] = [...chat];
      steps.forEach((step, i) => {
        const id = `step_${i + 1}`;
        history.push({ role: "assistant", content: "", toolCalls: [{ id, name: step.action, args: step.args }] });
        history.push({ role: "tool", toolCallId: id, content: `${step.outcome}: ${step.detail}` });
      });
      let text = "";
      for await (const event of brain.stream(system, history, signal, tools)) {
        if (event.type === "tool") return { type: "act", action: event.call.name, args: event.call.args }; // one step at a time
        if (event.type === "text") text += event.delta;
      }
      return { type: "finish", say: redactSecrets(stripMarkdown(text)).trim() || "Done." };
    },
  };
}

export const PLAN_TOOL = "submit_plan";
export const REMEMBER_TOOL = "remember";
export const FORGET_TOOL = "forget";
export const SAVE_SKILL_TOOL = "save_skill";
export const EXPLORE_TOOL = "explore";

/** "set_volume {level 0-100}", "play_pause {app=Music|Spotify}": one compact line per action for the plan tool. */
function signature(spec: { name: string; args: z.ZodType }): string {
  const schema = z.toJSONSchema(spec.args, { io: "input" }) as { properties?: Record<string, { enum?: string[]; minimum?: number; maximum?: number }>; required?: string[] };
  const fields = Object.entries(schema.properties ?? {}).map(([key, p]) => {
    const optional = schema.required?.includes(key) ? "" : "?";
    const values = p.enum ? `=${p.enum.join("|")}` : p.minimum !== undefined && p.maximum !== undefined ? ` ${p.minimum}-${p.maximum}` : "";
    return `${key}${optional}${values}`;
  });
  return `${spec.name} {${fields.join(", ")}}`;
}

/**
 * Plan mode's two tools (Task 10, R3): one call returns the whole task as a plan; `explore` hands genuinely
 * open-ended tasks to the step-by-step loop. Reads are not offered: plans never send screen contents back.
 */
export function planTools(catalog: readonly ActionSpec<unknown>[], userSkills: readonly Skill[] = []): ToolSpec[] {
  const actions = catalog.filter((s) => !s.read);
  const skills = [...SKILLBOOK, ...userSkills].map((k) => `${signature({ name: k.id, args: k.params })} ${k.description}`);
  return [
    {
      name: PLAN_TOOL,
      description:
        `Do a task on the user's computer; every step is checked and anything sensitive is confirmed by the user. ` +
        // R3 live: "open TextEdit and type hello world" came back as the open_app skill alone, dropping the typing.
        `Use a skill ONLY when it does the whole task by itself: send {skill, params}. Skills: ${skills.join("; ")}. ` +
        `For anything more, send {steps} run in order, covering every part of the request. Actions: ${actions.map(signature).join("; ")}. ` +
        `target = {name: the control's visible label, role?: ${ROLES.join("|")}, match?: contains|exact, index?: which one if several}. ` +
        `Optional per step: expect {frontmostApp} to check afterwards.`,
      parameters: {
        type: "object",
        properties: {
          // No enum: Groq rejects a call outside it before we see it (R3 live: skill "new_note"). agent-core checks the
          // name instead, and reads an action name here as that one step.
          skill: { type: "string" },
          params: { type: "object" },
          steps: {
            type: "array",
            minItems: 1,
            maxItems: MAX_PLAN_STEPS,
            items: {
              type: "object",
              properties: {
                action: { type: "string", enum: actions.map((s) => s.name) },
                args: { type: "object" },
                expect: { type: "object", properties: { frontmostApp: { type: "string" } } },
              },
              required: ["action", "args"],
            },
          },
        },
      },
    },
    {
      name: EXPLORE_TOOL,
      description: "Do the user's whole task one step at a time, looking at each result: for any task that needs reading an app or the screen (messages, a web page), whose later steps depend on what appears, or whose controls you can't know in advance. goal: the whole task in the user's words.",
      parameters: { type: "object", properties: { goal: { type: "string" } }, required: ["goal"] },
    },
    // Phase A: memory and saved skills. Each is confirmed by the user before anything is stored.
    {
      name: REMEMBER_TOOL,
      description: "Only when the user asks you to remember something about them (a preference, a fact): save it in one short sentence. They confirm it first.",
      parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    },
    {
      name: FORGET_TOOL,
      description: "When the user asks you to forget something you remembered: give a word or phrase from it.",
      parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
    },
    {
      name: SAVE_SKILL_TOOL,
      description: "When the user asks to save the task you just did as a routine they can run again by name. They confirm it first.",
      parameters: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    },
  ];
}

/**
 * agent-core's Replan backed by the brain: shows the plan it made, what ran, what failed (and a few nearby control
 * names), and asks for a corrected plan for what is left, or an answer in words when it can't be done.
 */
export function createReplanner(options: { brain: Brain; system: string; chat: ChatMessage[]; tools: ToolSpec[]; firstPlan: unknown }): Replan {
  let previous = options.firstPlan;
  const planTool = options.tools.filter((t) => t.name === PLAN_TOOL);
  return async (context, signal) => {
    const ran = context.done.filter((s) => s.outcome === "done").map((s) => s.action);
    const history: BrainMessage[] = [
      ...options.chat,
      // The expanded steps (not a skill reference), so the failure text matches steps the model can see.
      { role: "assistant", content: "", toolCalls: [{ id: `plan_${context.attempt}`, name: PLAN_TOOL, args: context.previousPlan ?? previous }] },
      {
        role: "tool",
        toolCallId: `plan_${context.attempt}`,
        content: `Ran: ${ran.join(", ") || "nothing"}. Stopped: ${context.failure} Send a corrected plan for what is left with ${PLAN_TOOL}, or answer in one sentence if it can't be done.`,
      },
    ];
    for await (const event of options.brain.stream(options.system, history, signal, planTool)) {
      if (event.type === "tool" && event.call.name === PLAN_TOOL) return (previous = event.call.args);
    }
    return null;
  };
}
