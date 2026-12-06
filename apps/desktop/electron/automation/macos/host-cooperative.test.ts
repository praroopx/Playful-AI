import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { CATALOG } from "@desktop-agent/agent-core";
import { ACTIVITY_KINDS, type AutomationEvent, AutomationEventSchema } from "@desktop-agent/shared";
import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { AX_TARGET_BIN, HOST_BIN, buildHost } from "../../../native/build-host";
import { CooperativeControl } from "../cooperative";
import { HostClient } from "./host-client";
import { createHostUi } from "./host-ui";
// These tests open a small "reze-host test target" window on screen. They run only when asked
// (`bun run test:host`), so a plain `bun test` never pops a window up on the user's screen (user, 2026-12-06).
const windows = process.env.REZE_WINDOW_TESTS === "1";

// P3 end to end on real processes: reze-host's monitor → HostClient.onEvent → CooperativeControl → agent-core's
// pause → checkpoint → Continue/Stop, against the harmless fixture window. The "person" is the fixture changing
// itself (stdin "window"), so nothing touches the user's apps, pointer or keyboard. Needs macOS + Accessibility.
const mac = process.platform === "darwin";
if (mac) await buildHost();
const probe = mac ? new HostClient({ binary: HOST_BIN }) : null;
const trusted = probe ? (await probe.start()).axTrusted : false;
await probe?.stop();
const APP = path.basename(AX_TARGET_BIN);
const cleanup: (() => unknown)[] = [];
const cleanUp = async () => {
  for (const c of cleanup.splice(0)) await c();
  await Bun.sleep(200);
};
// Each test gets its own fixture: two fixtures share an app name, and the host would pick the older one.
beforeEach(cleanUp);
afterAll(cleanUp);

function fixture() {
  const child = spawn(AX_TARGET_BIN, [], { stdio: ["pipe", "pipe", "ignore"] });
  cleanup.push(() => child.kill());
  let bumps = 0;
  const ready = new Promise<void>((resolve) =>
    createInterface({ input: child.stdout! }).on("line", (l) => {
      if (l.startsWith("ready")) resolve();
      if (l.startsWith("bump ")) bumps++;
    }),
  );
  return { child, ready, bumps: () => bumps, command: (c: string) => child.stdin!.write(c + "\n") };
}

async function setup() {
  const f = fixture();
  await f.ready;
  await Bun.sleep(300);
  const host = new HostClient({ binary: HOST_BIN });
  cleanup.push(() => host.stop());
  const events: AutomationEvent[] = [];
  const control = new CooperativeControl({ host, emit: (e) => events.push(AutomationEventSchema.parse(e)) });
  const ui = createHostUi(host);
  let pressed = 0;
  const executor = {
    resolve: ui.resolve,
    observe: ui.observe,
    checkEffect: ui.checkEffect,
    execute: async (...args: Parameters<typeof ui.execute>) => {
      const result = await ui.execute(...args);
      // Right after the first real press, the fixture changes itself: to reze-host that is a person acting.
      if (++pressed === 1) {
        // 100 ms later: outside the 50 ms after Reze's own press, which is attributed to Reze (a change inside that
        // window is deliberately not counted; a known limitation).
        await Bun.sleep(100);
        f.command("window");
        await Bun.sleep(150); // the host notices within ~2–10 ms (P0b); give the event time to arrive
      }
      return result;
    },
  };
  const bump = { action: "click", args: { app: APP, target: { name: "Bump", role: "button", match: "exact" } } };
  const run = () => control.run({ catalog: CATALOG, executor, confirm: async () => true, neverRead: ["1Password"], signal: new AbortController().signal, plan: { steps: [bump, bump, bump] } });
  return { f, host, events, control, run };
}

describe.skipIf(!mac || !trusted || !windows)("Cooperative Control end to end (real reze-host + fixture)", () => {
  test("a change Reze did not make pauses the plan after exactly one press; Continue does the rest, never a press twice", async () => {
    const { f, events, control, run } = await setup();
    const r = await run();
    expect(r.stopped).toBe("paused");
    await Bun.sleep(200);
    expect(f.bumps()).toBe(1);
    expect(events[0]).toMatchObject({ type: "paused", done: [`Click “Bump” in ${APP}`] });
    // Usually the fixture's own change ("window"/"value"/"focus"/"app"); a real click by whoever is at the Mac is
    // caught by the counter backstop ("click") and pauses just the same.
    expect(ACTIVITY_KINDS).toContain((events[0] as { reason: (typeof ACTIVITY_KINDS)[number] }).reason);
    const id = control.pausedId!;
    expect((await control.resume({ id })).accepted).toBe(true);
    await Bun.sleep(200);
    expect(f.bumps()).toBe(3);
    expect(events.map((e) => e.type)).toEqual(["paused", "resumed", "ended"]);
    expect((await control.resume({ id })).accepted).toBe(false); // used up
  });

  test("Stop is terminal: no more presses, and Continue is refused", async () => {
    const { f, events, control, run } = await setup();
    await run();
    const id = control.pausedId!;
    expect(control.stop({ id })).toEqual({ accepted: true });
    expect((await control.resume({ id })).accepted).toBe(false);
    await Bun.sleep(300);
    expect(f.bumps()).toBe(1);
    expect(events.at(-1)).toMatchObject({ type: "ended", say: "Okay, I stopped that task." });
  });

  test("the target app quitting while paused: Continue finds nothing to act on and ends without pressing", async () => {
    const { f, events, control, run } = await setup();
    await run();
    const id = control.pausedId!;
    f.child.kill();
    await new Promise((r) => f.child.once("exit", r));
    expect((await control.resume({ id })).accepted).toBe(true);
    expect(f.bumps()).toBe(1);
    expect(events.at(-1)).toMatchObject({ type: "ended" });
    expect((events.at(-1) as { say: string }).say).toContain("Sorry");
  });
});
