import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

// Cooperative Control privacy guard (P1): the activity monitor must never become a keylogger or a pointer tracker.
// Source scans, so they run on every OS and fail the moment a future change reaches for the wrong API.
const HOST = path.join(import.meta.dir, "../../../native/reze-host");
const swift = (file: string) => readFileSync(path.join(HOST, file), "utf8");
const allHost = () => readdirSync(HOST).filter((f) => f.endsWith(".swift")).map(swift).join("\n");

describe("reze-host never reads keys, text or pointer positions", () => {
  test("no event taps, input monitors, key codes, characters or pointer coordinates anywhere in the host", () => {
    const code = allHost();
    for (const forbidden of [
      "tapCreate",
      "CGEventTapCreate",
      "addGlobalMonitorForEvents",
      "addLocalMonitorForEvents",
      "CGRequestListenEventAccess",
      "keyboardEventKeycode",
      "KeyboardEventKeycode",
      "KeyboardGetUnicodeString",
      "charactersIgnoringModifiers",
      ".characters",
      "UCKeyTranslate",
      "mouseLocation",
      "kAXTitleChangedNotification",
      "kAXSelectedText",
    ]) {
      expect([forbidden, code.includes(forbidden)]).toEqual([forbidden, false]);
    }
  });

  test("the monitor reads exactly one attribute (is the target app in front?) and never a value, title or text", () => {
    const monitor = swift("Monitor.swift");
    expect(monitor.match(/CopyAttributeValue\(/g)).toHaveLength(1);
    expect(monitor).toContain("AXUIElementCopyAttributeValue(app, kAXFrontmostAttribute as CFString, &front)");
    for (const attr of ["kAXValueAttribute", "kAXTitleAttribute", "kAXDescriptionAttribute", "kAXSelectedTextAttribute"]) expect(monitor).not.toContain(attr);
  });

  test("activity leaves the host only through emit(), as a kind with no associated data", () => {
    const monitor = swift("Monitor.swift");
    expect(monitor.match(/Out\.send\(/g)).toHaveLength(1);
    expect(monitor).toContain('Out.send(["event": "activity", "kind": kind.rawValue, "at": ms - ms % 100])');
    const kinds = monitor.slice(monitor.indexOf("enum ActivityKind"), monitor.indexOf("final class Monitor"));
    expect(kinds).not.toMatch(/case \w+\(/); // no associated values: an event cannot carry content
  });
});

describe("the global key hook stays frozen to push-to-talk", () => {
  test("only push-to-talk.ts subscribes to uiohook", () => {
    const root = path.join(import.meta.dir, "../..");
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name) && !name.includes(".test.") && /require\("uiohook-napi"\)|from "uiohook-napi"|hook\.on\(/.test(readFileSync(full, "utf8"))) users.push(path.relative(root, full));
      }
    };
    walk(root);
    expect(users).toEqual(["voice/push-to-talk.ts"]);
  });
});
