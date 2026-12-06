import { describe, expect, test } from "bun:test";
import { type AutomationEvent, AutomationEventSchema } from "@desktop-agent/shared";
import { type KeyPress, createConfirmGate, deliberateReturn } from "./confirm";

function setup() {
  const events: AutomationEvent[] = [];
  const pending = new Map<number, { fn: () => void; ms: number }>();
  let n = 0;
  const gate = createConfirmGate({
    emit: (e) => events.push(AutomationEventSchema.parse(e)),
    timers: { set: (fn, ms) => (pending.set(++n, { fn, ms }), n), clear: (h) => pending.delete(h as number) },
  });
  const fireAll = () => [...pending.entries()].forEach(([k, t]) => (pending.delete(k), t.fn()));
  const closed = (id: string) => events.filter((e) => e.type === "confirm-closed" && e.id === id).length;
  return { gate, events, pending, fireAll, closed };
}
const live = () => new AbortController().signal;

describe("confirm gate (R5)", () => {
  test("emits a validated confirm event and resolves true only on yes with the pending id", async () => {
    const s = setup();
    const p = s.gate.confirm("Click “Send” in Mail", live());
    const id = s.gate.pendingId!;
    expect(s.events).toEqual([{ type: "confirm", id, text: "Click “Send” in Mail" }]);
    expect(s.gate.answer({ id, yes: true })).toEqual({ accepted: true });
    expect(await p).toBe(true);
    expect(s.events.at(-1)).toEqual({ type: "confirm-closed", id });
    expect(s.gate.pendingId).toBeNull();
    expect(s.pending.size).toBe(0); // timer cleared
  });

  test("yes:false resolves false (accepted)", async () => {
    const s = setup();
    const p = s.gate.confirm("x", live());
    expect(s.gate.answer({ id: s.gate.pendingId!, yes: false })).toEqual({ accepted: true });
    expect(await p).toBe(false);
  });

  test("a wrong id, a second answer, or no pending is refused", async () => {
    const s = setup();
    expect(s.gate.answer({ id: crypto.randomUUID(), yes: true })).toEqual({ accepted: false });
    const p = s.gate.confirm("x", live());
    const id = s.gate.pendingId!;
    expect(s.gate.answer({ id: crypto.randomUUID(), yes: true })).toEqual({ accepted: false });
    expect(s.gate.pendingId).toBe(id);
    expect(s.gate.answer({ id, yes: false })).toEqual({ accepted: true });
    expect(s.gate.answer({ id, yes: true })).toEqual({ accepted: false });
    expect(await p).toBe(false);
    expect(s.closed(id)).toBe(1);
  });

  test("times out as no after 60 s by default, closing once", async () => {
    const s = setup();
    const p = s.gate.confirm("x", live());
    const id = s.gate.pendingId!;
    expect([...s.pending.values()][0]!.ms).toBe(60_000);
    s.fireAll();
    expect(await p).toBe(false);
    expect(s.gate.answer({ id, yes: true })).toEqual({ accepted: false });
    expect(s.closed(id)).toBe(1);
  });

  test("an abort during the wait resolves false; an already-aborted signal resolves false at once with no event", async () => {
    const s = setup();
    const c = new AbortController();
    const p = s.gate.confirm("x", c.signal);
    const id = s.gate.pendingId!;
    c.abort();
    expect(await p).toBe(false);
    expect(s.closed(id)).toBe(1);
    expect(s.pending.size).toBe(0);

    const t = setup();
    const done = new AbortController();
    done.abort();
    expect(await t.gate.confirm("x", done.signal)).toBe(false);
    expect(t.events).toEqual([]);
    expect(t.gate.pendingId).toBeNull();
  });

  test("a new confirmation first closes the old one as no", async () => {
    const s = setup();
    const first = s.gate.confirm("one", live());
    const a = s.gate.pendingId!;
    const second = s.gate.confirm("two", live());
    const b = s.gate.pendingId!;
    expect(b).not.toBe(a);
    expect(await first).toBe(false);
    expect(s.events.map((e) => e.type)).toEqual(["confirm", "confirm-closed", "confirm"]);
    expect(s.gate.answer({ id: a, yes: true })).toEqual({ accepted: false });
    expect(s.gate.answer({ id: b, yes: true })).toEqual({ accepted: true });
    expect(await second).toBe(true);
    expect(s.closed(a)).toBe(1);
    expect(s.closed(b)).toBe(1);
  });

  test("text holding a secret is never shown as “[hidden]” and approved: it is a no, with no card", async () => {
    const s = setup();
    expect(await s.gate.confirm(`Type “gsk_${"A1".repeat(15)}” into Notes`, live())).toBe(false);
    expect(s.events).toEqual([]);
  });

  // The user must see exactly what they approve: text too long to show whole is never asked about, it is a "no".
  test("text longer than the card can carry (200) is refused at once, with no card", async () => {
    const s = setup();
    expect(await s.gate.confirm("y".repeat(201), live())).toBe(false);
    expect(s.events).toEqual([]);
    expect(s.gate.pendingId).toBeNull();
  });
});

