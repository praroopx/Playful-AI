import type { z } from "@desktop-agent/shared/zod";

/** "auto" runs at once (reads and easily undone actions); "confirm" waits for Return in the panel. */
export type Risk = "auto" | "confirm";

/** The real element an action will act on, as the executor found it just before acting. */
export type Resolved = {
  /** Executor-private handle (an AX element id, an agent-desktop ref). */
  handle: string;
  app: string;
  role: string;
  /** The element's actual name: the confirmation shows this, never the model's words. */
  name: string;
  /** A password field: never typed into or read. */
  secure?: boolean;
};

/**
 * One thing Reze can do on the computer. The catalog is the whole list: anything not in it (a shell, free-form
 * AppleScript) cannot be asked for. Platform-neutral: an Executor (AppleScript, reze-host, agent-desktop, later
 * Windows) carries each action out by name.
 */
export type ActionSpec<Args = unknown> = {
  /** The tool name the brain calls, snake_case. */
  name: string;
  /** What it does, for the brain. */
  description: string;
  args: z.ZodType<Args>;
  risk: Risk;
  /** True for observations (reading an app): safe to retry once when the executor says so. */
  read?: boolean;
  /** True when the action works on one control named by a selector: the executor resolves it before acting. */
  targeted?: boolean;
  /** Creates something: it must not run twice with the same arguments in one task (re-plans included). */
  once?: boolean;
  /** For an "auto" action: true when THESE args need the user's OK anyway (a link that carries data, R5 review). */
  confirmIf?(args: Args): boolean;
  /** Where an executor exists for it ("darwin", "win32"); absent means every platform. */
  platforms?: readonly string[];
  /** Plain words for the confirmation and the log, imperative: "Click “Send” in Mail". `target` is the real element. */
  describe(args: Args, target?: Resolved): string;
};

/** Keeps each action's argument type tied to its schema. */
export const defineAction = <Args>(spec: ActionSpec<Args>): ActionSpec<Args> => spec;
