import { expect, test } from "bun:test";
import { ActionRequestSchema } from "./agent";

test("an action request is provider-neutral, bounded and says whether it is sensitive", () => {
  const ok = ActionRequestSchema.safeParse({ intent: "open app", app: "Spotify", details: "play jazz", sensitive: false });
  expect(ok.success).toBe(true);
  expect(ActionRequestSchema.safeParse({ intent: "open app" }).success).toBe(false); // sensitive is required
  expect(ActionRequestSchema.safeParse({ intent: "", sensitive: false }).success).toBe(false);
  expect(ActionRequestSchema.safeParse({ intent: "x".repeat(201), sensitive: false }).success).toBe(false);
});

test("an optional summary carries the request in the user's words, trimmed and bounded", () => {
  const ok = ActionRequestSchema.safeParse({ intent: "open app", summary: "  open Spotify and play jazz ", sensitive: false });
  expect(ok.success && ok.data.summary).toBe("open Spotify and play jazz");
  expect(ActionRequestSchema.safeParse({ intent: "open app", summary: "x".repeat(201), sensitive: false }).success).toBe(false);
});
