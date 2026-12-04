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
const electron = Bun.spawn(["bunx", "electron", ".", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`], {
  cwd: appDir,
  stdout: "ignore",
  stderr: "ignore",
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
await run("addEventListener('securitypolicyviolation', (e) => console.error('CSP violation:', e.violatedDirective, e.blockedURI))");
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
check("pill is 260px wide and menu-bar tall", box.w === 260 && box.h >= 30 && box.h <= 40, box);
check("pill sits at the top centre of the screen", box.y === 0 && Math.abs(box.x * 2 + box.w - box.screenW) <= 2, box);

const info = await run<{ name?: string; version?: string }>("window.api.getAppInfo()");
check("getAppInfo returns the app's identity", info?.name === "Playful AI" && info?.version === "0.1.0", info);
check("status dot reads Connected", (await run("document.querySelector('[role=status]').textContent")) === "Playful AI: Connected");
const apiKeys = await run<string[]>("Object.keys(window.api).sort()");
check(
  "window.api exposes only the four bridge methods",
  JSON.stringify(apiKeys) === '["getAppInfo","getVoiceShortcut","onNotchOpenRequested","setNotchOpen"]',
  apiKeys,
);
// `registered` is false when another copy (say, a dev run) already holds the shortcut, so only its shape is checked.
const shortcut = await run<{ accelerator?: string; registered?: unknown }>("window.api.getVoiceShortcut()");
check("voice shortcut is Option/Alt + Space", shortcut?.accelerator === "Alt+Space" && typeof shortcut.registered === "boolean", shortcut);
const opened = await run<{ w: number; h: number }>("window.api.setNotchOpen(true).then(() => new Promise((r) => setTimeout(() => r({ w: innerWidth, h: innerHeight }), 300)))");
check("opening grows the window to the 400 x 156 panel", opened?.w === 400 && opened?.h === 156, opened);
const rejected = await run<string>("window.api.setNotchOpen({ width: 9999 }).then(() => 'accepted', (e) => String(e.message))");
check("a window size from the page is rejected", typeof rejected === "string" && rejected.includes("Invalid IPC input"), rejected);
const closed = await run<number>("window.api.setNotchOpen(false).then(() => new Promise((r) => setTimeout(() => r(innerWidth), 300)))");
check("closing shrinks the window back to the pill", closed === 260, closed);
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

check("window.open is blocked", (await run("window.open('https://example.com')")) === null);
await run("location.href = 'https://example.com'; 1");
await Bun.sleep(800);
check("navigation to other sites is blocked", (await run("location.href")) === APP_URL);
check("camera permission is denied", (await run("navigator.permissions.query({ name: 'camera' }).then((p) => p.state)")) === "denied");

check("no console errors or CSP violations while loading", loadProblems.length === 0, loadProblems);

ws.close();
console.log(failed ? `\n${failed} check(s) failed.` : "\nAll production checks passed.");
done(failed ? 1 : 0);
