import { describe, expect, test } from "bun:test";
import type { Executor } from "@desktop-agent/agent-core";
import { NEVER_READ, permissionLine, withPermissionWords } from "./permissions";

const names = { "com.apple.Music": "Music", "com.apple.mail": "Mail", "com.apple.Notes": "Notes" };

describe("permissionLine", () => {
  test("nothing missing → null (granted, not-running, no automation at all)", () => {
    expect(permissionLine({ accessibility: true })).toBeNull();
    expect(permissionLine({ accessibility: true, automation: { "com.apple.Music": "granted", "com.apple.mail": "not-running" }, names })).toBeNull();
  });

  test("Accessibility missing comes first, whatever else is reported", () => {
    expect(permissionLine({ accessibility: false, automation: { "com.apple.Music": "denied" }, names })).toBe(
      "I need the Accessibility permission to use your apps. Open System Settings → Privacy & Security → Accessibility and turn on Playful AI.",
    );
  });

  test("denied names every blocked app", () => {
    expect(permissionLine({ accessibility: true, automation: { "com.apple.Music": "denied" }, names })).toBe(
      "macOS blocked me from controlling Music. Allow it in System Settings → Privacy & Security → Automation.",
    );
    expect(permissionLine({ accessibility: true, automation: { "com.apple.Music": "denied", "com.apple.mail": "denied", "com.apple.Notes": "denied" }, names })).toBe(
      "macOS blocked me from controlling Music, Mail and Notes. Allow it in System Settings → Privacy & Security → Automation.",
    );
  });

  test("not-determined says macOS will ask (denied wins over it)", () => {
    expect(permissionLine({ accessibility: true, automation: { "com.apple.Music": "not-determined", "com.apple.mail": "not-determined" }, names })).toBe(
      "macOS will ask whether I may control Music and Mail. Click OK so I can do it.",
    );
    expect(permissionLine({ accessibility: true, automation: { "com.apple.Music": "not-determined", "com.apple.mail": "denied" }, names })).toStartWith("macOS blocked me from controlling Mail.");
  });

  test("unknown(status) says it couldn't check; a missing name falls back to the bundle id", () => {
    expect(permissionLine({ accessibility: true, automation: { "com.spotify.client": "unknown(-600)" } })).toBe(
      "I couldn’t check whether I may control com.spotify.client. If it doesn’t work, look in System Settings → Privacy & Security → Automation.",
    );
  });
});

describe("withPermissionWords", () => {
  const failing = (code: string): Executor => ({
    execute: async () => ({ ok: false, code, message: "raw", retry: "safe" }),
    resolve: async () => ({ ok: false, code, message: "raw", retry: "safe" }),
  });
  const signal = new AbortController().signal;

  test("a missing permission becomes the plain sentence; the code and retry stay as they were", async () => {
    const ax = await withPermissionWords(failing("ACCESSIBILITY_DENIED")).execute("click", { app: "Mail" }, signal);
    expect(ax).toMatchObject({ ok: false, code: "ACCESSIBILITY_DENIED", retry: "safe", message: permissionLine({ accessibility: false })! });
    const ae = await withPermissionWords(failing("AUTOMATION_DENIED")).resolve!("click", { app: "Music" }, signal);
    expect(ae).toMatchObject({ code: "AUTOMATION_DENIED", message: "macOS blocked me from controlling Music. Allow it in System Settings → Privacy & Security → Automation." });
  });

  test("other failures and successes pass through unchanged", async () => {
    expect(await withPermissionWords(failing("NOT_FOUND")).execute("click", {}, signal)).toMatchObject({ message: "raw" });
    const ok: Executor = { execute: async () => ({ ok: true, detail: "done" }) };
    expect(await withPermissionWords(ok).execute("play", {}, signal)).toEqual({ ok: true, detail: "done" });
  });

  test("the default Never-read list holds only the password stores: the user wants Reze to read their messages", () => {
    expect(NEVER_READ).toEqual(["1Password", "Keychain Access", "Passwords"]);
    expect(NEVER_READ).not.toContain("Messages");
  });
});
