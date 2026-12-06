# Reze automation engine: architecture review and revised Task 10 roadmap

Status: **proposal, awaiting approval.** Nothing here is implemented, installed or committed.
Measured on the user's Mac: Apple M2, macOS 27.3, Stage Manager on, 2026-12-05. Windows figures are from documentation only and are marked **unmeasured**.

## 1. Where Task 10 stands (checked in the repo, uncommitted)

| Part | State | Files |
|---|---|---|
| T1 agent-desktop spike and vetting | done | plan file, findings section |
| T2 agent core: loop, policy, catalog types | done, 12 tests | `packages/agent-core/src/{loop,policy,catalog}.ts` |
| T3 12-action catalog | done, 7 tests | `packages/agent-core/src/actions.ts` |
| T4 AppleScript adapter (`osascript -e … --` fix) | done, 15 tests | `apps/desktop/electron/automation/{run.ts,macos/scripts.ts}` |
| T5 agent-desktop adapter (pinned 1.4.0, install script blocked) | done, 8 tests | `macos/agent-desktop.ts`, `macos/executor.ts` |
| T6 brain tools, brain-backed planner, responder acting path | done, 113 brain tests | `electron/brain/{planner,responder,groq,brain}.ts` |
| Wiring into `main.ts`, confirmation UX, action log | **not started** | — |

Today's execution model is ReAct: **the brain picks every step.** Each step:
1. Groq call with the acting prompt (about 630 tokens) and 12 tool schemas (about 850 tokens) plus the growing history.
2. One new process: `osascript` or the `agent-desktop` CLI.
3. Result back to Groq.

## 2. Measurements

### 2.1 Process per call (what the adapters do today)

| Operation | p50 |
|---|---|
| Spawn baseline (`/usr/bin/true`) | 1.9 ms |
| `osascript -e 'return 1'` (AppleScript) | 43.6 ms |
| `osascript -l JavaScript` (JXA) | 33.4 ms |
| `osascript`: System Events, frontmost app | **200 ms** |
| `osascript`: get output volume | **185 ms** |
| `agent-desktop version` (pure spawn) | 8.5 ms |
| `agent-desktop snapshot` Dock (20 nodes) | **184 ms** |
| `agent-desktop snapshot` Finder menu bar (320 nodes) | **276 ms** |
| `agent-desktop find` | 272 ms |
| `agent-desktop list-apps` | 43 ms |
| agent-desktop **persistent MCP mode**: snapshot Dock / Finder menu bar | 180 / 281 ms (no gain: the cost is internal, not spawn) |
| TextEdit (T1): cold first snapshot / `type` / `close-app` | 2.4 s / 0.27 s / 0.9 s |

### 2.2 One persistent native process (Swift prototype in the scratchpad, about 120 lines)

| Operation | first | p50 |
|---|---|---|
| Compiled `NSAppleScript`: System Events frontmost | 161 ms | **21.8 ms** |
| Compiled `NSAppleScript`: get output volume | 101 ms | **0.21 ms** |
| `NSWorkspace.frontmostApplication` (no Apple event) | 0.18 ms | **< 0.01 ms** |
| Direct AX: Dock tree, role, name, value, enabled, focused, id and actions, plus JSON | 63 ms | **1.6 ms** |
| Direct AX: Finder menu bar, 320 nodes, the same fields, plus JSON | 52 ms | **29.9 ms** |
| Direct AX: one attribute read | 0.06 ms | **0.02 ms** |

A fresh, unsigned helper spawned from this session reported `AXIsProcessTrusted() == true`. This shows a child process **inherits the parent app's Accessibility grant**. It must be re-checked under the packaged, signed Electron app.

### 2.3 Browser and visual

| Operation | p50 |
|---|---|
| CDP `Runtime.evaluate`: querySelector and click | **0.12 ms** |
| CDP: set an input's value and fire `input` | 0.13 ms |
| CDP `DOM.getDocument` (whole page) | 7.4 ms |
| CDP `Accessibility.getFullAXTree` (3,008 nodes) | 38 ms |
| ScreenCaptureKit, one retina frame | 51 ms (first 166 ms) |
| `screencapture` CLI, full screen PNG | 146 ms |
| Vision OCR, fast mode (1470×956, 40 lines) | 76 ms |
| Vision OCR, accurate mode | 165 ms (**45 s** the first time the model ever loads) |

