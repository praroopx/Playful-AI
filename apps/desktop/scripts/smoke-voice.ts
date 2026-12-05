/**
 * `bun run smoke:voice`: one real voice turn, end to end, with no human and no speakers. The production
 * build runs with Chromium's fake microphone fed a WAV that macOS `say` makes now (no audio file is kept
 * in Git). A test-only hook in main (unpackaged + PLAYFUL_E2E=1, reached through main's --inspect port)
 * starts and stops the turn the way Option + Space does. Checks: the transcript, the caption window,
 * the spoken reply, that the microphone is released, and release-to-transcript latency.
 * The AI brain is a local fake Groq server started here (a fake key; nothing goes to the internet), which
 * also checks the answer, an action request, and Escape interrupting an answer mid-stream.
 * Skips (exit 0) when the voice models are not installed or `say` is missing. Pass --no-build to reuse
 * the last build and --runs <n> to repeat the turn.
 */
import { $ } from "bun";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultUserDataDir, modelsInstalled, modelsRoot } from "../electron/voice/models";

const appDir = path.join(import.meta.dir, "..");
const PAGE_PORT = 9336;
const MAIN_PORT = 9337;
const PHRASE = "Turn on the kitchen lights";
const runsArg = process.argv.indexOf("--runs");
const RUNS = runsArg > 0 ? Number(process.argv[runsArg + 1]) : 2;

const models = modelsRoot(defaultUserDataDir(process.platform, process.env, os.homedir()));
const installed = modelsInstalled(models);
if (!installed.parakeet || !installed.kokoro) {
  console.log("- skipped: voice models are not installed (bun run voice:models)");
  process.exit(0);
}
if (!Bun.which("say") || !Bun.which("afconvert")) {
  console.log("- skipped: needs macOS `say` and `afconvert` to make the test speech");
  process.exit(0);
}

if (!process.argv.includes("--no-build")) await $`bun run build`.cwd(appDir).quiet();

// Throwaway profile whose models folder points at the real one, so nothing is downloaded twice.
const profile = mkdtempSync(path.join(os.tmpdir(), "playful-voice-smoke-"));
symlinkSync(models, path.join(profile, "models"));
const aiff = path.join(profile, "phrase.aiff");
const wav = path.join(profile, "phrase.wav");
await $`say -o ${aiff} ${PHRASE}`.quiet();
await $`afconvert -f WAVE -d LEI16@48000 -c 1 ${aiff} ${wav}`.quiet();

// A fake Groq: OpenAI-style server-sent events, scripted per turn by `brainMode`.
let brainMode: "answer" | "action" | "slow" = "answer";
let brainAborted = false;
const sse = (...deltas: object[]) => deltas.map((d) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`).join("") + "data: [DONE]\n\n";
const fakeGroq = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const headers = { "Content-Type": "text/event-stream" };
    if (brainMode === "answer") return new Response(sse({ content: "Tokyo is the capital " }, { content: "of Japan." }), { headers });
    if (brainMode === "action") {
      const args = JSON.stringify({ intent: "turn on lights", app: "Home", sensitive: false });
      return new Response(sse({ tool_calls: [{ index: 0, function: { name: "request_desktop_action", arguments: args } }] }), { headers });
    }
    // "slow": one sentence, then the stream stays open until the app aborts it (Escape).
    request.signal.addEventListener("abort", () => (brainAborted = true));
    const body = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(sse({ content: "Let me think about that for a while. " }).replace("data: [DONE]\n\n", "")));
      },
    });
    return new Response(body, { headers });
  },
});

const electron = Bun.spawn(
  [
    "bunx",
    "electron",
    `--inspect=${MAIN_PORT}`,
    ".",
    `--remote-debugging-port=${PAGE_PORT}`,
    `--user-data-dir=${profile}`,
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${wav}%noloop`,
    // Chromium's sandboxed audio process cannot read the WAV (the fake mic is then silent). Test runs only.
    "--disable-features=AudioServiceSandbox",
  ],
  { cwd: appDir, stdout: "ignore", stderr: "ignore", env: {
      ...process.env,
      PLAYFUL_E2E: "1",
      PLAYFUL_E2E_BRAIN_URL: `http://127.0.0.1:${fakeGroq.port}/chat`,
      GROQ_API_KEY: `gsk_${"e2eFakeKey".repeat(5)}`, // never a real key: the test app only talks to fakeGroq
      ZHIPU_API_KEY: "", // the GLM backup stays off in tests: nothing reaches a real provider
    },
  },
);
const done = (code: number) => {
  electron.kill();
  fakeGroq.stop(true);
  rmSync(profile, { recursive: true, force: true });
  process.exit(code);
};

