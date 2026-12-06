/**
 * `bun run smoke`: builds the app, launches the PRODUCTION build (app://) with a throwaway
 * profile and a local-only debug port, and checks the security and protocol rules in the
 * real renderer. Exits 1 if any check fails. Pass --no-build to reuse the last build.
 */
import { $ } from "bun";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const appDir = path.join(import.meta.dir, "..");
const PORT = 9333;
const APP_URL = "app://desktop/";

if (!process.argv.includes("--no-build")) await $`bun run build`.cwd(appDir);

// A separate profile, so a running dev copy's single-instance lock and data are left alone.
const profile = mkdtempSync(path.join(tmpdir(), "playful-smoke-"));
const MAIN_PORT = 9334;
const electron = Bun.spawn(["bunx", "electron", `--inspect=${MAIN_PORT}`, ".", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`], {
  cwd: appDir,
  stdout: "ignore",
  stderr: "ignore",
  // A shell that exports PLAYFUL_E2E must not switch the voice test hook on here, and the smoke test
  // never talks to Groq: the development key (Bun loads .env.local) is not passed on.
  env: Object.fromEntries(Object.entries(process.env).filter(([key]) => !["PLAYFUL_E2E", "GROQ_API_KEY", "ZHIPU_API_KEY"].includes(key))),
});
const done = (code: number) => {
  electron.kill();
  rmSync(profile, { recursive: true, force: true });
  process.exit(code);
};

async function findPage(): Promise<{ webSocketDebuggerUrl: string }> {
  for (let i = 0; i < 100; i++) {
    if (electron.exitCode !== null) throw new Error("Electron exited before the page loaded.");
    try {
      const targets = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
      const page = targets.find((t) => t.type === "page" && t.url.startsWith(APP_URL));
      if (page) return page;
    } catch {
      // debug port not up yet
    }
    await Bun.sleep(200);
  }
  throw new Error(`No ${APP_URL} page appeared within 20s.`);
}

/** Opens the page's DevTools socket. Seen once in testing: a socket opened just as the page appeared never connected, so wait 5s and retry with a freshly listed target. */
async function connect(): Promise<WebSocket> {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const socket = new WebSocket((await findPage()).webSocketDebuggerUrl);
    const opened = await Promise.race([
      new Promise<boolean>((resolve) => {
        socket.onopen = () => resolve(true);
        socket.onerror = () => resolve(false);
      }),
      Bun.sleep(5000).then(() => false),
    ]);
    if (opened) return socket;
    socket.close();
  }
  throw new Error("Could not open a DevTools connection to the page after 3 tries.");
}

let ws: WebSocket;
try {
  ws = await connect();
} catch (error) {
  console.error(`✗ ${(error as Error).message}`);
  done(1);
  throw error; // unreachable; tells TypeScript `ws` is set below
}

// Minimal Chrome DevTools Protocol client over `ws`.
type CdpResult = {
  result?: { value?: unknown };
  exceptionDetails?: { text: string; exception?: { description?: string } };
};
let nextId = 0;
const pending = new Map<number, (result: CdpResult) => void>();
const problems: string[] = [];
ws.onmessage = (message) => {
  const data = JSON.parse(String(message.data));
  if (data.id) pending.get(data.id)?.(data.result);
  if (data.method === "Runtime.exceptionThrown") problems.push(data.params.exceptionDetails.text);
  if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") {
    problems.push(data.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(" "));
  }
  if (data.method === "Log.entryAdded" && ["error", "warning"].includes(data.params.entry.level)) problems.push(`${data.params.entry.text} ${data.params.entry.url ?? ""}`.trim());
};
/** Every DevTools call fails after 10s, naming itself, so a stuck step can never hang the run. */
const send = (method: string, params: object = {}) =>
  new Promise<CdpResult>((resolve) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      console.error(`✗ DevTools call timed out after 10s: ${method} ${JSON.stringify(params).slice(0, 120)}`);
      ws.close();
      done(1);
    }, 10_000);
    pending.set(id, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
    ws.send(JSON.stringify({ id, method, params }));
  });
// Returns the value, or { threw } when the page threw; callers name the shape they expect.
const run = async <T = unknown>(expression: string): Promise<T> => {
  const { result, exceptionDetails } = await send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
    // DevTools lifts the CSP eval block for code it runs unless told not to; measure what pages get.
    allowUnsafeEvalBlockedByCSP: false,
  });
  return (exceptionDetails ? { threw: exceptionDetails.exception?.description ?? exceptionDetails.text } : result?.value) as T;
};

// Reload with listeners on, so load-time errors and CSP violations are captured.
await send("Runtime.enable");
await send("Log.enable");
await send("Page.enable");
// Installed before the reloaded document's own scripts run: a listener added to the current page dies with
// it on reload, and Chromium logs no console message for a blocked eval, so a load-time one went unseen.
await send("Page.addScriptToEvaluateOnNewDocument", {
  source: "addEventListener('securitypolicyviolation', (e) => console.error('CSP violation:', e.violatedDirective, e.blockedURI, (e.sourceFile || '?') + ':' + e.lineNumber + ':' + e.columnNumber))",
});
await send("Page.reload");
await Bun.sleep(2500);
// Only what happened during load counts; the checks below cause 404s on purpose.
const loadProblems = [...problems];

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `  → ${JSON.stringify(detail)}`}`);
};

