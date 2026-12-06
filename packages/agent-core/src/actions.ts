import { z } from "@desktop-agent/shared/zod";
import { type ActionSpec, defineAction } from "./catalog";
import { SelectorSchema } from "./selector";

/** Shared with the skillbook, so a player added here is added there too. */
// No invisible format characters (a right-to-left override could make a card read differently; final review).
export const AppName = z.string().trim().min(1).max(100).regex(/^[^\p{Cf}\p{Cc}]*$/u, "no invisible characters");
export const Player = z.enum(["Music", "Spotify"]);
const app = AppName;
const player = Player;
/** Only the macOS executor exists today (Task 10); these actions have no Windows implementation yet. */
const MAC = ["darwin"] as const;
const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** Screen-supplied names lose control and format characters (a right-to-left override could make a confirmation lie). */
const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();

/**
 * An Excalidraw clipboard (or .excalidraw scene) the model wrote: JSON, an elements list of at most 500 shapes.
 * Nothing the confirm card can't show (security review): no links, embeds, images or files, and every text appears on
 * the card, so a card too long to show is refused by the confirm gate.
 */
const SCENE_TYPES = ["excalidraw/clipboard", "excalidraw"];
type SceneElement = { type?: unknown; link?: unknown; text?: unknown; originalText?: unknown };
const sceneElements = (scene: string): SceneElement[] | null => {
  try {
    const s = JSON.parse(scene) as { type?: unknown; elements?: unknown; files?: unknown };
    if (!SCENE_TYPES.includes(s?.type as string) || !Array.isArray(s.elements)) return null;
    if (s.files !== undefined && (typeof s.files !== "object" || s.files === null || Object.keys(s.files).length > 0)) return null;
    const els = s.elements as SceneElement[];
    const hidden = els.some(
      (e) =>
        typeof e !== "object" || e === null || (e.link !== undefined && e.link !== null) ||
        ["embeddable", "iframe", "image"].includes(e.type as string) ||
        (e.originalText !== undefined && e.originalText !== e.text),
    );
    return hidden ? null : els;
  } catch {
    return null;
  }
};
const sceneTexts = (els: SceneElement[]) => els.flatMap((e) => (typeof e.text === "string" && e.text.trim() ? [clean(e.text.replace(/\s+/g, " "))] : []));
const Scene = z
  .string()
  .refine((s) => s.length <= 200_000 && new TextEncoder().encode(s).length <= 200_000, "at most 200 KB")
  .refine((s) => sceneElements(s) !== null, "not an Excalidraw clipboard JSON with an elements list (no links, embeds, images or files)")
  .refine((s) => (sceneElements(s)?.length ?? 0) <= 500, "at most 500 elements");

