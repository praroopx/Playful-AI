import { describe, expect, test } from "bun:test";
import { PROTECTED, buildVocabulary, correctTranscript } from "./vocabulary";

const vocab = buildVocabulary({ apps: ["Notes", "Warp", "1Password", "Pushover", "Slack", "Screenshot", "Messages"], projects: ["Desktop-Agent"] });
const fix = (text: string, v = vocab) => correctTranscript(text, v).text;

describe("correctTranscript: misheard names", () => {
  test.each([
    ["open anti gravity", "open Antigravity"],
    ["Open anti-gravity.", "Open Antigravity."], // Parakeet's own output for "Open Antigravity"
    ["check the fast a p i server", "check the FastAPI server"],
    ["check the fastapi server", "check the FastAPI server"],
    ["open playful a i", "open Playful AI"],
    ["Hope and playful eye.", "Hope and Playful AI."], // Parakeet's own output for "Open Playful AI"
    ["is the kubernetis cluster up", "is the Kubernetes cluster up"],
    ["start the reddis cache", "start the Redis cache"],
    ["the postgress database is down", "the Postgres database is down"],
    ["open slak", "open Slack"],
  ])("%p → %p", (heard, want) => expect(fix(heard)).toBe(want));

  test("reports each change for the caller to show and log", () => {
    expect(correctTranscript("open anti gravity", vocab).changes).toEqual([{ from: "anti gravity", to: "Antigravity", kind: "dev" }]);
  });
});

describe("correctTranscript: left alone", () => {
  test.each([
    "run the bun test", // already a term
    "Bun test failing again", // never lower-cases
    "delete the file",
    "send it to sam",
    "take notes on the meeting", // "notes" is a common word, not launched
    "open a i", // would swallow the verb "open" into OpenAI
    "open 1 password", // numbers are never touched
    "throw it in the bin", // "bin" sounds like "Bun", but short names need near-exact letters
    "keep me warm", // "warm" is one letter from "Warp" but does not sound like it
    "tell reese hello", // "Reze" only when addressed
    "take a screenshot of the window", // an app name is only re-cased as it is launched
    "message the team", // one letter from "Messages" but it sounds different
  ])("%p", (heard) => {
    expect(correctTranscript(heard, vocab)).toEqual({ text: heard, changes: [], skipped: [] });
  });
});

describe("correctTranscript: addressing and launched apps", () => {
  // Decision: a common word that is also an app ("notes") is only re-cased right after open/launch/quit/close/
  // focus/activate/switch to; anywhere else it is just English.
  test("reese open notes → Reze open Notes", () => {
    const r = correctTranscript("reese open notes", vocab);
    expect(r.text).toBe("Reze open Notes");
    expect(r.changes).toEqual([
      { from: "reese", to: "Reze", kind: "dev" },
      { from: "notes", to: "Notes", kind: "app" },
    ]);
  });
  test("after a comma, keeping the punctuation", () => {
    expect(fix("Reese, open notes.")).toBe("Reze, open Notes.");
    expect(fix("ok, reese, switch to notes")).toBe("ok, Reze, switch to Notes");
  });
});

describe("correctTranscript: protected words", () => {
  test("never turns a word into a protected one", () => {
    const v = buildVocabulary({ user: ["rm", "remove", "Force Quit"] });
    expect(fix("open arm", v)).toBe("open arm");
    const r = correctTranscript("please remuve it and forse quit", v);
    expect(r.text).toBe("please remuve it and forse quit");
    expect(r.changes).toEqual([]);
    expect(r.skipped.map((s) => s.reason)).toContain("protected");
    expect(r.text.split(" ")).not.toContain("rm");
  });
  test("never changes a span holding a protected word, and logs it", () => {
    const r = correctTranscript("push over the notes", vocab);
    expect(r.text).toBe("push over the notes");
    expect(r.skipped).toEqual([{ from: "push over", to: "Pushover", reason: "protected" }]);
  });
});

test("two equally close terms change nothing", () => {
  const v = buildVocabulary({ projects: ["Atlas", "Atlus"] });
  const r = correctTranscript("open atlis", v);
  expect(r.text).toBe("open atlis");
  expect(r.skipped).toEqual([{ from: "atlis", to: "Atlas | Atlus", reason: "ambiguous" }]);
});

describe("buildVocabulary", () => {
  test("merges sources with the built-in list, deduped case- and punctuation-insensitively", () => {
    const v = buildVocabulary({ user: ["fastapi"], apps: ["Notes", "notes", "Next.js"] });
    expect(v.filter((t) => t.term.toLowerCase() === "fastapi")).toEqual([{ term: "fastapi", kind: "user" }]);
    expect(v.filter((t) => t.term.toLowerCase() === "notes")).toHaveLength(1);
    expect(v.filter((t) => t.term === "Next.js")).toEqual([{ term: "Next.js", kind: "dev" }]);
    expect(v.find((t) => t.term === "bun test")?.kind).toBe("command");
  });
  test("caps at 2,000 terms", () => {
    expect(buildVocabulary({ apps: Array.from({ length: 3000 }, (_, i) => `App ${i}`) })).toHaveLength(2000);
  });
});