const location = await run("location.href");
check("loads the production build over app://", location === APP_URL, location);

const box = await run<{ w: number; h: number; x: number; y: number; screenW: number }>("({ w: innerWidth, h: innerHeight, x: screenX, y: screenY, screenW: screen.width })");
check("closed, the window is panel-wide (340) and menu-bar tall, the pill drawn in its middle", box.w === 340 && box.h >= 30 && box.h <= 40, box);
check("pill sits at the top centre of the screen", box.y === 0 && Math.abs(box.x * 2 + box.w - box.screenW) <= 2, box);

const info = await run<{ name?: string; version?: string }>("window.api.getAppInfo()");
check("getAppInfo returns the app's identity", info?.name === "Playful AI" && info?.version === "0.1.0", info);
check("screen-reader status reads Connected", (await run("document.querySelector('[role=status]').textContent")) === "Playful AI: Connected");
const apiKeys = await run<string[]>("Object.keys(window.api).sort()");
check(
  "window.api exposes only the sixteen bridge methods",
  JSON.stringify(apiKeys) ===
    '["ask","cancelVoice","clearBrainKey","endVoiceAudio","getAppInfo","getBrainStatus","getVoiceStatus","onAutomationEvent","onNotchOpenRequested","onVoiceEvent","requestVoiceAccess","resumeAutomation","sendVoiceAudio","setBrainKey","setNotchMode","stopAutomation"]',
  apiKeys,
);
// `registered` is false when another copy (say, a dev run) already holds the shortcut, so only its shape is checked.
const voice = await run<{ accelerator?: string; registered?: unknown; mode?: string; models?: string }>("window.api.getVoiceStatus()");
check(
  "voice status: Option/Alt + Space, hold or toggle, models ready or missing",
  voice?.accelerator === "Alt+Space" && typeof voice.registered === "boolean" && ["hold", "toggle"].includes(voice.mode ?? "") && ["ready", "missing"].includes(voice.models ?? ""),
  voice,
);
// macOS resizes the window asynchronously: wait (up to 2 s) until it reaches the expected size, then report it.
const sizeAfter = (mode: string, ready: string) =>
  `window.api.setNotchMode('${mode}').then(() => new Promise((r) => { const end = performance.now() + 2000; const tick = () => ((${ready}) || performance.now() > end ? r({ w: innerWidth, h: innerHeight }) : setTimeout(tick, 25)); tick(); }))`;
const opened = await run<{ w: number; h: number }>(sizeAfter("open", "innerWidth === 340 && innerHeight === 106"));
check("opening grows the window to the 340 x 106 panel", opened?.w === 340 && opened?.h === 106, opened);
const captioned = await run<{ w: number; h: number }>(sizeAfter("caption", "innerWidth === 340 && innerHeight === 84"));
check("the voice caption sizes the window to 340 x 84", captioned?.w === 340 && captioned?.h === 84, captioned);
const rejected = await run<string>("window.api.setNotchMode({ width: 9999 }).then(() => 'accepted', (e) => String(e.message))");
check("a window size from the page is rejected", typeof rejected === "string" && rejected.includes("Invalid IPC input"), rejected);
// P4: main grants the tall paused card only while a task is really paused; otherwise the page gets the panel.
const pausedRefused = await run<{ w: number; h: number }>(sizeAfter("paused", "innerWidth === 340 && (innerHeight === 106 || innerHeight === 196)"));
check("the paused card's size is refused while no task is paused (the panel's size instead)", pausedRefused?.w === 340 && pausedRefused?.h === 106, pausedRefused);
const noTask = await run<{ accepted?: boolean }>("window.api.resumeAutomation({ id: '6f1c0a52-3d1e-4b8a-9f00-1c2d3e4f5a6b' })");
check("Continue with no paused task is refused", noTask?.accepted === false, noTask);
const closed = await run<{ w: number; h: number }>(sizeAfter("closed", "innerHeight <= 40"));
check("closing shrinks the window back to the pill's height, same width (no sideways jump)", closed?.w === 340 && (closed?.h ?? 99) <= 40, closed);
const ended = await run<string>("window.api.endVoiceAudio(1).then(() => 'ok', (e) => String(e.message))");
check("ending audio with no voice turn open is a harmless no-op", ended === "ok", ended);
const badTurn = await run<string>("window.api.cancelVoice(-1).then(() => 'accepted', (e) => String(e.message))");
check("a bad voice turn id is rejected", typeof badTurn === "string" && badTurn.includes("Invalid IPC input"), badTurn);
const badAccess = await run<string>("window.api.requestVoiceAccess('https://example.com').then(() => 'accepted', (e) => String(e.message))");
check("voice access requests only accept the two fixed actions", typeof badAccess === "string" && badAccess.includes("Invalid IPC input"), badAccess);
const brain = await run<Record<string, unknown>>("window.api.getBrainStatus()");
check("brain status says no key, and never carries a key", brain?.configured === false && brain?.source === "none" && JSON.stringify(Object.keys(brain ?? {}).sort()) === '["configured","fallback","model","source"]' && (brain?.fallback as { configured?: boolean })?.configured === false, brain);
const badKey = await run<string>("window.api.setBrainKey('not-a-key').then(() => 'accepted', (e) => String(e.message))");
check("only a Groq- or GLM-shaped key can be saved", typeof badKey === "string" && badKey.includes("Invalid IPC input"), badKey);
const emptyTask = await run<string>("window.api.ask('   ').then(() => 'accepted', (e) => String(e.message))");
check("an empty typed task is rejected", typeof emptyTask === "string" && emptyTask.includes("Invalid IPC input"), emptyTask);
check("sending bad audio does not throw in the page", (await run("(window.api.sendVoiceAudio(1, new Float32Array([9])), 'sent')")) === "sent");
check("no Node.js in the renderer", (await run("typeof require + typeof process")) === "undefinedundefined");

