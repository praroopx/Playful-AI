import { expect, test } from "bun:test";
import type { ActionRequest } from "@desktop-agent/shared";
import { actionFallback } from "./replies";

const req = (r: Partial<ActionRequest> & { intent: string }): ActionRequest => ({ sensitive: false, ...r });
const TAIL = ", but controlling your Mac is coming soon.";

test.each([
  ["uses the model's summary", [req({ intent: "open app", app: "Spotify", summary: "open Spotify and play jazz" })], `I can’t open Spotify and play jazz yet${TAIL}`],
  ["lowercases a capitalised summary and drops its full stop", [req({ intent: "x", summary: "Open Spotify." })], `I can’t open Spotify yet${TAIL}`],
  ["puts the app in place of a generic 'app'", [req({ intent: "open app", app: "Spotify" })], `I can’t open Spotify yet${TAIL}`],
  ["a bare verb takes the app as its object", [req({ intent: "quit", app: "Safari" })], `I can’t quit Safari yet${TAIL}`],
  ["otherwise says where", [req({ intent: "play jazz", app: "Spotify" })], `I can’t play jazz in Spotify yet${TAIL}`],
  ["no app: the intent alone", [req({ intent: "delete my screenshots", sensitive: true })], `I can’t delete my screenshots yet${TAIL}`],
  [
    "joins several with 'and'",
    [req({ intent: "open app", app: "Spotify" }), req({ intent: "play jazz", summary: "play some jazz" })],
    `I can’t open Spotify and play some jazz yet${TAIL}`,
  ],
  ["says a repeated request once", [req({ intent: "open app", app: "Spotify" }), req({ intent: "open app", app: "Spotify" })], `I can’t open Spotify yet${TAIL}`],
] as const)("%s", (_, requests, expected) => {
  expect(actionFallback([...requests])).toBe(expected);
});

test("never produces the old 'open app in Spotify' template", () => {
  expect(actionFallback([req({ intent: "open app", app: "Spotify" })])).not.toContain("app in");
});

test("nothing requested, nothing said", () => {
  expect(actionFallback([])).toBe("");
});
