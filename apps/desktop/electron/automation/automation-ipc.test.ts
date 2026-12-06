import { describe, expect, test } from "bun:test";
import { automationIpc } from "./automation-ipc";

const ID = "6f1c2d4e-8a9b-4c0d-9e1f-2a3b4c5d6e7f";
function control() {
  const calls: string[] = [];
  return {
    calls,
    resume: async (r: { id: string; uncertain?: string }) => (calls.push(`resume ${r.id} ${r.uncertain ?? "-"}`), { accepted: true, result: { secret: "screen text" } }),
    stop: (r: { id: string }) => (calls.push(`stop ${r.id}`), { accepted: true }),
  };
}

describe("automation IPC (Continue / Stop)", () => {
  test("an untrusted sender is refused before its input is even read, and main never acts", async () => {
    const c = control();
    const ipc = automationIpc((e: { trusted: boolean }) => e.trusted, c);
    await expect(ipc.resume({ trusted: false }, { id: ID })).rejects.toThrow("untrusted sender");
    expect(() => ipc.stop({ trusted: false }, { id: ID })).toThrow("untrusted sender");
    expect(c.calls).toEqual([]);
  });

  test("malformed requests are refused: not a uuid, extra keys (e.g. trying to clear the latch), unknown answers", async () => {
    const c = control();
    const ipc = automationIpc(() => true, c);
    for (const bad of [{ id: "1" }, { id: ID, clear: true }, { id: ID, uncertain: "maybe" }, { id: ID, force: true }, null, "id", [ID]]) {
      await expect(ipc.resume({}, bad)).rejects.toThrow();
    }
    for (const bad of [{ id: "x" }, { id: ID, extra: 1 }, {}]) expect(() => ipc.stop({}, bad)).toThrow();
    expect(c.calls).toEqual([]);
  });

  test("a valid request reaches main, and only {accepted} goes back to the page", async () => {
    const c = control();
    const ipc = automationIpc(() => true, c);
    expect(await ipc.resume({}, { id: ID, uncertain: "redo" })).toEqual({ accepted: true });
    expect(ipc.stop({}, { id: ID })).toEqual({ accepted: true });
    expect(c.calls).toEqual([`resume ${ID} redo`, `stop ${ID}`]);
  });
});