const csp = await run<string | null>("fetch('/').then((r) => r.headers.get('content-security-policy'))");
check("responses carry the CSP", typeof csp === "string" && csp.includes("default-src 'self'"), csp);
check("CSP never allows eval", typeof csp === "string" && !csp.includes("unsafe-eval"), csp);
const evalResult = await run<string>("(() => { try { eval('1'); return 'ran'; } catch (e) { return String(e && e.name); } })()");
check("eval is blocked", evalResult === "EvalError", evalResult);

const traversal = await run<{ status: number; leaked: boolean }>("fetch('/%2e%2e/%2e%2e/%2e%2e/etc/passwd').then(async (r) => ({ status: r.status, leaked: (await r.text()).includes('root:') }))");
check("path traversal gets 404 and leaks nothing", traversal.status === 404 && !traversal.leaked, traversal);
const missing = await run<{ status: number; isNext404: boolean }>("fetch('/no-such-page/').then(async (r) => ({ status: r.status, isNext404: (await r.text()).includes('404') }))");
check("unknown route gets Next's 404 page with status 404", missing.status === 404 && missing.isNext404, missing);
const asset = await run("fetch(document.querySelector('script[src]').src).then((r) => r.status)");
check("bundled scripts load (200)", asset === 200, asset);
const worklet = await run<{ status: number; type: string | null }>("fetch('/pcm-capture.worklet.js').then((r) => ({ status: r.status, type: r.headers.get('content-type') }))");
check("the microphone worklet is served as JavaScript", worklet.status === 200 && /javascript/.test(worklet.type ?? ""), worklet);
const capture = await run<string>("new AudioContext({ sampleRate: 16000 }).audioWorklet.addModule('/pcm-capture.worklet.js').then(() => 'loaded', (e) => String(e))");
check("the worklet loads into a 16 kHz AudioContext under the CSP", capture === "loaded", capture);

check("window.open is blocked", (await run("window.open('https://example.com')")) === null);
await run("location.href = 'https://example.com'; 1");
await Bun.sleep(800);
check("navigation to other sites is blocked", (await run("location.href")) === APP_URL);
check("camera permission is denied", (await run("navigator.permissions.query({ name: 'camera' }).then((p) => p.state)")) === "denied");
const mic = await run("navigator.permissions.query({ name: 'microphone' }).then((p) => p.state)");
check("microphone permission is allowed for the app (hold-to-talk)", mic === "granted" || mic === "prompt", mic);

check("no console errors or CSP violations while loading", loadProblems.length === 0, loadProblems);

// The end-to-end hooks (scripts/smoke-voice.ts, scripts/smoke-pause.ts) must not exist in a normal run.
// Any failure reaching main's inspector fails this check instead of throwing past done() and leaving Electron running.
const hook = await (async () => {
  try {
    const mainTarget = ((await (await fetch(`http://127.0.0.1:${MAIN_PORT}/json/list`)).json()) as { webSocketDebuggerUrl: string }[])[0];
    const mainSocket = new WebSocket(mainTarget.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      mainSocket.onopen = resolve;
      mainSocket.onerror = reject;
    });
    const value = await Promise.race([
      new Promise<unknown>((resolve) => {
        mainSocket.onmessage = (m) => resolve(JSON.parse(String(m.data)).result?.result?.value);
        mainSocket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: "typeof globalThis.__playfulVoiceE2E + ' ' + typeof globalThis.__playfulPauseE2E", returnByValue: true } }));
      }),
      Bun.sleep(10_000).then(() => "timed out"),
    ]);
    mainSocket.close();
    return value;
  } catch (error) {
    return `could not reach main: ${(error as Error).message}`;
  }
})();
check("the voice and pause test hooks are absent without PLAYFUL_E2E", hook === "undefined undefined", hook);

ws.close();
console.log(failed ? `\n${failed} check(s) failed.` : "\nAll production checks passed.");
done(failed ? 1 : 0);
