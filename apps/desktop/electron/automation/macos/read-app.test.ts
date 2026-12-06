import { describe, expect, test } from "bun:test";
import { renderAppText } from "./read-app";

// The user wants Reze to read their messages and their browser (2026-12-06): a read now carries the window's text,
// not only control names. Password fields are never read and secrets are hidden.
const n = (depth: number, role: string, extra: Record<string, unknown> = {}) => ({ id: `g1.${depth}`, depth, role, ...extra });

describe("renderAppText", () => {
  test("messages and page text come through, with the controls to act on", () => {
    const text = renderAppText("WhatsApp", [
      n(0, "AXWindow", { name: "WhatsApp" }),
      n(1, "AXGroup"),
      n(2, "AXStaticText", { value: "Mom: Dinner at 8?" }),
      n(2, "AXStaticText", { value: "You: Yes!" }),
      n(2, "AXTextArea", { name: "Type a message", focused: true }),
      n(2, "AXButton", { name: "Send" }),
    ]);
    expect(text).toBe(
      ["WhatsApp’s window (what is on it, and controls for click and type_text):", 'window "WhatsApp"', "    text: Mom: Dinner at 8?", "    text: You: Yes!", '    text area "Type a message" [focused]', '    button "Send"'].join("\n"),
    );
  });

  test("a password field shows only that it is one; secrets in text are hidden; empty containers are skipped", () => {
    const text = renderAppText("Brave Browser", [
      n(0, "AXWebArea", { name: "Login" }),
      n(1, "AXGroup"),
      n(1, "AXSecureTextField", { name: "Password", secure: true }),
      n(1, "AXStaticText", { value: `token gsk_${"A1".repeat(20)}` }),
    ]);
    expect(text).toContain('password field "Password"');
    expect(text).not.toContain("A1A1");
    expect(text).not.toContain("group");
  });

  test("a long window is cut with a note, never sent whole", () => {
    const many = Array.from({ length: 1000 }, (_, i) => n(1, "AXStaticText", { value: `line ${i}` }));
    const text = renderAppText("Safari", [n(0, "AXWebArea", { name: "Page" }), ...many]);
    expect(text.length).toBeLessThanOrEqual(8_200);
    expect(text.endsWith("(There is more on screen; this is the start of it.)")).toBe(true);
  });
});
