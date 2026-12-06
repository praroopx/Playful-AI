import { z } from "@desktop-agent/shared/zod";
import { type ActionSpec, defineAction } from "./catalog";
import { SelectorSchema } from "./selector";

/** Shared with the skillbook, so a player added here is added there too. */
export const AppName = z.string().trim().min(1).max(100);
export const Player = z.enum(["Music", "Spotify"]);
const app = AppName;
const player = Player;
/** Only the macOS executor exists today (Task 10); these actions have no Windows implementation yet. */
const MAC = ["darwin"] as const;
const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** Screen-supplied names lose control and format characters (a right-to-left override could make a confirmation lie). */
const clean = (text: string) => text.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();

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
    description: "Open a web page (http or https) in the default browser.",
    args: z.strictObject({ url: z.url({ protocol: /^https?$/ }).max(2000) }),
    risk: "auto",
    platforms: MAC,
    describe: (a) => `Open ${short(a.url)}`,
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
    description: "Read the controls of an app's front window (names, values and refs). The app must be open and in front.",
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
    description: "Put text into a field in an app (replaces its contents): target {name, role?, match?, index?}.",
    // No newlines: in a chat or mail field one would press Return and send (security audit, R3).
    args: z.strictObject({ app, target: SelectorSchema, text: z.string().min(1).max(2000).regex(/^[^\r\n]*$/, "no line breaks") }),
    risk: "confirm",
    targeted: true,
    // The whole text, never shortened: the user approves exactly what will be typed (security audit, R3).
    describe: (a, t) => `Type “${clean(a.text)}” into ${short(clean(t?.name || a.target.name), 40)} in ${clean(t?.app || a.app)}`,
  }),
];