type Target = { type: string; url: string; webSocketDebuggerUrl: string };
async function target(port: number, pick: (t: Target) => boolean): Promise<string> {
  for (let i = 0; i < 100; i++) {
    try {
      const found = ((await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as Target[]).find(pick);
      if (found) return found.webSocketDebuggerUrl;
    } catch {
      // not up yet
    }
    await Bun.sleep(200);
  }
  throw new Error(`no debug target on port ${port} within 20s`);
}

/** A minimal DevTools client: evaluate() with a 15 s limit, plus console messages. */
async function devtools(url: string, onConsole?: (text: string) => void) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let id = 0;
  const pending = new Map<number, (value: unknown) => void>();
  ws.onmessage = (message) => {
    const data = JSON.parse(String(message.data));
    if (data.id) pending.get(data.id)?.(data.result);
    if (data.method === "Runtime.consoleAPICalled") onConsole?.(data.params.args.map((a: { value?: unknown }) => a.value).join(" "));
  };
  const send = (method: string, params: object = {}) =>
    new Promise<{ result?: { value?: unknown }; exceptionDetails?: { text: string } }>((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => reject(new Error(`DevTools call timed out: ${method}`)), 15_000);
      pending.set(n, (value) => {
        clearTimeout(timer);
        resolve(value as never);
      });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const evaluate = async <T>(expression: string): Promise<T> => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.text);
    return result?.value as T;
  };
  return { send, evaluate, close: () => ws.close() };
}

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `  → ${JSON.stringify(detail)}`}`);
};

try {
  // Every voice event and every stream the page opens are recorded before the app's code loads.
  const events: { type: string; at: number; text?: string; seconds?: number; last?: boolean }[] = [];
  const page = await devtools(await target(PAGE_PORT, (t) => t.type === "page" && t.url.startsWith("app://")), (text) => {
    if (!text.startsWith("VOICE ")) return;
    events.push({ ...JSON.parse(text.slice(6)), at: performance.now() });
  });
  await page.send("Runtime.enable");
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.__streams = [];
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => { const s = await real(c); window.__streams.push(s); return s; };`,
  });
  await page.send("Page.reload");
  await Bun.sleep(2500);
  await page.evaluate(
    `window.api.onVoiceEvent((e) => console.log('VOICE ' + JSON.stringify({ type: e.type, text: e.text ?? e.detail ?? e.reason, seconds: e.samples ? e.samples.length / e.sampleRate : undefined, last: e.last }))); 1`,
  );
  const main = await devtools(await target(MAIN_PORT, () => true));
  check("the end-to-end hook exists in this test run", (await main.evaluate("typeof globalThis.__playfulVoiceE2E")) === "object");

  const waitFor = async (type: string, after: number, ms = 20_000, match: (e: (typeof events)[number]) => boolean = () => true) => {
    const end = performance.now() + ms;
    while (performance.now() < end) {
      const hit = events.find((e) => e.type === type && e.at >= after && match(e));
      if (hit) return hit;
      await Bun.sleep(20);
    }
    return null;
  };

  const latencies: number[] = [];
  for (let run = 1; run <= RUNS; run++) {
    const t0 = performance.now();
    await main.evaluate("globalThis.__playfulVoiceE2E.start()");
    const listening = await waitFor("listening", t0);
    check(`turn ${run}: listening starts`, listening !== null, events.slice(-3));
    await Bun.sleep(3000); // the phrase lasts about 1.5 s
    const released = performance.now();
    await main.evaluate("globalThis.__playfulVoiceE2E.stop(); 1");
    const heard = await waitFor("heard", released);
    check(`turn ${run}: heard "${PHRASE}"`, /kitchen/i.test(heard?.text ?? "") && /light/i.test(heard?.text ?? ""), heard ?? events.slice(-3));
    if (heard) latencies.push(Math.round(heard.at - released));
    const size = await page.evaluate<{ w: number; h: number }>("new Promise((r) => setTimeout(() => r({ w: innerWidth, h: innerHeight }), 600))");
    check(`turn ${run}: the caption window is 340 x 84`, size?.w === 340 && size?.h === 84, size);
    // The caption streams word by word: wait for the finished answer.
    const answer = await waitFor("answer", released, 20_000, (e) => /Japan\./.test(e.text ?? ""));
    check(`turn ${run}: the brain's answer becomes the caption`, /Tokyo is the capital of Japan\./.test(answer?.text ?? ""), answer ?? events.slice(-3));
    const speaking = await waitFor("speaking", released);
    check(`turn ${run}: the answer is spoken`, (speaking?.seconds ?? 0) > 1, speaking);
    const ended = await waitFor("speaking", (speaking?.at ?? released) + 0.001);
    check(`turn ${run}: the reply ends with a last chunk`, ended?.last === true, ended);
    const live = await page.evaluate<number>("window.__streams.flatMap((s) => s.getTracks()).filter((t) => t.readyState === 'live').length");
    check(`turn ${run}: the microphone is released`, live === 0, live);
    await Bun.sleep(6000); // let the reply and caption finish before the next turn
  }
  console.log(`release → transcript (includes the 250 ms tail): ${latencies.map((ms) => `${ms} ms`).join(", ")}`);

  const turn = async (mode: typeof brainMode) => {
    brainMode = mode;
    await main.evaluate("globalThis.__playfulVoiceE2E.start()");
    await Bun.sleep(3000);
    const released = performance.now();
    await main.evaluate("globalThis.__playfulVoiceE2E.stop(); 1");
    return released;
  };
  const escapeHeld = () => main.evaluate<boolean>("process.mainModule.require('electron').globalShortcut.isRegistered('Escape')");

  const actionAt = await turn("action");
  const honest = await waitFor("answer", actionAt);
  check("an action request is answered honestly, not executed", /can’t .+ yet/.test(honest?.text ?? "") && !/\bdone\b/i.test(honest?.text ?? ""), honest);
  await Bun.sleep(7000);
  check("Escape is given back to other apps once voice is idle", (await escapeHeld()) === false);

  const slowAt = await turn("slow");
  const first = await waitFor("answer", slowAt);
  check("Escape test: the first sentence arrives while the answer is still streaming", first !== null, events.slice(-3));
  check("Escape is claimed while voice is busy", (await escapeHeld()) === true);
  const pressed = performance.now();
  await main.evaluate("globalThis.__playfulVoiceE2E.interrupt(); 1");
  const cancelled = await waitFor("cancelled", pressed, 2000);
  check(`Escape cancels the answer${cancelled ? ` (${Math.round(cancelled.at - pressed)} ms)` : ""}`, cancelled !== null, events.slice(-3));
  await Bun.sleep(300);
  check("Escape aborts the request to the brain", brainAborted);
  check("Escape is given back right after the interrupt", (await escapeHeld()) === false);
  page.close();
  main.close();
} catch (error) {
  failed++;
  console.error(`✗ ${(error as Error).message}`);
}

console.log(failed ? `\n${failed} voice check(s) failed.` : "\nAll voice checks passed.");
done(failed ? 1 : 0);
