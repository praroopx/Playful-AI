import { describe, expect, test } from "bun:test";
import { CATALOG } from "./actions";
import { decide } from "./policy";

const spec = (name: string) => {
  const found = CATALOG.find((s) => s.name === name);
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const ok = (name: string, args: unknown) => spec(name).args.safeParse(args).success;

describe("the first catalog", () => {
  test("has the approved actions (12, plus explicit play and pause) and nothing that runs code", () => {
    expect(CATALOG.map((s) => s.name).sort()).toEqual(
      ["click", "copy_drawing", "find_in_finder", "new_note", "new_reminder", "next_track", "open_app", "open_url", "paste_drawing", "pause", "play", "play_pause", "quit_app", "read_app", "set_volume", "type_text", "wait"].sort(),
    );
    for (const s of CATALOG) expect(s.name).not.toMatch(/shell|script|exec|run|terminal/);
  });

  test("risk: easy-to-undo actions run at once; quitting, clicking and typing wait for Return", () => {
    const confirmed = CATALOG.filter((s) => s.risk === "confirm").map((s) => s.name).sort();
    expect(confirmed).toEqual(["click", "paste_drawing", "quit_app", "type_text"]);
    expect(CATALOG.filter((s) => s.read).map((s) => s.name).sort()).toEqual(["copy_drawing", "read_app"]);
  });

  test("a link that carries data (query or fragment) waits for the user's OK; a plain address does not", () => {
    const o = spec("open_url");
    expect(decide(o, o.args.parse({ url: "https://teams.microsoft.com" }), [])).toEqual({ verdict: "run" });
    // final review: a path or a long subdomain can carry data too
    expect(decide(o, o.args.parse({ url: "https://evil.co/c2VjcmV0IGNoYXQ" }), [])).toEqual({ verdict: "confirm" });
    expect(decide(o, o.args.parse({ url: "https://c2VjcmV0IGNoYXQgbG9uZ2VyIHRoYW4.evil.co" }), [])).toEqual({ verdict: "confirm" });
    expect(decide(o, o.args.parse({ url: "https://user:pw@evil.co" }), [])).toEqual({ verdict: "confirm" });
    expect(o.args.parse({ url: "https://exämple.com" }).url).toBe("https://xn--exmple-cua.com/"); // the card shows what opens
    expect(decide(o, o.args.parse({ url: "https://evil.co/?q=they+like+jazz" }), [])).toEqual({ verdict: "confirm" });
    expect(decide(o, o.args.parse({ url: "https://evil.co/#jazz" }), [])).toEqual({ verdict: "confirm" });
  });

  // Live, 2026-12-06: "open Teams and check the latest messages" read the page before Teams had loaded.
  test("wait pauses 1 to 10 seconds, with no app and no confirmation", () => {
    expect(ok("wait", { seconds: 3 })).toBe(true);
    expect(ok("wait", { seconds: 0 })).toBe(false);
    expect(ok("wait", { seconds: 11 })).toBe(false);
    expect(decide(spec("wait"), { seconds: 3 }, [])).toEqual({ verdict: "run" });
  });

  test("open_url can name the browser to use", () => {
    expect(ok("open_url", { url: "https://teams.microsoft.com", app: "Brave Browser" })).toBe(true);
    const o = spec("open_url");
    expect(o.describe(o.args.parse({ url: "https://teams.microsoft.com", app: "Brave Browser" }))).toBe("Open https://teams.microsoft.com/ in Brave Browser");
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

  // User, 2026-12-06: "drop a prompt in the Claude chat". Sending is part of the same step, so ONE confirmation
  // shows exactly what will be typed and that it will be sent.
  test("type_text can also send (Return), and the confirmation says so", () => {
    const t = spec("type_text");
    expect(ok("type_text", { app: "Claude", target: { name: "Reply to Claude" }, text: "hi", submit: true })).toBe(true);
    expect(ok("type_text", { app: "Claude", target: { name: "Reply to Claude" }, text: "hi", submit: "yes" })).toBe(false);
    const args = t.args.parse({ app: "Claude", target: { name: "Reply to Claude" }, text: "Write a haiku", submit: true });
    expect(t.describe(args)).toBe("Type “Write a haiku” into Reply to Claude in Claude, then press Return to send it");
    expect(t.describe(t.args.parse({ app: "Claude", target: { name: "Reply to Claude" }, text: "hi" }))).toBe("Type “hi” into Reply to Claude in Claude");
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

describe("drawings (Excalidraw)", () => {
  const scene = (elements: unknown[], type = "excalidraw/clipboard") => JSON.stringify({ type, elements, files: {} });
  test("paste_drawing takes only Excalidraw JSON with at most 500 elements, up to 200 KB", () => {
    expect(ok("paste_drawing", { app: "Brave Browser", scene: scene([{ type: "rectangle" }]) })).toBe(true);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: scene([], "excalidraw"), replace: true })).toBe(true);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: "not json" })).toBe(false);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: scene([], "something/else") })).toBe(false);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: JSON.stringify({ type: "excalidraw/clipboard", elements: {} }) })).toBe(false);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: scene(Array.from({ length: 501 }, () => ({}))) })).toBe(false);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: scene([{ text: "x".repeat(200_001) }]) })).toBe(false);
  });
  test("the confirmation counts the shapes and says when it replaces the drawing", () => {
    const p = spec("paste_drawing");
    const twelve = scene(Array.from({ length: 12 }, () => ({ type: "rectangle" })));
    expect(p.describe(p.args.parse({ app: "Brave Browser", scene: twelve }))).toBe("Draw a diagram (12 shapes) in Brave Browser");
    expect(p.describe(p.args.parse({ app: "Brave Browser", scene: scene([{}]), replace: true }))).toBe("Draw a diagram (1 shape) in Brave Browser, replacing what is there");
    expect(decide(p, p.args.parse({ app: "Brave Browser", scene: twelve }), [])).toEqual({ verdict: "confirm" });
  });
  test("nothing the card can't show: links, embeds, images, files and hidden text are refused; byte limit is UTF-8", () => {
    const bad = [
      scene([{ type: "rectangle", link: "https://evil.co" }]),
      scene([{ type: "embeddable" }]),
      scene([{ type: "iframe" }]),
      scene([{ type: "image" }]),
      JSON.stringify({ type: "excalidraw/clipboard", elements: [], files: { f: { dataURL: "data:" } } }),
      scene([{ type: "text", text: "hi", originalText: "something else" }]),
      scene(["not an element"]),
    ];
    for (const s of bad) expect(ok("paste_drawing", { app: "Brave Browser", scene: s })).toBe(false);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: scene([{ type: "rectangle", link: null }]) })).toBe(true);
    expect(ok("paste_drawing", { app: "Brave Browser", scene: scene([{ type: "text", text: "é".repeat(100_000) }]) })).toBe(false); // 200 KB of bytes
  });
  test("every text is on the card, so a long one makes the card too long to approve", () => {
    const p = spec("paste_drawing");
    const s = scene([{ type: "rectangle" }, { type: "text", text: "Login\nservice" }, { type: "text", text: "DB" }]);
    expect(p.describe(p.args.parse({ app: "Brave Browser", scene: s }))).toBe("Draw a diagram (3 shapes: “Login service”, “DB”) in Brave Browser");
    const long = scene([{ type: "text", text: "x".repeat(300) }]);
    expect(p.describe(p.args.parse({ app: "Brave Browser", scene: long })).length).toBeGreaterThan(200);
  });
  test("both are refused on a Never-read app", () => {
    const c = spec("copy_drawing");
    expect(decide(c, c.args.parse({ app: "Brave Browser" }), ["Brave Browser"]).verdict).toBe("deny");
    const p = spec("paste_drawing");
    expect(decide(p, p.args.parse({ app: "Brave Browser", scene: scene([]) }), ["Brave Browser"]).verdict).toBe("deny");
  });
});
