import { describe, expect, test } from "bun:test";
import { createPushToTalk, type PushToTalkDeps } from "./push-to-talk";

type Listener = (event: { keycode: number; altKey: boolean }) => void;
const KEYS = { Space: 57, Alt: 56, AltRight: 3640 };

function fakes(options: { platform?: NodeJS.Platform; trusted?: boolean; hookStartThrows?: boolean; registers?: boolean } = {}) {
  const calls: string[] = [];
  const listeners: Record<string, Listener[]> = { keydown: [], keyup: [] };
  let shortcut: (() => void) | null = null;
  let quit: (() => void) | null = null;
  let clock = 0;
  let trusted = options.trusted ?? true;
  let timers: { at: number; run: () => void }[] = [];
  const deps: PushToTalkDeps = {
    platform: options.platform ?? "darwin",
    keys: KEYS,
    now: () => clock,
    later: (run, ms) => void timers.push({ at: clock + ms, run }),
    isTrusted: (prompt) => {
      calls.push(`isTrusted(${prompt})`);
      return trusted;
    },
    register: (accelerator, callback) => {
      calls.push(`register ${accelerator}`);
      shortcut = callback;
      return options.registers ?? true;
    },
    unregister: (accelerator) => calls.push(`unregister ${accelerator}`),
    hook: {
      on: (event, listener) => listeners[event].push(listener),
      off: (event, listener) => (listeners[event] = listeners[event].filter((l) => l !== listener)),
      start: () => {
        calls.push("hook.start");
        if (options.hookStartThrows) throw new Error("Accessibility API is disabled");
      },
      stop: () => calls.push("hook.stop"),
    },
    onQuit: (listener) => {
      quit = listener;
      return () => (quit = null);
    },
  };
  const outputs: string[] = [];
  const handlers = { onStart: () => outputs.push("start"), onStop: () => outputs.push("stop"), onCancel: () => outputs.push("cancel") };
  const key = (type: "keydown" | "keyup", keycode: number, altKey = false, at = clock) => {
    clock = at;
    for (const l of listeners[type]) l({ keycode, altKey });
  };
  return {
    deps,
    handlers,
    calls,
    outputs,
    key,
    press: (at = clock) => {
      clock = at;
      shortcut?.();
    },
    advance: (to: number) => {
      clock = to;
      const due = timers.filter((t) => t.at <= to);
      timers = timers.filter((t) => t.at > to);
      for (const t of due) t.run();
    },
    quit: () => quit?.(),
    listenerCount: () => listeners.keydown.length + listeners.keyup.length,
    trust: (value: boolean) => (trusted = value),
  };
}

