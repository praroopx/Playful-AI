import { z } from "@desktop-agent/shared/zod";

/** Platform-neutral control roles; each executor maps them to its own (AX roles on macOS, UIA on Windows). */
export const ROLES = ["any", "button", "text_field", "checkbox", "menu_item", "link", "tab", "row", "window"] as const;
export type Role = (typeof ROLES)[number];

/**
 * A control named the way a person would name it ("the Send button"), resolved by the executor against the live
 * app immediately before acting. Never a ref from an old snapshot.
 */
export const SelectorSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  role: z.enum(ROLES).default("any"),
  match: z.enum(["exact", "contains"]).default("contains"),
  /** Which one, when several match (0 = first). Without it, several matches are ambiguous and stop the plan. */
  index: z.number().int().min(0).max(20).optional(),
});
export type Selector = z.output<typeof SelectorSchema>;