// Review finding 4: main does not take the page's word for "yes"; it checks the panel's real key presses.
describe("main's own Return check", () => {
  const SHOWN = 10_000;
  const ret = (at: number, extra: Partial<KeyPress> = {}): KeyPress => ({ at, key: "Enter", repeat: false, modified: false, ...extra });
  const other = (at: number): KeyPress => ({ at, key: "other", repeat: false, modified: false });

  test("a plain, fresh Return at least 400 ms after the card, with no other key in the 800 ms before it, is deliberate", () => {
    expect(deliberateReturn([ret(SHOWN + 500)], SHOWN)).toBe(true);
    expect(deliberateReturn([other(SHOWN + 100), ret(SHOWN + 1_000)], SHOWN)).toBe(true);
  });

  test("too soon, held down, with a modifier, after typing, or no Return at all is not", () => {
    expect(deliberateReturn([ret(SHOWN + 300)], SHOWN)).toBe(false);
    expect(deliberateReturn([ret(SHOWN + 500, { repeat: true })], SHOWN)).toBe(false);
    expect(deliberateReturn([ret(SHOWN + 500, { modified: true })], SHOWN)).toBe(false);
    expect(deliberateReturn([other(SHOWN + 600), ret(SHOWN + 900)], SHOWN)).toBe(false); // still typing
    expect(deliberateReturn([other(SHOWN + 600)], SHOWN)).toBe(false);
    expect(deliberateReturn([ret(SHOWN - 50)], SHOWN)).toBe(false); // a Return from before the card
  });

  test("with the key record wired in, a yes without a deliberate Return is refused and the question stays open", async () => {
    const keys: KeyPress[] = [];
    let clock = SHOWN;
    const events: AutomationEvent[] = [];
    const gate = createConfirmGate({ emit: (e) => events.push(e), keys: { now: () => clock, seen: () => keys } });
    const answer = gate.confirm("Click “Delete” in Mail", new AbortController().signal);
    const id = gate.pendingId!;
    clock += 600;
    expect(gate.answer({ id, yes: true })).toEqual({ accepted: false }); // the page said yes; nobody pressed Return
    expect(gate.pendingId).toBe(id);
    keys.push(ret(clock));
    expect(gate.answer({ id, yes: true })).toEqual({ accepted: true });
    expect(await answer).toBe(true);
    expect(gate.answer({ id, yes: false })).toEqual({ accepted: false });
  });

  test("no never needs a key: Cancel and Escape always count", async () => {
    const gate = createConfirmGate({ emit: () => {}, keys: { now: () => SHOWN, seen: () => [] } });
    const answer = gate.confirm("x", new AbortController().signal);
    expect(gate.answer({ id: gate.pendingId!, yes: false })).toEqual({ accepted: true });
    expect(await answer).toBe(false);
  });
});