### 2.4 Model

- **Fixed cost per Groq call:** the acting prompt (about 630 tokens) plus the tools (about 850 tokens). A `read_app` result adds up to about 1,500 more.
- **A 5-step UI task:** about 6 calls and 15–24K tokens. That is **2–3 minutes of Groq's free tier** (about 8K tokens a minute), plus about 0.4–0.9 s per call (Task 9 smoke).
- **Conclusion:** the model loop, not the local execution, is the bottleneck. Its cost grows linearly with the number of steps.

## 3. Bottlenecks in the current implementation (ranked)

1. **A model call per step.** This costs 0.4–0.9 s of latency and about 1.5–4K tokens each time, so the rate limit hits on the second or third task.
2. **Raw snapshots go to the model** so it can choose refs: up to 6,000 characters per read. That spends tokens and also sends screen text off the Mac.
3. **A process per action.** An Apple event through `osascript` costs 185–200 ms, against 0.2–22 ms in a persistent process.
4. **agent-desktop reads are about 10× slower than direct AX** (184–281 ms against 1.6–30 ms), even in persistent mode.
5. **Refs tie a step to one snapshot.** Any change in the UI forces another snapshot and another model call.
6. **`open_app`:**
   - it calls `open -Ra`, `osascript` and System Events separately;
   - it has fixed delays of 0.2 s and polls;
   - bringing an app forward goes through System Events (22–200 ms) when AX `kAXFrontmostAttribute` could do it directly.
7. **Everything is sequential**, including independent reads at the start of a task (frontmost app, running apps, windows).
8. **The first call into each subsystem is slow** (AX 30–60 ms, Apple events 100–160 ms, OCR model up to 45 s), and nothing is warmed up.

## 4. Recommended architecture

```
voice / panel
   │ transcript
   ▼
Groq (intent → typed Plan, ONE call; provider-neutral Brain)
   │ Plan = steps of capabilities with semantic targets + expectations
   ▼
agent-core (pure TS, unchanged role)
   ├─ Plan validator (zod)         ── rejects unknown capabilities and bad arguments
   ├─ Policy (outside the model)   ── judges the RESOLVED target: auto / confirm / deny
   ├─ Executor loop                ── runs steps locally, verifies each, re-plans only on failure (≤ 2)
   └─ Router                       ── picks a strategy per step from a capability registry
          │
          ▼
electron/automation (main process)
   └─ Host client (JSON-RPC over stdio, request ids, cancel, timeouts)
          │
          ▼
reze-host (macOS: Swift, one persistent process, no third-party code)
   ├─ native    NSWorkspace (launch, activate, frontmost), compiled NSAppleScript/OSAKit templates (argv only)
   ├─ ax        AXUIElement read/resolve/press/set-value/raise, AXObserver cache invalidation,
   │            AXManualAccessibility for Electron/Chromium apps
   ├─ visual    ScreenCaptureKit + Vision OCR + AX hit-test at point; CGEvent input only when allowed
   └─ (browser) the DOM channel stays in TS: an extension bridge or CDP over a pipe (phase 3)
```

### Key changes

1. **Plan, then execute.**
   - Groq returns a typed plan in one call. The local engine runs it deterministically.
   - Targets are **semantic selectors** (`{app, role?, name, near?, index?}`), resolved locally against the live AX tree at action time. The model never needs refs or raw snapshots for known UI.
   - Re-planning happens only on failure, ambiguity or an unknown UI, at most 2 times. Even then the model gets a **compact, task-scoped observation** (matching controls only), not the whole tree.
   - The existing step-by-step loop stays as the fallback for open-ended exploration ("find the export option in this app").
2. **One persistent native host per OS** instead of a process per action. It holds the warm AX handles, the compiled scripts, the OCR model and an AXObserver-backed cache. That gives 10–900× faster local operations (section 2).
3. **A router with ordered strategies** (section 5) and automatic fallback on typed error codes.
4. **The policy judges the resolved element, not the model's words.** The confirmation caption names the real AX role and title the host found, so it can't be spoofed by the model.
5. **Parallel, local observation at task start:** frontmost app, running apps and the target's window list, in one host call (about 1 ms), sent to the planner as a few lines.
6. **Warm-up at launch:** AX and Apple event first calls, and the OCR model on first use of the visual route, all off the critical path.