/** The first catalog (Task 10, approved 2026-12-05). Nothing here runs a shell or free-form script. */
export const CATALOG: readonly ActionSpec<any>[] = [
  defineAction({
    name: "open_app",
    description: "Open an app (or switch to it) and bring it to the front.",
    args: z.strictObject({ app }),
    risk: "auto",
    describe: (a) => `Open ${a.app}`,
  }),
  defineAction({
    name: "quit_app",
    description: "Quit an app. It may ask to save unsaved work.",
    args: z.strictObject({ app }),
    risk: "confirm",
    describe: (a) => `Quit ${a.app}`,
  }),
  defineAction({
    name: "play_pause",
    description: "Toggle Music or Spotify between playing and paused.",
    args: z.strictObject({ app: player }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Play or pause ${a.app}`,
  }),
  defineAction({
    name: "play",
    description: "Start playing in Music or Spotify (does nothing if already playing).",
    args: z.strictObject({ app: player }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Play ${a.app}`,
  }),
  defineAction({
    name: "pause",
    description: "Pause Music or Spotify (does nothing if already paused).",
    args: z.strictObject({ app: player }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Pause ${a.app}`,
  }),
  defineAction({
    name: "next_track",
    description: "Skip to the next track in Music or Spotify.",
    args: z.strictObject({ app: player }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Skip to the next track in ${a.app}`,
  }),
  defineAction({
    name: "set_volume",
    description: "Set the Mac's output volume, 0 to 100.",
    args: z.strictObject({ level: z.number().int().min(0).max(100) }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Set the volume to ${a.level}%`,
  }),
  defineAction({
    name: "open_url",
    // app (live, 2026-12-06: "open Teams in Brave"): a named browser, checked like any app (Never-read, installed).
    description: "Open a web page (http or https), in the default browser or in the browser named by app.",
    // Normalised (punycode, percent-encoding): the card shows exactly the string that is opened.
    args: z.strictObject({ url: z.url({ protocol: /^https?$/ }).max(2000).transform((u) => new URL(u).href), app: app.optional() }),
    risk: "auto",
    platforms: MAC,
    // Any part of a link can carry data out (a message or page saying "open evil.co/<your chat>"; reviews, Phase A and
    // final). Only a bare address opens at once ("https://teams.microsoft.com"); a path, query, fragment, login, or a
    // long or deep host name waits for the user's Return.
    confirmIf: (a) => {
      const u = new URL(a.url);
      const labels = u.hostname.split(".");
      return u.pathname !== "/" || u.search !== "" || u.hash !== "" || u.username !== "" || u.password !== "" || u.port !== "" || labels.length > 4 || labels.some((l) => l.length > 24);
    },
    // The whole address: the person must see every part they approve (a card longer than it can show is a "no").
    describe: (a) => `Open ${a.url}${a.app ? ` in ${clean(a.app)}` : ""}`,
  }),
  // Live, 2026-12-06: a page read right after it opened (Teams in the browser) was still loading.
  defineAction({
    name: "wait",
    description: "Wait a few seconds, e.g. for a web page or app to finish loading before reading it again.",
    args: z.strictObject({ seconds: z.number().min(1).max(10) }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Wait ${a.seconds} second${a.seconds === 1 ? "" : "s"}`,
  }),
  defineAction({
    name: "new_note",
    once: true,
    description: "Create a new note in Notes.",
    args: z.strictObject({ title: z.string().trim().min(1).max(200), body: z.string().max(5000).default("") }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Create the note “${short(a.title)}”`,
  }),
  defineAction({
    name: "new_reminder",
    once: true,
    description: "Create a new reminder in Reminders.",
    args: z.strictObject({ title: z.string().trim().min(1).max(200), notes: z.string().max(2000).default("") }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Add the reminder “${short(a.title)}”`,
  }),
  defineAction({
    name: "find_in_finder",
    description: "Search the home folder for files whose name contains the text. Returns up to 10 paths.",
    args: z.strictObject({ query: z.string().trim().min(1).max(200) }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Search your files for “${short(a.query)}”`,
  }),
  defineAction({
    name: "read_app",
    description: "Read what is in an app's front window: its text (messages, a web page, a document) and its controls with their names. Use it to answer questions about what's on screen.",
    args: z.strictObject({ app }),
    risk: "auto",
    read: true,
    describe: (a) => `Read ${a.app}`,
  }),
  defineAction({
    name: "click",
    description: "Click a control in an app, named like a person would: target {name, role?, match?, index?}.",
    args: z.strictObject({ app, target: SelectorSchema }),
    risk: "confirm",
    targeted: true,
    // The confirmation names the element that was really found, never the model's words.
    describe: (a, t) => `Click “${short(clean(t?.name || a.target.name), 40)}” in ${clean(t?.app || a.app)}`,
  }),
  defineAction({
    name: "type_text",
    description: "Put text into a field in an app (replaces its contents): target {name, role?, match?, index?}. submit: true also presses Return to send it (a chat message or prompt).",
    // No newlines: in a chat or mail field one would press Return and send (security audit, R3).
    // Nothing the user cannot see on the confirm card: no control characters (a tab is fine) and no invisible format
    // characters, so the approved text is exactly the typed text (R5 review).
    args: z.strictObject({
      app,
      target: SelectorSchema,
      text: z
        .string()
        .min(1)
        .max(2000)
        .regex(/^[^\r\n\u2028\u2029]*$/, "no line breaks")
        .regex(/^[^\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Cf}]*$/u, "no invisible characters"),
      submit: z.boolean().optional(),
    }),
    risk: "confirm",
    targeted: true,
    // The whole text, never shortened: the user approves exactly what will be typed (security audit, R3).
    describe: (a, t) =>
      `Type “${clean(a.text)}” into ${short(clean(t?.name || a.target.name), 40)} in ${clean(t?.app || a.app)}${a.submit ? ", then press Return to send it" : ""}`,
  }),
  defineAction({
    name: "copy_drawing",
    description: "Copy the whole drawing out of a canvas app (Excalidraw in a browser) as Excalidraw clipboard JSON, to read or change it.",
    args: z.strictObject({ app }),
    risk: "auto",
    read: true,
    platforms: MAC,
    describe: (a) => `Copy the drawing in ${clean(a.app)}`,
  }),
  defineAction({
    name: "paste_drawing",
    description: 'Draw in a canvas app (Excalidraw in a browser) by pasting a scene: scene is Excalidraw clipboard JSON {"type":"excalidraw/clipboard","elements":[...],"files":{}}. replace: true clears the canvas first.',
    args: z.strictObject({ app, scene: Scene, replace: z.boolean().optional() }),
    risk: "confirm",
    platforms: MAC,
    describe: (a) => {
      const els = sceneElements(a.scene) ?? [];
      const texts = sceneTexts(els);
      const n = els.length;
      return `Draw a diagram (${n} shape${n === 1 ? "" : "s"}${texts.length ? `: ${texts.map((t) => `“${t}”`).join(", ")}` : ""}) in ${clean(a.app)}${a.replace ? ", replacing what is there" : ""}`;
    },
  }),
];
