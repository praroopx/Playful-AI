import { describe, expect, test } from "bun:test";
import { SelectorSchema } from "@desktop-agent/agent-core";
import { type Candidate, pick } from "./select";

const sel = (s: Record<string, unknown>) => SelectorSchema.parse(s);
const any = () => true;
const buttons = (role: string, family: string) => family === "any" || (family === "button" && role === "AXButton");
const c = (name: string, role = "AXButton", extra: Partial<Candidate> = {}): Candidate => ({ handle: name, role, name, ...extra });

describe("pick", () => {
  test("one match is chosen; its real name and role become the target", () => {
    expect(pick("Mail", [c("Send")], sel({ name: "send" }), any)).toEqual({ ok: true, target: { handle: "Send", app: "Mail", role: "AXButton", name: "Send" } });
  });
  test("several matches: one exact name wins; otherwise it is ambiguous and lists them", () => {
    expect(pick("Mail", [c("Reply"), c("Reply All")], sel({ name: "reply" }), any)).toMatchObject({ ok: true, target: { name: "Reply" } });
    expect(pick("Mail", [c("Reply All"), c("Reply Later")], sel({ name: "reply" }), any)).toMatchObject({
      ok: false,
      code: "AMBIGUOUS",
      candidates: ["Reply All", "Reply Later"],
    });
  });
  test("index chooses among several; out of range is not found", () => {
    expect(pick("X", [c("Row"), c("Row")], sel({ name: "row", index: 1 }), any)).toMatchObject({ ok: true });
    expect(pick("X", [c("Row")], sel({ name: "row", index: 3 }), any)).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });
  test("role families filter; not found lists up to 10 nearby names of the same family", () => {
    const nearby = Array.from({ length: 15 }, (_, i) => c(`B${i}`)).concat([c("Field", "AXTextField")]);
    const r = pick("X", [c("Send", "AXTextField")], sel({ name: "send", role: "button" }), buttons, nearby);
    expect(r).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(!r.ok && r.candidates).toHaveLength(10);
    expect(!r.ok && r.candidates).not.toContain("Field");
  });
  test("exact match mode, greyed-out controls and password fields", () => {
    expect(pick("X", [c("Send later")], sel({ name: "send", match: "exact" }), any)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(pick("X", [c("Send", "AXButton", { enabled: false })], sel({ name: "send" }), any)).toMatchObject({ ok: false, code: "NOT_ACTIONABLE" });
    expect(pick("X", [c("Password", "AXSecureTextField", { secure: true })], sel({ name: "password" }), any)).toMatchObject({ ok: true, target: { secure: true } });
  });

  test("names sent back for re-planning are capped at 80 characters and stripped of control characters", () => {
    const r = pick("X", [], SelectorSchema.parse({ name: "zz" }), any, [c("A".repeat(10_000)), c("B\u202Ead\u0007")]);
    expect(!r.ok && r.candidates).toEqual(["A".repeat(80), "Bad"]);
  });
});
