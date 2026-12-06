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
      "kAXSelectedTextAttribute", // reading what is selected; setting a selection range to replace text is allowed
    ]) {
      expect([forbidden, code.includes(forbidden)]).toEqual([forbidden, false]);
    }
  });

  // Typing like a keyboard (user, 2026-12-06: "drop a prompt in the Claude chat") POSTS keys; it never reads them.
  test("keys are posted only by ax.type and the drawing clipboard keys, to the target app's process, from a private source", () => {
    const code = allHost();
    expect(code.match(/postToPid\(/g)?.length).toBe(3); // AX.type's key helper and text chunks, and Drawing's key helper
    expect(code).not.toMatch(/\.post\(tap:/); // never into the system-wide stream, where any app would get them
    expect(code).toContain("CGEventSource(stateID: .privateState)");
    expect(swift("Monitor.swift")).not.toContain("CGEvent(");
  });

  test("drawings: keys only into an Excalidraw window, and a password manager's clipboard is never saved or restored", () => {
    const d = swift("Drawing.swift");
    expect(d).toContain('range(of: "excalidraw", options: .caseInsensitive)');
    expect(d.indexOf("NOT_EXCALIDRAW")).toBeLessThan(d.indexOf("return { code, flags in")); // checked before any key
    expect(d).toContain("org.nspasteboard.ConcealedType");
    expect(d).toContain("item.setData(Data(), forType: transient)");
    expect(d.indexOf("let saved = try save()")).toBeLessThan(d.indexOf("let key = try target(")); // refused before acting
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
