import { describe, expect, test } from "bun:test";
import type { HostClient } from "./host-client";
import { createHostUi } from "./host-ui";

// "Drop a prompt in the Claude chat" (user, 2026-12-06): web chat boxes refuse a set value, so Reze types like a
// keyboard; sending (Return) happens only when the typed text reads back exactly. Fake host: no app is touched.
type Reply = { ok: true; result: Record<string, unknown> } | { ok: false; error: { code: string; message: string; retry: "safe" | "unsafe" } };
function host(replies: Record<string, Reply>) {
  const calls: string[] = [];
  const client = {
    request: async (method: string, params?: unknown) => {
      calls.push(`${method} ${JSON.stringify(params)}`);
      return replies[method] ?? { ok: false, error: { code: "UNKNOWN_METHOD", message: "no", retry: "safe" } };
    },
  } as unknown as HostClient;
  return { ui: createHostUi(client), calls };
}
const target = { handle: "g1.0", app: "Claude", role: "AXTextArea", name: "Reply to Claude" };
const args = (extra: object = {}) => ({ app: "Claude", target: { name: "Reply to Claude" }, text: "Write a haiku", ...extra });
const signal = new AbortController().signal;
const notSettable: Reply = { ok: false, error: { code: "NOT_SUPPORTED", message: "That element’s value can’t be set.", retry: "safe" } };

describe("type_text through reze-host", () => {
  test("a field that takes a set value is filled that way; no keystrokes", async () => {
    const { ui, calls } = host({ "ax.setValue": { ok: true, result: { verified: true } } });
    expect(await ui.execute("type_text", args(), signal, target)).toMatchObject({ ok: true, verified: true });
    expect(calls.map((c) => c.split(" ")[0])).toEqual(["ax.setValue"]);
  });

  test("a web chat box that refuses a set value is typed into like a keyboard", async () => {
    const { ui, calls } = host({ "ax.setValue": notSettable, "ax.type": { ok: true, result: { verified: true, submitted: false } } });
    expect(await ui.execute("type_text", args(), signal, target)).toMatchObject({ ok: true, verified: true });
    expect(calls[1]).toBe('ax.type {"element":"g1.0","text":"Write a haiku","submit":false}');
  });

  test("send: typed and sent in one step (keyboard, then Return)", async () => {
    const { ui, calls } = host({ "ax.type": { ok: true, result: { verified: true, submitted: true } } });
    expect(await ui.execute("type_text", args({ submit: true }), signal, target)).toMatchObject({ ok: true, detail: "Typed into Reply to Claude in Claude and sent it." });
    expect(calls).toEqual(['ax.type {"element":"g1.0","text":"Write a haiku","submit":true}']);
  });

  test("text that could not be checked is never sent, and says so", async () => {
    const { ui } = host({ "ax.type": { ok: true, result: { verified: false, submitted: false } } });
    expect(await ui.execute("type_text", args({ submit: true }), signal, target)).toMatchObject({
      ok: false,
      code: "NOT_VERIFIED",
      retry: "unsafe",
      message: "I typed into Reply to Claude in Claude but couldn’t check the text, so I didn’t send it.",
    });
  });

  test("a set value that failed in a way that may have acted is not followed by typing", async () => {
    const { ui, calls } = host({ "ax.setValue": { ok: false, error: { code: "ACTION_FAILED", message: "Setting the value failed.", retry: "unsafe" } } });
    expect(await ui.execute("type_text", args(), signal, target)).toMatchObject({ ok: false, code: "ACTION_FAILED" });
    expect(calls).toHaveLength(1);
  });
});

describe("after a pause", () => {
  test("a type-and-send step is never judged from the field (it may have been sent, or only typed)", async () => {
    const { ui, calls } = host({});
    expect(await ui.checkEffect("type_text", args({ submit: true }), signal, target)).toBe("unknown");
    expect(calls).toEqual([]);
  });
});