describe("createPushToTalk", () => {
  test("macOS with Accessibility: hold mode, never prompts, swallows the shortcut", () => {
    const f = fakes();
    const ptt = createPushToTalk(f.handlers, f.deps);
    expect(ptt.mode).toBe("hold");
    expect(ptt.registered).toBe(true);
    expect(f.calls).toEqual(["isTrusted(false)", "hook.start", "register Alt+Space"]);
    f.key("keydown", KEYS.Space, true, 0);
    f.press(); // the shortcut fires too; in hold mode it only swallows the keystroke
    f.key("keyup", KEYS.Space, false, 600);
    expect(f.outputs).toEqual(["start", "stop"]);
  });

  test("macOS without Accessibility: toggle mode and the hook is never started", () => {
    const f = fakes({ trusted: false });
    const ptt = createPushToTalk(f.handlers, f.deps);
    expect(ptt.mode).toBe("toggle");
    expect(f.calls).not.toContain("hook.start");
    f.press();
    f.press();
    expect(f.outputs).toEqual(["start", "stop"]);
  });

  test("a hook that fails to start falls back to toggle and leaves no listeners", () => {
    const f = fakes({ platform: "win32", hookStartThrows: true });
    const ptt = createPushToTalk(f.handlers, f.deps);
    expect(ptt.mode).toBe("toggle");
    expect(f.listenerCount()).toBe(0);
  });

  test("Windows needs no permission check", () => {
    const f = fakes({ platform: "win32", trusted: false });
    expect(createPushToTalk(f.handlers, f.deps).mode).toBe("hold");
    expect(f.calls).not.toContain("isTrusted(false)");
  });

  test("restart switches to hold mode once Accessibility is granted, and reports the change", () => {
    const f = fakes({ trusted: false });
    const ptt = createPushToTalk(f.handlers, f.deps);
    expect(ptt.restart()).toBe(false); // still not trusted: nothing changed
    f.trust(true);
    expect(ptt.restart()).toBe(true);
    expect(ptt.mode).toBe("hold");
    f.key("keydown", KEYS.Space, true, 0);
    f.key("keyup", KEYS.Alt, false, 500);
    expect(f.outputs).toEqual(["start", "stop"]);
    expect(f.calls.filter((c) => c.startsWith("register"))).toHaveLength(1); // the shortcut stays registered
  });

  test("restart while nothing changed leaves a turn in progress alone (review finding 1)", () => {
    const toggle = fakes({ trusted: false });
    const t = createPushToTalk(toggle.handlers, toggle.deps);
    toggle.press(0);
    expect(t.restart()).toBe(false); // the Accessibility watcher ticks while the user is talking
    toggle.press(3000);
    expect(toggle.outputs).toEqual(["start", "stop"]);

    const hold = fakes();
    const h = createPushToTalk(hold.handlers, hold.deps);
    hold.key("keydown", KEYS.Space, true, 0);
    const startsBefore = hold.calls.filter((c) => c === "hook.start").length;
    expect(h.restart()).toBe(false);
    expect(hold.calls.filter((c) => c === "hook.start").length).toBe(startsBefore); // the hook was not bounced
    hold.key("keyup", KEYS.Space, false, 800);
    expect(hold.outputs).toEqual(["start", "stop"]);
  });

  test("a forced restart (after sleep) re-creates the hook and frees the key", () => {
    const f = fakes();
    const ptt = createPushToTalk(f.handlers, f.deps);
    f.key("keydown", KEYS.Space, true, 0);
    ptt.restart({ force: true });
    expect(f.calls.filter((c) => c === "hook.start")).toHaveLength(2);
    f.key("keydown", KEYS.Space, true, 5000); // the release during sleep was lost; a new press starts again
    expect(f.outputs).toEqual(["start", "start"]);
  });

  test("sessionEnded frees a toggled-on key so the next press starts", () => {
    const f = fakes({ trusted: false });
    const ptt = createPushToTalk(f.handlers, f.deps);
    f.press();
    ptt.sessionEnded();
    f.press();
    expect(f.outputs).toEqual(["start", "start"]);
  });

  test("requestAccess prompts only when asked", () => {
    const f = fakes({ trusted: false });
    const ptt = createPushToTalk(f.handlers, f.deps);
    expect(ptt.requestAccess()).toBe(false);
    expect(f.calls).toContain("isTrusted(true)");
  });

  test("dispose (twice, or on quit) unregisters, stops the hook and removes listeners", () => {
    const f = fakes();
    const ptt = createPushToTalk(f.handlers, f.deps);
    f.quit();
    ptt.dispose();
    expect(f.calls.filter((c) => c === "unregister Alt+Space")).toHaveLength(1);
    expect(f.calls.filter((c) => c === "hook.stop")).toHaveLength(1);
    expect(f.listenerCount()).toBe(0);
  });

  test("a shortcut owned by another app is reported", () => {
    const f = fakes({ registers: false });
    expect(createPushToTalk(f.handlers, f.deps).registered).toBe(false);
  });

  describe("Secure Input (password fields): the hook misses Space, the shortcut still fires", () => {
    test("the shortcut alone starts a hold after 100 ms, and releasing Option stops it", () => {
      const f = fakes();
      createPushToTalk(f.handlers, f.deps);
      f.press(0);
      f.advance(50);
      expect(f.outputs).toEqual([]); // still waiting for the hook's own Space press
      f.advance(100);
      expect(f.outputs).toEqual(["start"]);
      f.key("keyup", KEYS.Alt, false, 900);
      expect(f.outputs).toEqual(["start", "stop"]);
    });

    test("a quick tap released before the check never starts a recording (found in the macOS spike)", () => {
      const f = fakes();
      createPushToTalk(f.handlers, f.deps);
      f.press(0);
      f.key("keyup", KEYS.Alt, false, 60); // released before the 100 ms check
      f.advance(100);
      expect(f.outputs).toEqual([]);
      f.key("keydown", KEYS.Space, true, 2000); // and the next normal press still works
      expect(f.outputs).toEqual(["start"]);
    });

    test("a normal press is never counted twice, whichever of the two signals comes first", () => {
      const hookFirst = fakes();
      createPushToTalk(hookFirst.handlers, hookFirst.deps);
      hookFirst.key("keydown", KEYS.Space, true, 0);
      hookFirst.press(3);
      hookFirst.advance(200);
      expect(hookFirst.outputs).toEqual(["start"]);

      const shortcutFirst = fakes();
      createPushToTalk(shortcutFirst.handlers, shortcutFirst.deps);
      shortcutFirst.press(0);
      shortcutFirst.key("keydown", KEYS.Space, true, 30);
      shortcutFirst.advance(200);
      expect(shortcutFirst.outputs).toEqual(["start"]);
    });

    test("toggle mode keeps its own behaviour (no fallback timer)", () => {
      const f = fakes({ trusted: false });
      createPushToTalk(f.handlers, f.deps);
      f.press(0);
      f.advance(500);
      expect(f.outputs).toEqual(["start"]);
    });
  });
});
