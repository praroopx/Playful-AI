/**
 * `bun run smoke:pause`: the paused-task card (Cooperative Control, P4) end to end in the PRODUCTION build, before
 * R4/R5 connect real runs. A test-only hook in main (unpackaged + PLAYFUL_E2E=1, reached through main's --inspect
 * port) starts a fake three-step task that pauses after its first step; it touches no app, no reze-host and no
 * screen. Checks: the pause mark and caption, the card's size and words, Escape doing nothing while paused, Close only
 * hiding the panel, Return pressing nothing, Continue (resumed, ended), the uncertain question's answers, Stop being
 * final, and no console errors or CSP violations. Pass --no-build to reuse the last build, --shots <dir> to save
 * screenshots of the card.
 */
import { $ } from "bun";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const appDir = path.join(import.meta.dir, "..");
const PAGE_PORT = 9338;
const MAIN_PORT = 9339;
const shotsArg = process.argv.indexOf("--shots");
const SHOTS = shotsArg > 0 ? process.argv[shotsArg + 1] : null;

if (!process.argv.includes("--no-build")) await $`bun run build`.cwd(appDir).quiet();

const profile = mkdtempSync(path.join(os.tmpdir(), "playful-pause-smoke-"));
const electron = Bun.spawn(["bunx", "electron", `--inspect=${MAIN_PORT}`, ".", `--remote-debugging-port=${PAGE_PORT}`, `--user-data-dir=${profile}`], {
  cwd: appDir,
  stdout: "ignore",
  stderr: "ignore",
  // The fake task never talks to a brain; no key is passed on.
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !["GROQ_API_KEY", "PLAYFUL_E2E_BRAIN_URL"].includes(key))), PLAYFUL_E2E: "1" },
});
const done = (code: number) => {
  electron.kill();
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

/** A minimal DevTools client with a 15 s limit per call; collects errors and CSP violations. */
async function devtools(url: string) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });
  let id = 0;
  const problems: string[] = [];
  const pending = new Map<number, (value: unknown) => void>();
  ws.onmessage = (message) => {
    const data = JSON.parse(String(message.data));
    if (data.id) pending.get(data.id)?.(data.result);
    if (data.method === "Runtime.exceptionThrown") problems.push(data.params.exceptionDetails.text);
    if (data.method === "Runtime.consoleAPICalled" && data.params.type === "error") problems.push(data.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(" "));
  };
  const send = (method: string, params: object = {}) =>
    new Promise<{ result?: { value?: unknown }; exceptionDetails?: { text: string }; data?: string }>((resolve, reject) => {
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
  return { send, evaluate, problems, close: () => ws.close() };
}

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `  → ${JSON.stringify(detail)}`}`);
};

try {
  const page = await devtools(await target(PAGE_PORT, (t) => t.type === "page" && t.url.startsWith("app://")));
  const main = await devtools(await target(MAIN_PORT, () => true));
  await page.send("Runtime.enable");
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: "addEventListener('securitypolicyviolation', (e) => console.error('CSP violation:', e.violatedDirective, e.blockedURI))",
  });
  await page.send("Page.reload");
  await Bun.sleep(2500);

  const hook = (call: string) => main.evaluate(`globalThis.__playfulPauseE2E.${call}`);
  const pausedId = () => hook("pausedId()") as Promise<string | null>;
  /** Waits up to 3 s for a page condition; returns the last value of `read`. */
  const until = async <T>(read: string, ok: (v: T) => boolean, ms = 3000): Promise<T> => {
    const end = Date.now() + ms;
    let value = await page.evaluate<T>(read);
    while (!ok(value) && Date.now() < end) {
      await Bun.sleep(50);
      value = await page.evaluate<T>(read);
    }
    return value;
  };
  const size = "({ w: innerWidth, h: innerHeight })";
  const card = `(() => { const c = document.querySelector('section[aria-label="Paused task"]'); return c && getComputedStyle(c).opacity === '1' ? c.innerText : null; })()`;
  const markOn = `(() => { const m = document.querySelector('[class*="pauseMark"]'); return !!m && getComputedStyle(m).opacity === '1'; })()`;
  const button = (label: string) => `[...document.querySelectorAll('section[aria-label="Paused task"] button')].find((b) => b.textContent === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)})`;
  const press = (key: string, code: string, keyCode: number) =>
    page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode }).then(() => page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode }));
  const shot = async (name: string) => {
    if (!SHOTS) return;
    const { data } = (await page.send("Page.captureScreenshot", { format: "png" })) as unknown as { data: string };
    writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
  };

  // 1. A pause: caption, then the still pause mark; the panel does not open by itself.
  await hook('start("pause")');
  const caption = await until<string>("document.querySelector('p[class*=caption]')?.textContent ?? ''", (t) => t === "Paused. You clicked.");
  check("a pause shows the caption “Paused. You clicked.”", caption === "Paused. You clicked.", caption);
  await Bun.sleep(600); // the outline has grown and the words have faded in
  await shot("1-caption");
  check("the pause mark waits for the caption to go", !(await page.evaluate<boolean>(markOn)));
  check("the panel does not open by itself", (await page.evaluate<string | null>(card)) === null);
  check("the pause mark shows in the right ear once the caption has gone", await until<boolean>(markOn, Boolean, 5000));
  await shot("1b-mark");

  // 2. Opened (as from the Dock): the card at 340 x 196 with the reason, steps and controls; nothing focused.
  await hook("open()");
  const opened = await until<{ w: number; h: number }>(size, (s) => s.h === 196);
  check("opened while paused, the window is the 340 x 196 card", opened.w === 340 && opened.h === 196, opened);
  const words = await until<string | null>(card, (t) => t !== null);
  check(
    "the card says why, what is done and what is left, with Continue and Stop",
    !!words && words.includes("You clicked, so I paused.") && words.includes("Set the volume to 20%") && words.includes("Set the volume to 40%") && words.includes("Continue") && words.includes("Stop"),
    words,
  );
  check("no control has focus when the card opens", (await page.evaluate<string>("document.activeElement?.tagName ?? ''")) !== "BUTTON");
  await shot("2-card");

  // 3. Escape while paused does nothing; Return presses nothing; Close only hides the panel.
  const id = await pausedId();
  await press("Escape", "Escape", 27);
  await Bun.sleep(400);
  check("Escape while paused changes nothing: the card stays and the task stays paused", (await page.evaluate<string | null>(card)) !== null && (await pausedId()) === id);
  await page.evaluate(`${button("Continue")}.focus()`);
  await press("Enter", "Enter", 13);
  await Bun.sleep(300);
  check("Return on a focused Continue presses nothing", (await pausedId()) === id && (await page.evaluate<string | null>(card)) !== null);
  await page.evaluate(`${button("Close panel")}.click()`);
  const hidden = await until<{ w: number; h: number }>(size, (s) => s.h <= 40);
  check("Close only hides the panel: the window shrinks, the task stays paused, the mark stays", hidden.h <= 40 && (await pausedId()) === id && (await page.evaluate<boolean>(markOn)), { hidden, id: await pausedId() });

  // 4. Continue: resumed, then ended; nothing paused afterwards.
  await hook("open()");
  await until<string | null>(card, (t) => t !== null);
  await page.evaluate(`${button("Continue")}.click()`);
  const after = await until<string>("document.querySelector('[role=status]:not(.sr-only)')?.textContent ?? ''", (t) => t.length > 0);
  check("Continue resumes and ends the task; the card goes and its last words show", (await pausedId()) === null && (await page.evaluate<string | null>(card)) === null, { after, id: await pausedId() });

  // 5. An uncertain step: the question and two answers instead of Continue; Stop is final.
  await hook('start("question")');
  await until<boolean>(markOn, Boolean, 5000);
  await hook("open()");
  const asked = await until<string | null>(card, (t) => t !== null && t.includes("before you took over?"));
  check(
    "an uncertain step asks, with “Yes, skip it” / “No, do it again” and no Continue",
    !!asked && asked.includes("Did I set the volume to 40% before you took over?") && asked.includes("Yes, skip it") && asked.includes("No, do it again") && !asked.includes("Continue"),
    asked,
  );
  await shot("3-question");
  const second = await pausedId();
  await page.evaluate(`${button("Stop")}.click()`);
  await Bun.sleep(400);
  check("Stop ends the paused task", (await pausedId()) === null && (await page.evaluate<string | null>(card)) === null);
  const again = await page.evaluate<{ accepted: boolean }>(`window.api.resumeAutomation({ id: ${JSON.stringify(second)} })`);
  check("a stopped task can never be continued", again.accepted === false, again);
  await shot("4-stopped");

  // 6. R5: a sensitive step waits for Return. The panel opens itself for it; there is no yes button.
  const confirmCard = `(() => { const c = document.querySelector('section[aria-label="Confirm step"]'); return c && getComputedStyle(c).opacity === '1' ? c.innerText : null; })()`;
  const result = () => hook("lastResult()") as Promise<string | null>;
  const untilResult = async () => {
    const end = Date.now() + 3000;
    let r = await result();
    while (r === null && Date.now() < end) {
      await Bun.sleep(50);
      r = await result();
    }
    return r;
  };
  const frontApp = async () => (await $`lsappinfo info -only name ${(await $`lsappinfo front`.text()).trim()}`.text()).trim();
  const frontBefore = await frontApp();
  await hook('start("confirm")');
  const asking = await until<string | null>(confirmCard, (t) => t !== null);
  await Bun.sleep(300);
  const frontDuring = await frontApp();
  check("the confirm card does not take the front from the app in use (no false takeover)", frontDuring === frontBefore, { frontBefore, frontDuring });
  check("a sensitive step opens the confirm card with exactly what will happen", !!asking && asking.includes("Click “Delete” in Test App") && asking.includes("Return"), asking);
  const sized = await page.evaluate<{ w: number; h: number }>(size);
  check("the confirm card uses the open panel's size (340 x 106)", sized.w === 340 && sized.h === 106, sized);
  const buttons = await page.evaluate<string[]>(`[...document.querySelectorAll('section[aria-label="Confirm step"] button')].map((b) => b.textContent)`);
  check("the confirm card has no yes button (only Cancel)", JSON.stringify(buttons) === '["Cancel"]', buttons);
  await shot("5-confirm");
  await Bun.sleep(500); // Return counts only once the card has finished arriving
  await press("Escape", "Escape", 27);
  check("Escape on the confirm card says no: nothing is clicked", (await untilResult()) === "declined (clicks: 0)", await result());
  await until<string | null>(confirmCard, (t) => t === null); // the old card has gone before the next one comes
  await hook('start("confirm")');
  await until<string | null>(confirmCard, (t) => t !== null);
  await page.evaluate(`[...document.querySelectorAll('section[aria-label="Confirm step"] button')].find((b) => b.textContent === "Cancel").click()`);
  check("Cancel says no: nothing is clicked", (await untilResult()) === "declined (clicks: 0)", await result());
  await until<string | null>(confirmCard, (t) => t === null);
  await page.evaluate("window.__confirmId = null; window.api.onAutomationEvent((e) => { if (e.type === 'confirm') window.__confirmId = e.id; }); 1");
  await hook('start("confirm")');
  await until<string | null>(confirmCard, (t) => t !== null);
  await Bun.sleep(500);
  // Review finding 4: the page's word is not enough; main wants a real Return in the panel.
  const forged = await page.evaluate<{ accepted: boolean }>("window.api.confirmAutomation({ id: window.__confirmId, yes: true })");
  check("a yes from the page without a real Return key press is refused, and the card stays", forged.accepted === false && (await page.evaluate<string | null>(confirmCard)) !== null && (await result()) === null, forged);
  await hook('press("Return")'); // through Electron's input path, which main's Return check watches
  check("Return says yes: the step runs once", (await untilResult()) === "finished (clicks: 1)", { result: await result(), keys: await hook("keys()") });
  check("the confirm card goes when the confirmation is over", (await until<string | null>(confirmCard, (t) => t === null)) === null);
  check("no console errors or CSP violations", page.problems.length === 0, page.problems);
  page.close();
  main.close();
} catch (error) {
  console.error(`✗ ${(error as Error).message}`);
  failed++;
}
console.log(failed ? `\n${failed} check(s) failed.` : "\nAll pause checks passed.");
done(failed ? 1 : 0);