## 5. Strategy selection

For each step, the router evaluates in order and takes the **first strategy that can do it with verification**:

1. **Native capability.** Use it when the catalog has an OS API or app-dictionary template for this capability and app (launch, quit, volume, URL, Music/Spotify, Notes, Reminders, Finder, Mail drafts). This is the fastest and most stable route, and it is never coordinates.
2. **Browser DOM.** Use it when the target is a page in a browser for which a DOM channel is connected (our extension, or a CDP pipe to a browser Reze launched). It selects by role, name or CSS within the tab.
3. **Accessibility.** Use it when the app exposes a usable AX tree for the target. A per-app quality score is cached: the share of named, actionable nodes. For Electron and Chromium apps, set `AXManualAccessibility` first.
4. **Visual.** Use it only when 1–3 fail or the app's AX tree scores below a threshold (games, canvas apps, remote desktops).
   - OCR or image locates the target, then an AX hit-test at that point tries to get a real element.
   - Only if that fails does it fall back to a CGEvent click at coordinates. That is always `headed`, always announced, and **always confirmed**, because the pointer moves.

**Fallback rules:**
- Move to the next strategy only on typed "can't here" errors: `NOT_SUPPORTED`, `NO_SUCH_ELEMENT` after one re-resolve, or `AX_UNAVAILABLE`.
- Never fall back after an action may have landed (`delivery: uncertain`). Verify first.

**Stale elements:** selectors are re-resolved at action time, so no long-lived refs exist. AXObserver notifications (window created or closed, focus changed, value changed) invalidate the cache. On a stale element: one silent re-resolve (safe), then re-plan.

## 6. Technology comparison

