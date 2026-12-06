import { describe, expect, test } from "bun:test";
import { SelectorSchema } from "@desktop-agent/agent-core";
import type { RunOptions, RunResult } from "../run";
import { createDesktopActions, renderTree } from "./agent-desktop";

type Call = { file: string; args: string[]; options?: RunOptions };
const BIN = { binary: "/x/agent-desktop-darwin-arm64", helper: "/x/helper", home: "/data/agent-desktop" };
const signal = new AbortController().signal;
const ok = (data: unknown): RunResult => ({ ok: true, stdout: JSON.stringify({ version: "2.7", ok: true, data }) });
const err = (code: string, retry = "unsafe"): RunResult => ({
  ok: false,
  kind: "failed",
  code: 1,
  stderr: "",
  stdout: JSON.stringify({ version: "2.7", ok: false, error: { code, message: "raw", disposition: { retry } } }),
});
const TREE = {
  role: "window",
  name: "notes.txt",
  children: [
    { role: "textfield", ref_id: "@s1:e2", value: "hello gsk_abcdEFGH1234ijklMNOP5678qrstUVWX", states: ["focused"] },
    { role: "button", ref_id: "@s1:e5", name: "Send" },
    { role: "button", ref_id: "@s1:e6", name: "Delete", states: ["disabled"] },
  ],
};
function fake(answers: Record<string, RunResult[]>) {
  const calls: Call[] = [];
  return {
    calls,
    run: async (file: string, args: string[], _signal: AbortSignal, options?: RunOptions) => {
      calls.push({ file, args, options });
      return answers[args[0]!]?.shift() ?? ok({});
    },
  };
}
const target = (name: string, extra = {}) => SelectorSchema.parse({ name, ...extra });

describe("agent-desktop adapter (fallback)", () => {
  test("runs the native binary headless with its helper and a private state folder, never the Node launcher", async () => {
    const f = fake({ snapshot: [ok({ tree: TREE, complete: true })] });
    await createDesktopActions(f.run, BIN).handlers.read_app!({ app: "TextEdit" }, signal);
    expect(f.calls[0]).toMatchObject({ file: BIN.binary, args: ["snapshot", "--app", "TextEdit", "-i", "--compact"] });
    expect(f.calls[0]!.options?.env).toEqual({ AGENT_DESKTOP_MACOS_HELPER_PATH: "/x/helper", AGENT_DESKTOP_HOME: "/data/agent-desktop" });
    expect(f.calls[0]!.args).not.toContain("--headed");
  });

  test("read_app (exploration only) gives a compact list of controls, with secrets hidden", async () => {
    const f = fake({ snapshot: [ok({ tree: TREE, complete: true })] });
    const result = await createDesktopActions(f.run, BIN).handlers.read_app!({ app: "TextEdit" }, signal);
    const text = result.ok ? result.detail : "";
    expect(text).toContain('button "Send"');
    expect(text).toContain("[disabled]");
    expect(text).not.toContain("hello"); // field values never go to the model, only names and roles
    expect(text).not.toContain("gsk_");
  });

  test("a selector resolves through find to the one real control; role families and exact matching apply", async () => {
    const matches = [
      { ref_id: "@s2:e1", role: "button", name: "Send", states: [] },
      { ref_id: "@s2:e2", role: "textfield", name: "Send to", states: [] },
    ];
    const f = fake({ find: [ok({ matches }), ok({ matches })] });
    const actions = createDesktopActions(f.run, BIN);
    expect(await actions.resolve("click", { app: "Mail", target: target("send", { role: "button" }) }, signal)).toEqual({
      ok: true,
      target: { handle: "@s2:e1", app: "Mail", role: "button", name: "Send" },
    });
    expect(f.calls[0]!.args).toEqual(["find", "--app", "Mail", "--name", "send"]);
    expect(await actions.resolve("click", { app: "Mail", target: target("send") }, signal)).toMatchObject({ ok: true, target: { name: "Send" } }); // the exact name wins
  });

  test("click acts on the resolved handle; typing replaces the value through stdin and must read back exactly", async () => {
    const f = fake({ click: [ok({ effect: "observed" })], "set-value": [ok({})], get: [ok({ value: "secret words" })] });
    const { handlers } = createDesktopActions(f.run, BIN);
    const send = { handle: "@s2:e1", app: "Mail", role: "button", name: "Send" };
    expect(await handlers.click!({ app: "Mail" }, signal, send)).toEqual({ ok: true, detail: "Clicked “Send” in Mail, and the app changed." });
    expect(f.calls[0]!.args).toEqual(["click", "@s2:e1"]);
    const field = { handle: "@s2:e2", app: "TextEdit", role: "textfield", name: "Body" };
    expect(await handlers.type_text!({ app: "TextEdit", text: "secret words" }, signal, field)).toEqual({ ok: true, detail: "Typed into Body in TextEdit.", verified: true });
    const typeCall = f.calls.find((c) => c.args[0] === "set-value")!;
    expect(typeCall.args).toEqual(["set-value", "@s2:e2", "--stdin"]);
    expect(typeCall.options?.input).toBe("secret words");
  });

  test("text that does not read back is reported unverified; an unresolved action never runs", async () => {
    const f = fake({ "set-value": [ok({})], get: [ok({ value: "hi and more" })] }); // contains the text, but is not it
    const { handlers } = createDesktopActions(f.run, BIN);
    expect(await handlers.type_text!({ app: "T", text: "hi" }, signal, { handle: "@s:e1", app: "T", role: "textfield", name: "F" })).toMatchObject({ ok: true, verified: false });
    expect(await handlers.click!({ app: "T" }, signal)).toMatchObject({ ok: false, code: "NOT_RESOLVED" });
  });

  test("its errors become plain words, and only its own 'safe' marks a step safe to retry", async () => {
    const read = (r: RunResult) => createDesktopActions(fake({ snapshot: [r] }).run, BIN).handlers.read_app!({ app: "TextEdit" }, signal);
    expect(await read(err("WINDOW_NOT_FOUND", "safe"))).toEqual({ ok: false, code: "WINDOW_NOT_FOUND", message: "TextEdit’s window isn’t in front. Open it first.", retry: "safe" });
    expect(await read(err("SOMETHING_NEW"))).toMatchObject({ code: "SOMETHING_NEW", message: "TextEdit didn’t respond as expected." });
    expect(await read({ ok: false, kind: "timeout", code: null, stderr: "", stdout: "" })).toMatchObject({ code: "TIMEOUT" });
  });
});

describe("renderTree", () => {
  test("long trees are cut at the line budget with a note, so one read cannot blow the brain's token limit", () => {
    const big = { role: "window", children: Array.from({ length: 300 }, (_, i) => ({ role: "button", ref_id: `@s1:e${i}`, name: `B${i}` })) };
    const lines = renderTree(big, 50).split("\n");
    expect(lines).toHaveLength(51);
    expect(lines.at(-1)).toBe("(251 more not shown)");
  });
});
