import { describe, expect, test } from "bun:test";
import { formatAccelerator } from "./shortcut";

describe("formatAccelerator", () => {
  test("uses Mac key symbols on macOS", () => {
    expect(formatAccelerator("Alt+Space", "darwin")).toBe("⌥ Space");
    expect(formatAccelerator("CommandOrControl+Shift+Space", "darwin")).toBe("⌘ ⇧ Space");
  });

  test("uses key names joined with + elsewhere", () => {
    expect(formatAccelerator("Alt+Space", "win32")).toBe("Alt + Space");
    expect(formatAccelerator("CommandOrControl+Shift+Space", "win32")).toBe("Ctrl + Shift + Space");
  });
});