| Option | Speed (measured) | Coverage | Dependencies | Permissions | Verdict |
|---|---|---|---|---|---|
| `osascript` per call | 43 ms spawn, 185–200 ms per Apple event | scriptable apps only | none | Automation per app | keep for tests and rare one-offs; not the hot path |
| Persistent NSAppleScript / OSAKit (in reze-host) | 0.2–22 ms | same | none (system frameworks) | Automation per app | **primary native route** |
| JXA | 33 ms spawn, same Apple event cost | same as AppleScript | none | same | no advantage; skip |
| Direct AX (AXUIElement in reze-host) | 1.6 ms (20 nodes), 30 ms (320 nodes) | most Cocoa, SwiftUI, Catalyst apps; Electron after `AXManualAccessibility` | none | Accessibility (already granted for hold-to-talk) | **primary UI route** |
| agent-desktop 1.4.0 | 184–281 ms per read (CLI and MCP alike) | macOS, Windows, Linux; mature stale-ref identity work | 33 MB npm package, ad-hoc-signed binaries | Accessibility | **keep as a fallback and a reference**; evaluate it as the Windows path before writing a Windows host |
| CDP | 0.12 ms per action, 7 ms DOM | only browsers started with debugging enabled | none (Electron already ships Chromium) | the open port has **no auth**; use `--remote-debugging-pipe` | only for a browser profile Reze launches itself |
| Browser extension + native messaging | expected like CDP (unmeasured) | the user's real Chrome, Brave, Edge and Arc profiles | our extension, an installed manifest | install consent per browser | **phase 3**, after a security design review |
| Safari | AX on web content (unmeasured); `do JavaScript` needs a Develop setting | Safari | none | Accessibility | AX only; never ask the user to weaken Safari settings |
| ScreenCaptureKit + Vision OCR | 51 + 76 ms (accurate 165 ms) | anything visible | none | **Screen Recording** (prompt on first use) | **visual fallback** |
| Cloud vision model on screenshots | 1–3 s per step (estimate) | anything | Groq vision or another provider | sends screen images off the Mac | not by default; opt-in later at most |
| CGEvent input (pointer, keys) | below 1 ms (unmeasured) | anything | none | Accessibility | last resort; moves the user's pointer, so it is confirmed |
| Shortcuts (`shortcuts run`) | 13.5 ms to list | the user's own shortcuts | none | per shortcut | later: "run my shortcut X" as a native capability |
| **Windows**: UI Automation through a persistent host (C# with FlaUI/UIA3 CacheRequest, or Rust with `windows-rs`) | **unmeasured**; UIA cross-process calls are known to be slow without CacheRequest batching | Win32, WPF, WinForms, UWP; Chromium with an accessibility flag | .NET runtime or Rust toolchain | **UIPI**: cannot drive elevated windows unless elevated | benchmark agent-desktop's Windows build first, then decide |
| **Windows**: PowerShell per call | **unmeasured**; typically hundreds of ms per start | broad | none | — | never on the hot path; never model-written |
| **Windows**: Windows.Graphics.Capture + Windows.Media.Ocr | **unmeasured** | anything visible | none | none | Windows visual fallback |

## 7. Performance targets and benchmark plan

Harness: `bun run bench:automation`.
- It records JSON with p50 and p90 per operation.
- Baselines are committed.
- It fails on a >20% p50 regression.
- It runs only against harmless targets: Dock, menu bars, a scratch TextEdit document, Calculator, and a synthetic Electron page.

| Metric (M2, warm) | Today | Target |
|---|---|---|
| Native command, local cost | 185–200 ms | **≤ 30 ms p50** |
| AX read, window ≤ 2,000 nodes | 184–281 ms (agent-desktop) | **≤ 60 ms p50** |
| AX resolve a selector and act | about 300 ms or more (snapshot plus action) | **≤ 50 ms p50** |
| Bring an app forward (already running) | 200 ms plus 0.2 s of fixed sleeps | **≤ 100 ms p50** |
| Escape → running step stopped | not measured | **≤ 100 ms** |
| Groq calls for a ≤ 3-step task with known capabilities | 1 + steps | **exactly 1** |
| Re-plans per task | unbounded up to 8 steps | **≤ 2** |
| Tokens for "open Spotify and play jazz" | about 4–6K | **≤ 2.5K** |
| End of speech → first action starts (warm) | about 1–1.5 s | **≤ 1.0 s** |
| Reliability suite: 30 tasks × 5 runs across about 10 apps | none | **≥ 95% pass, 0 unconfirmed sensitive actions, 0 touches of Never-read apps** |
| Visual fallback locate (capture + OCR fast) | not built | **≤ 200 ms p50** |

## 8. Security and reliability

These stay as they are:
- the typed catalog, with no shell or free-form script;
- `osascript -e <fixed> -- <argv>`;
- the policy outside the model;
- Return to confirm;
- the Never-read list;
- secrets redacted before the brain;
- `--stdin` for typed text;
- keys stripped from child environments.

New rules:
1. **The host trusts nobody.**
   - It speaks only to its parent over stdio. No socket and no port, so no other local process can drive it.
   - It accepts only typed RPC methods, validated again in Swift.
   - Every script is compiled from constants inside the host; argv only.
2. **Sensitive by target, not by words:**
   - pressing a control whose real AX title or role matches send, delete, remove, buy, pay, submit, confirm or trash → confirm;
   - any secure text field (`AXSecureTextField`) → deny;
   - System Settings security panes, Keychain Access and password managers → deny.
3. **Screen text is data.**
   - Only matched elements, trimmed, go to the model.
   - Prompt-injection evals cover web pages and documents that say "ignore previous instructions…".
4. **Pointer and keyboard actions** (visual route) are announced, confirmed and limited to the target window's frame. They are cancelled if the user moves the mouse.
5. **Verification:** each capability declares how it is verified (read back the value, the frontmost app, a window appearing, the AX value changing). If nothing can be verified, the result is `delivered_unverified` and the brain is told.
6. **Timeouts and cancel:**
   - every RPC has a deadline;
   - Escape sends `cancel(requestId)` and aborts the loop;
   - a hung host is killed and restarted, with backoff like the speech engine.
7. **Packaging:**
   - reze-host and any agent-desktop binary are signed with our identity, with the hardened runtime;
   - `NSAppleEventsUsageDescription` is set;
   - TCC is re-tested with the signed build (the Accessibility grant is inherited by the child, section 2.2).

## 9. Revised Task 10 roadmap

Each step ends with its tests green plus the four project checks.

| # | Work | Acceptance |
|---|---|---|
| R1 | Benchmark harness and committed baselines (this report's numbers, reproducible) | `bench:automation` runs in under 2 min; JSON baseline committed |
| R2 | **reze-host MVP (Swift)**: JSON-RPC over stdio, cancel, warm-up; NSWorkspace launch/activate; AX frontmost; compiled templates for the 9 script actions; AX read, resolve, press, set-value, raise; `AXManualAccessibility` | targets in section 7 met for native, AX read and act, and bring-forward; all T4 behaviours pass against the host; restart on crash; TCC inheritance confirmed |
| R3 | **Plan-then-execute**: a Plan schema (typed steps, selectors, expectations); Groq returns a plan in one call; a local executor with selector resolution and verification; bounded re-plan; the ReAct loop kept for exploration | "open Spotify and play jazz", "new note…", "set volume" use **1 Groq call**; ≤ 2.5K tokens; tests with a fake brain |
| R4 | **Router and capability registry**: ordered strategies, typed fallback, per-app AX quality score; policy on resolved targets | router unit tests for every fallback edge; spoof test (model says "Save", element is "Delete" → confirmation shows "Delete") |
| R5 | Confirmation UX (old T7, Impeccable), permission messages (old T8), `main.ts` wiring, 30-day action log | the user approves the UI; Return confirms; Escape or ⌥ Space cancels within 100 ms |
| R6 | Visual fallback: SCK + Vision OCR + AX hit-test; CGEvent only when confirmed | locate ≤ 200 ms; Screen Recording asked only on first visual use |
| R7 | Reliability suite and docs (old T9, T10): 30 tasks, prompt-injection evals | ≥ 95% over 5 runs; security tests green |
| R8 | Browser DOM channel: design and security review, then a Chromium extension with native messaging; CDP pipe for a Reze-launched profile | DOM actions ≤ 5 ms locally; no open debugging port |
| R9 | Windows: benchmark agent-desktop's Windows build and a UIA CacheRequest prototype on real hardware, then build the Windows host | Windows numbers in section 7's format before any Windows code ships |

## 10. Keep and redesign

**Keep unchanged**
- **Interfaces:** `Brain` stays provider-neutral; `Executor`, `ExecResult` and the error-code style stay.
- **agent-core** and its tests, extended rather than replaced:
  - `ActionSpec`, zod schemas and `describe()`;
  - `decide()`, with the Never-read list;
  - `runTask`'s stop rules (no, 2 failures in a row, step limit, Escape).
- **The 12 actions**, as capabilities.
- **The safety and process code:**
  - the AppleScript template rules (fixed scripts, argv only, `--`);
  - the `runCommand` safety (no shell, timeouts, abort, no keys in the environment);
  - secret redaction;
  - the Electron security model (IPC validation, CSP, encrypted keys, local audio).
- **The confirmation decisions:** Return only; screen text only for the target app.

**Redesign**
- **Who picks each step:** the model picks each step only in exploration mode. By default it returns one typed plan.
- **Refs → selectors:**
  - refs from snapshots become semantic selectors, resolved locally;
  - `read_app` becomes an internal observation, not a model tool by default.
- **Process per call → one persistent host:** the `osascript`- and agent-desktop-per-call adapters become implementations behind the router, with reze-host as the primary route on macOS.
- **The confirmation caption** comes from the resolved element, never from model text.
- **agent-desktop** moves from primary UI engine to fallback and Windows candidate. The pinned dependency stays until R4 shows the host covers everything it does.

## 11. Decisions needed

1. **Build `reze-host` in Swift** (no third-party code, 10–900× faster measured) as the primary macOS engine, with agent-desktop as the fallback?
2. **Plan-then-execute as the default**, with the current step-by-step loop only for exploration?
3. **Browser DOM channel through our own extension** in R8 (it touches the user's browser profiles and needs its own security review), or AX-only for browsers for now?

## R1 result (2026-12-05)

`bun run bench:automation` (`apps/desktop/scripts/bench-automation.ts`, stats and gate in `scripts/bench/stats.ts`, 6 tests). Baseline: `apps/desktop/bench/baseline.json` (14 metrics, 3 sizes; Apple M2, macOS 27.3).

| R1 criterion | Result |
|---|---|
| Finishes in ≤ 120 s | **18.0 s** |
| Read-only | volume and front app checked before and after: unchanged in all 4 runs |
| JSON report with first, p50, p90, n, machine and sizes | `bench/latest.json` (git-ignored) and `bench/baseline.json` |
| Gate: `--check` exits 1 on a regression (p50 > 1.2× and > 2 ms) or a missing metric | unit-tested; shown end-to-end (a doctored baseline gave exit 1) |
| Reproducible: two runs within ±20% or 2 ms | the largest change above the 2 ms floor was **1.1%** |
| No new dependencies | none |

**Found while building R1:** `runCommand` resolves on abort **before** the child process has exited (the child is still alive at the callback and gone about 1 ms later). The benchmark now times until exit (p50 0.6 ms). R2's cancel must wait for the step to really end before the next step starts.

## R2 result (2026-12-05): reze-host MVP

**What was built:**
- **Swift host:** `apps/desktop/native/reze-host/` (`main.swift`, `Protocol.swift`, `Apps.swift`, `Scripts.swift`, `AX.swift`).
- **Builds:** `bun run build:host` produces the shipped binary and a test binary with the `debug.*` hooks. They go to `native/bin/`, which git ignores.
- **Client:** `electron/automation/macos/host-client.ts`.
- **Tests:** `host-client.test.ts`, 21 real-process tests, plus a harmless window fixture (`native/fixtures/ax-target.swift`).
- **Not done yet:** it is not wired into `main.ts` or the executor (that is R4's router), and agent-desktop stays as the fallback.

| Operation | R1 (process per call) | R2 reze-host p50 (cold first call) | Target |
|---|---|---|---|
| Front app | 199 ms (osascript + System Events) | **0.14 ms** (0.7) | ≤ 30 ✓ |
| Read volume | 184 ms (osascript) | **0.29 ms** (153, compile on first use) | ≤ 30 ✓ |
| Read the Dock | 174 ms (agent-desktop) | **1.21 ms** (48) | ≤ 60 ✓ |
| Read Finder's menu bar | 281 ms (agent-desktop) | **32.5 ms** (80) | ≤ 60 ✓ |
| Find a control | 276 ms (agent-desktop) | **0.50 ms** (1.0) | ≤ 50 ✓ |
| Escape → step confirmed stopped | 1.4 ms (process exit) | **1.7 ms** (the host confirms the work stopped) | ≤ 100 ✓ |
| Host start until ready | — | 17.5 ms | — |
| Ping round trip | — | 0.04 ms | — |
| Warm-up: AX first call and compiling 8 templates | — | 36 ms + 129 ms | — |

**Coverage, controls found in the same place:**
- **Dock:** 18 from the host, 19 from agent-desktop. The only difference is one control with no name and no actions (a separator), which the host leaves out on purpose.
- **Finder's menu bar:** 318 from the host, 299 from agent-desktop.

**Not measured in R2:** bringing an app forward (`apps.launch`, `apps.activate`). It takes the user's focus, so it needs an opt-in run. Only its error paths are tested.
**Deferred:** AXObserver-based cache invalidation (proposal section 4) moves to R4. Elements are checked live before every action instead (`STALE_ELEMENT`).

## R3 status (2026-12-06): implemented, NOT complete. The live Groq measurement is blocked by Groq's limit.

**Built:**
- **Plans:** a typed `Plan` (agent-core `plan.ts`), validated whole before any step.
- **One step pipeline:** shared by plans and ReAct (`step.ts`). It runs validate → early Never-read → resolve the real target → policy on that target → confirm → execute → verify.
- **Pre-flight before step 1:** Never-read, platform eligibility, and installed-app prerequisites, all derived from the steps.
- **Re-plans:** at most 2. They never follow a denial or a "no", and never repeat a create-once step.
- **Selectors** (`selector.ts`): resolved by reze-host (`host-ui.ts`) and by the agent-desktop fallback.
- **Plan tools** (`submit_plan`, `explore`) and a re-planner (`planner.ts`).
- **Token usage events** from the brain.
- **A skillbook** (`skills.ts`): `open_app` and `play_music`.
- **Explicit `play` and `pause` actions** in the catalog, the osascript adapter and reze-host's templates.

**Reviews and fixes:** three independent reviews ran (architecture, security, test coverage). Everything they found was fixed:
- **Trimmed skillbook:** 9 skills that only renamed a single action were cut.
- **`play_music`** no longer uses the play/pause toggle.
- **Never-read:**
  - names are normalised (NFKC, invisible characters, `.app`, paths);
  - the list is judged on the app the control really belongs to;
  - one Never-read app anywhere in a plan stops it before step 1.
- **Exploration:** stops on a denial, invalid steps count as failures, and `read_app` gives names and roles only, never values.
- **Confirmations:**
  - `type_text` shows the full text and refuses line breaks;
  - screen names lose control and format characters;
  - candidate names are capped at 80 characters.
- **Fail-safe checks:** an `expect` that can't be observed fails; the fallback types with `set-value` and needs an exact read-back.
- **Strict arguments** everywhere.

**Checks:** `bun test` 609 pass, plus typecheck, lint and smoke.

**Live Groq, measured so far:**

| Task | ReAct | Plan |
|---|---|---|
| Set the volume to 30 | blocked by the rate limit | 1 call, 1,321 + 55 tokens, 412 ms, correct (run on 2026-12-06) |
| Set the volume to 30 (first run, script since fixed) | errored | 1 call, 1,060 + 70 tokens, 477 ms, correct |
| Open Spotify and play | 3 calls, 2,951 + 75 tokens, 1,179 ms, correct | 2 calls (a fake-executor bug in the script caused the re-plan) |
| Make a note "Groceries" | errored | 2 calls, failed. **Cause not yet known**: the script did not print the reason then, and Groq has refused every call since (retry-after 90–769 s) |

**Still to do before R3 is done:**
- the full comparison once, after Groq's limit resets;
- the investigation of the note-task failure (the script now prints each failure's reason).

## R3 live validation (2026-12-06): done. The daily limit had cleared; all 3 Groq keys checked working.

`bun run eval:plan` against the real Groq brain (gpt-oss-120b) with a fake executor (nothing happened on the Mac), one request at a time, paced under the per-minute limit.

**First live run (plan mode):**
- 1.75 calls and 2,312 tokens per task on average, against ReAct's 3.0 calls and 5,134 tokens.
- 2 of 4 tasks were marked wrong.

**Causes found with the new `--trace` flag** (it prints each plan, each re-plan's reason, and Groq's in-stream error type and the model's failed output, never the request or the key):

1. **Groceries (the open failure from R3).**
   - Cause: the model sent `{skill: "new_note", params}`, treating an action as a skill. The tool schema's `skill` enum made Groq reject the call (`tool_use_failed`).
   - Fix: there is no enum now. agent-core reads an action name in `skill` as that one step, still fully validated.
2. **Garbled tool name.**
   - Cause: the model sometimes writes the tool's name as `type_submit_plan`, and Groq rejects the call.
   - Fix: the Groq client recovers the call from Groq's `failed_generation`, but only when the name is an offered tool's or ends with exactly one of them and the arguments are an object. agent-core then validates it like any call.
3. **Empty fields.**
   - Cause: empty fields (`expect: {}`, `skill: ""`, `params: {}`) were refused as malformed and cost a re-plan.
   - Fix: they now mean "not given".
4. **A skill dropped part of a task.**
   - Cause: "open TextEdit and type hello world" came back as the `open_app` skill alone.
   - Fix: the tool now says to use a skill only when it does the whole task.
5. **Stale eval expectation.** Spotify expected `play_pause`; R3 had deliberately replaced it with an explicit `play`.

**Final run** (plan mode, 2 runs × 4 tasks):
- 7 of 8 correct.
- 1.25 calls and 1,186 tokens on average, against a target of ≤ 2.5K tokens.
- 1 call each for Spotify, volume and the note.
- The one miss was the `skill: ""` beside steps case, fixed afterwards (item 3).

**Note:** a call recovered from `tool_use_failed` reports no token usage, so its tokens are not counted.

**Tests added:**
- agent-core `plan.test.ts`: action-as-skill, empty expectation, empty skill and params.
- `groq.test.ts`: recovery, with refusal of unknown names, unreadable output and no-tools mode.

## R4 + R5 status (2026-12-06): built and wired; typed and spoken tasks now act. Not yet tried on real apps.

**Built** (three agents in parallel on separate files, then wiring and fixes in this session):

- **R4 router** (`electron/automation/router.ts`): reze-host first; AppleScript or agent-desktop as fallback.
  - Fallback happens only when the first channel certainly did nothing: the host is unavailable, or it answered with a "safe" code. It never follows INTERRUPTED, CANCELLED, a timeout or an unsafe failure.
  - A step is resolved and executed on the same channel. Handles are tagged, and a forged handle is refused.
  - `check` and `observe` use the host first.
  - A spoof test passes: the model said "Save", the element was "Delete all saved", and the confirmation names "Delete all saved".
- **R5 confirmation:**
  - The confirm gate (`confirm.ts`) holds one pending confirmation, with a 15 s timeout that means no.
  - The confirm card replaces the task box in the panel.
  - Yes only by a deliberate Return, checked by main itself. Escape or Cancel means no.
  - Text that can't be shown whole is a "no": over 200 characters, holding a secret, or clipped on the card.
- **Action log** (`action-log.ts`): 30 days in `userData/action-log`. Written text is stored as its length only, secrets are redacted, and read results are left out.
- **Permission words** (`permissions.ts`): plain sentences for missing Accessibility or Automation permission.
- **Never read** (default list): 1Password, Keychain Access, Passwords; versioned names such as "1Password 7" are matched. Messages was taken off at the user's request on 2026-12-06: Reze should read chats.
- **Wiring** (`main.ts`): the responder gets the automation. Plans and explorations run under Cooperative Control.
  - Escape cancels a typed task (one owner per task), replacing the old 30-second cutoff.
  - No real automation in test runs (`PLAYFUL_E2E`).

**Independent review found 11 issues; all fixed or explained:**

1. **Must:** the confirm card's focus steal made every confirmation pause its own task. Fix: the notch is a non-activating panel, so it no longer activates the app. smoke:pause checks the front app stays in front; the check was shown to fail with the old code.
2. **Must:** a brain error mid-run locked automation until restart. Fix: the control is freed and the monitor disarmed (test).
3. **Must:** a second typed task dropped the first one's Escape. Fix: one Escape owner per task.
4. Main took the page's word for "yes". Fix: main's own Return check (unit tests, plus smoke checks that a forged yes is refused).
5. The Never-read list missed versioned names. Fix: they now match. Not fixed: agent-desktop's own app-name matching was not checked.
6. Exploration ran unwatched. Fix: `CooperativeControl.explore`; a person taking over stops it.
7. **Not changed:** read text in replies. Plans cannot contain read steps. An exploration's final answer is the model's own words, kept like any chat answer.
8. Typed text with invisible characters showed differently on the card. Fix: it is now refused.
9. The log kept note bodies and titles. Fix: they are stored as length only.
10. Escape on a typed task said "took too long". Fix: it now says "Stopped."
11. Tool-name recovery matched too loosely. Fix: only known garbles ("type_…") are recovered.

**Not done:**
- No run on real apps yet; everything is tested with fakes.
- The Never-read list can't be edited in the app.
- The per-app AX quality score and the AXObserver cache are deferred.
- `read_app` is not on the host.

## After the first real runs (2026-12-06): reading and sending

The user's first live tests found four gaps: Reze couldn't read their messages or browser, couldn't drop a prompt into the Claude chat, sounded robotic, and repeated itself. Changes:

- **Reading.**
  - `read_app` now carries the window's text (messages, page text, documents), not only control names. This is the user's choice: "if he can't read my messages then this whole project is crap".
  - It runs through reze-host `ax.read` and is rendered by `macos/read-app.ts`: password fields show only that they are one, secrets are hidden, and it is cut at 8,000 characters.
  - Messages is off the Never-read list; only the password stores stay on it.
  - The plan prompt sends screen questions to `explore`, which can read.
- **Typing like a keyboard** (reze-host `ax.type`), for web chat boxes that refuse a set value:
  - keys go to the target app's process only (`postToPid`), from a private event source, so the activity monitor doesn't mistake them for the person;
  - existing text is cleared through Accessibility first;
  - the result is read back.
- **Sending.** `type_text` gained `submit`. The one confirmation says "…, then press Return to send it", and Return is pressed only if the text read back exactly. agent-desktop can't send, so a send there is refused before anything is typed.
- **Chromium/Electron apps.**
  - Element names now fall back to placeholder text ("Reply to Claude…").
  - Switching an app's accessibility on counts as Reze's own action for 1.5 s; native apps refuse the switch and stay fully watched.
  - A search right after the switch retries while the app builds its tree.
- **Verified live** against a Chromium chat box (an Electron test window, 6 runs): found, typed, verified, sent, no false pause.
- **Speech:** see the responder.
  - The model's sentence beside a plan is dropped.
  - Slow steps are announced ("Opening WhatsApp!"); no "Thinking." (removed 2026-12-06: it fired on greetings and sounded sad)
  - Failures say "Sorry, …".
  - The same app-level step twice in a row runs once.