test("fast: a 30-word sentence against 2,000 terms", () => {
  let seed = 7;
  const letter = () => "abcdefghijklmnopqrstuvwxyz"[(seed = (seed * 16807) % 2147483647) % 26];
  const name = () => Array.from({ length: 4 + (seed % 9) }, letter).join("");
  const big = buildVocabulary({ apps: Array.from({ length: 2000 }, () => (seed % 3 ? name() : `${name()} ${name()}`)) });
  expect(big).toHaveLength(2000);
  const sentence =
    "hey reese open anti gravity and then run the bun test in the desktop agent project and check whether the fast a p i server on localhost is still up";
  expect(sentence.split(" ")).toHaveLength(30);
  correctTranscript(sentence, big); // builds the per-vocabulary index once
  const t0 = performance.now();
  const r = correctTranscript(sentence, big);
  expect(performance.now() - t0).toBeLessThan(20);
  expect(r.text).toBe(sentence.replace("anti gravity", "Antigravity").replace("fast a p i", "FastAPI"));
});

// Live (2026-12-06): "Hey Reze" was transcribed as "Here is it." and Reze answered as if asked to do something.
describe("just calling Reze", () => {
  const vocab = buildVocabulary({});
  test("a whole short call that sounds like Reze becomes “Hey Reze.”", () => {
    for (const heard of ["Here is it.", "here is", "Hey Reese!", "hi resa", "Okay, Reza.", "Rosie?"]) {
      expect([heard, correctTranscript(heard, vocab).text]).toEqual([heard, "Hey Reze."]);
    }
  });
  test("a real sentence is never turned into a call", () => {
    for (const heard of ["Here is the file.", "here is it on my desk", "Reese Witherspoon movies", "hey what's the time"]) {
      expect(correctTranscript(heard, vocab).text).not.toBe("Hey Reze.");
    }
  });
});

// bench:voice baseline (2026-12-06): measured Parakeet mishearings, fixed as exact phrases only.
describe("known mishearings", () => {
  const vocab = buildVocabulary({});
  test("button test, Sherpa Onx, Opens code and Redmi file are fixed", () => {
    expect(correctTranscript("Run the button test.", vocab).text).toBe("Run the bun test.");
    expect(correctTranscript("Update the Sherpa Onx model.", vocab).text).toBe("Update the sherpa-onnx model.");
    expect(correctTranscript("Opens code.", vocab).text).toBe("Open Xcode.");
    expect(correctTranscript("Open the Redmi file.", vocab).text).toBe("Open the README file.");
  });
  test("never turns a mishearing into a destructive command, and leaves ordinary uses alone", () => {
    expect(correctTranscript("Four squid safari.", vocab).text).toBe("Four squid safari.");
    expect(correctTranscript("I bought a Redmi phone", vocab).text).toBe("I bought a Redmi phone");
    expect(correctTranscript("press the button", vocab).text).toBe("press the button");
  });
});

// The user's own Indian-English recordings (bench:voice --recordings, 2026-12-06): Parakeet's actual output.
describe("mishearings of the user's voice", () => {
  const vocab = buildVocabulary({ apps: ["Notion", "Brave Browser", "Visual Studio Code"] });
  test.each([
    ["Run Bunt test in the desktop app.", "Run bun test in the desktop app."],
    ["Open Visual Studio Board.", "Open Visual Studio Code."],
    ["Open Grave Browser", "Open Brave Browser"],
    ["Open Ocean", "Open Notion"],
    ["Search Github for Sharpaonyx", "Search Github for sherpa-onnx"], // capitals as heard are kept
    ["Search GitHub for the Sherpa Onyx repository", "Search GitHub for the sherpa-onnx repository"],
    ["tell me what RADME says", "tell me what README says"],
    ["Search Gita for the repository", "Search GitHub for the repository"],
  ])("%p → %p", (heard, want) => expect(correctTranscript(heard, vocab).text).toBe(want));

  test.each([
    "the ocean is blue", // a real word: only "open ocean" at the start means the app
    "we sailed the open ocean", // not the start of the command
    "read the Gita tonight", // a real name: only right after "search" or "open"
    "Rest at the Kubernetes spot.", // "rest" is a word, not Rust ("Restart" misheard; left as heard)
    "Did push origin mean?", // fixing it would create a git push
    "Reset the Electron app.", // reset is protected: never guessed into restart
    "a grave mistake",
  ])("%p is left alone", (heard) => expect(correctTranscript(heard, vocab).text).toBe(heard));

  test("no correction ever adds a protected word", () => {
    const heard = [
      "Run Bunt test in the desktop app.", "Open Visual Studio Board.", "Open Grave Browser", "Open Ocean", "Search Github for Sharpaonyx",
      "Did push origin mean?", "Rest at the kubernetes spot.", "Four squared safari.", "Empty their trash.", "Delete the file report. pdf",
      "Ask Grok to summarize this page.", "Set the volume off to forty percent.", "Reset the Electron app.", "Open Xcode, then Figma, then linear",
      "Four squid safari.", "push over", "Search Gita for the Sherpa Onyx repository, open the first result and tell me what RADME says.",
    ];
    const count = (text: string, word: string) => text.toLowerCase().split(/[^a-z']+/).filter((w) => w === word).length;
    for (const text of heard) {
      const out = correctTranscript(text, vocab).text;
      for (const word of PROTECTED) expect({ text, word, added: count(out, word) > count(text, word) }).toEqual({ text, word, added: false });
    }
  });
});

test("negations are never swallowed into a corrected name (final review)", () => {
  const v = buildVocabulary({ user: ["Not Notion"] });
  expect(correctTranscript("do not notion", v).text).toBe("do not notion");
});
