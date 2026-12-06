import { describe, expect, test } from "bun:test";
import { CATALOG } from "./actions";

const spec = (name: string) => {
  const found = CATALOG.find((s) => s.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const ok = (name: string, args: unknown) => spec(name).args.safeParse(args).success;

describe("the first catalog", () => {
  test("has the approved actions (12, plus explicit play and pause) and nothing that runs code", () => {
    expect(CATALOG.map((s) => s.name).sort()).toEqual(
      ["click", "find_in_finder", "new_note", "new_reminder", "next_track", "open_app", "open_url", "pause", "play", "play_pause", "quit_app", "read_app", "set_volume", "type_text"].sort(),
    );
    for (const s of CATALOG) expect(s.name).not.toMatch(/shell|script|exec|run|terminal/);
  });

  test("risk: easy-to-undo actions run at once; quitting, clicking and typing wait for Return", () => {
    const confirmed = CATALOG.filter((s) => s.risk === "confirm").map((s) => s.name).sort();
    expect(confirmed).toEqual(["click", "quit_app", "type_text"]);
    expect(CATALOG.filter((s) => s.read).map((s) => s.name)).toEqual(["read_app"]);
  });

  test("open_url takes only web links: no file, app or script schemes", () => {
    expect(ok("open_url", { url: "https://example.com/jazz" })).toBe(true);
    expect(ok("open_url", { url: "http://example.com" })).toBe(true);
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "x-apple.systempreferences:com.apple.preference.security", "ssh://host", "not a url"]) {
      expect(ok("open_url", { url })).toBe(false);
    }
  });

  test("set_volume is a whole number from 0 to 100", () => {
    expect(ok("set_volume", { level: 40 })).toBe(true);
    for (const level of [-1, 101, 4.5, "40"]) expect(ok("set_volume", { level })).toBe(false);
  });

  test("click and type name their control with a selector (never a snapshot ref), resolved just before acting", () => {
    expect(ok("click", { app: "Mail", target: { name: "Send", role: "button" } })).toBe(true);
    expect(ok("click", { app: "Mail", target: { name: "Send", role: "trashcan" } })).toBe(false); // unknown role
    expect(ok("click", { app: "Mail", ref: "@s1:e5", label: "Send" })).toBe(false); // refs are gone
    expect(ok("click", { app: "Mail", target: { name: "Send", extra: 1 } })).toBe(false); // strict
    expect(ok("type_text", { app: "TextEdit", target: { name: "document" }, text: "hi" })).toBe(true);
    expect(ok("type_text", { app: "TextEdit", target: { name: "document" }, text: "x".repeat(2001) })).toBe(false);
    expect(CATALOG.filter((s) => s.targeted).map((s) => s.name).sort()).toEqual(["click", "type_text"]);
  });

  test("player actions only drive Music or Spotify", () => {
    expect(ok("play_pause", { app: "Spotify" })).toBe(true);
    expect(ok("next_track", { app: "Music" })).toBe(true);
    expect(ok("play_pause", { app: "Terminal" })).toBe(false);
  });

  test("the confirmation says exactly what will happen, in plain words", () => {
    const real = { handle: "h", app: "Mail", role: "AXButton", name: "Delete" };
    // The model asked for "Send"; the element really found is "Delete": the confirmation says Delete.
    expect(spec("click").describe({ app: "Mail", target: { name: "Send" } }, real)).toBe("Click “Delete” in Mail");
    expect(spec("click").describe({ app: "Mail", target: { name: "Send" } })).toBe("Click “Send” in Mail");
    expect(spec("type_text").describe({ app: "Notes", target: { name: "body" }, text: "buy milk" }, { ...real, app: "Notes", name: "note body" })).toBe("Type “buy milk” into note body in Notes");
    expect(spec("quit_app").describe({ app: "Safari" })).toBe("Quit Safari");
    // The whole text is shown: the user approves exactly what will be typed (never a harmless-looking prefix).
    expect(spec("type_text").describe({ app: "Notes", target: { name: "body" }, text: "y".repeat(200) })).toContain("y".repeat(200));
    // Screen-supplied names lose control and format characters (a right-to-left override could reverse the text).
    expect(spec("click").describe({ app: "Mail", target: { name: "x" } }, { ...real, name: "Sen\u202Ed" })).toBe("Click “Send” in Mail");
  });

  test("type_text refuses line breaks (one would press Return and send); arguments are strict everywhere", () => {
    expect(ok("type_text", { app: "Mail", target: { name: "Body" }, text: "hi\nthere" })).toBe(false);
    expect(ok("open_app", { app: "Safari", confirmed: true })).toBe(false);
  });
});
