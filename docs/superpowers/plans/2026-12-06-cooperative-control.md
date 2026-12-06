# Cooperative Control for Reze (macOS): plan for approval

Status: **plan only**. Nothing is implemented. It is separate from the pending R3 validation. It uses no Groq requests and no key changes, and it covers macOS only.

It consolidates four parallel reviews: research (CUA, agent-desktop, macOS primitives), architecture, security/privacy, and testing. Where they disagreed, the ruling is stated below.

## 1. Goals (from the brief)

1. Human activity in Reze's target window pauses execution immediately (target: ≤ 100 ms).
2. The unfinished plan and the completed steps are preserved.
3. Reze never resumes on its own. It resumes only with the user's explicit permission.
4. Before resuming, Reze looks at the app again, resolves every target again and verifies the current state.
5. An action whose outcome is uncertain is never repeated blindly.
6. Keystrokes and typed content are never captured or stored.

## 2. What exists elsewhere (research)

**trycua/cua (Rust macOS driver):**
- It undoes focus theft after the fact: `focus_steal.rs` watches `didActivateApplication` and re-activates the previous app.
- It yields to the human in only one case. `focus_arbiter.rs` checks `CGEventSourceSecondsSinceLastEventType(HIDSystemState, mouse-down / flagsChanged) < 1 s`, and if the user acted it leaves the focus change alone.
- It polls the window list every 25 ms after each action (`window_change_detector.rs`).
- It uses private SkyLight calls to undo key-focus theft.
- It has **no pause-on-human-activity**, no AXObserver and no Secure Input check.

**vercel-labs/agent-desktop:**
- It refuses, up front, any action that would steal focus or move the cursor (`interaction_policy.rs`, `POLICY_DENIED`).
- A machine-wide lease coordinates agents with each other, not with the human.
- It never retargets stale refs.
- It has **no human-activity handling** in production code.

**Conclusion:** neither project does what is asked here. The design below is Reze's own. It borrows CUA's idle-counter idea and agent-desktop's refuse-don't-repair idea.

## 3. Rulings on the subagents' disagreements

| Question | Positions | Ruling |
|---|---|---|
| How to detect input | Architecture: a listen-only event tap filtered by target pid. Security and research: **no tap**; poll per-type idle counters. | **No event tap of any kind.** A keyboard tap is a keylogger by construction (key codes, `CGEventKeyboardGetUnicodeString`) and risks the separate Input Monitoring prompt. Per-type idle counters (`CGEventSourceSecondsSinceLastEventType(.hidSystemState, type)`) give the *kind* of input and nothing else. |
| Which input counts | Security: any input anywhere pauses. Testing and architecture: only input in the target window. | **Target-scoped, failing safe** (decision D1). Keyboard counts when the target app is in front (keys go to the front app). Clicks and scrolls count when the pointer is inside the target window's frame, checked inside the host and never sent out. Unknown target frame or front app → any input counts. |
| Mouse moves | Architecture: count past 24 px. Testing: never. | **Never.** A moving pointer does not interfere with Accessibility actions, and counting it causes false pauses. Clicks, scrolls and drags count. |
| Existing uiohook hook | Already sees every key code in Electron main (push-to-talk). | **Frozen to push-to-talk and Escape only.** A test fails if any other file subscribes to it. The monitor never uses it. |
| Interrupted exploration (ReAct) | — | Stops ("You took over, so I stopped"). Only typed plans can be paused and resumed. |
| Where the paused plan lives | — | In memory only, never on disk. It is dropped on Stop, a new task, quit, or expiry (decision D3). |

## 4. Architecture

```
reze-host (Swift)                          Electron main                                  renderer (notch panel)
Monitor.swift (own thread, armed only    →  host-client.ts: onEvent, strict zod parse  →   paused notice:
  while a run is active):                    CooperativeControl (cooperative.ts):           "You took over. Done: …  Left: …"
  • every 50 ms: per-type idle counters      idle → running → paused → running → idle     [Continue] [Stop]
    (mouse-down L/R/other, scroll, key-down) owns the pause gate (AbortSignal reason      automation:resume / :cancel
  • pointer-in-target check (NSEvent           Paused) and the PausedPlan (memory)          (sender-checked, validated)
    .mouseLocation vs the target window's
    AX frame; inside the host only)
  • NSWorkspace: activate, Space change,
    sleep, screen lock, session switch
  • AXObserver on the target pid: focused
    window/element changed, window/sheet
    created, element destroyed
    (never ValueChanged/TitleChanged)
  • IsSecureEventInputEnabled()
  → event {"event":"activity","kind":K,"at":ms}
  → latch: mutating jobs not yet started fail INTERRUPTED (retry safe)
```

### 4.1 Telling Reze's actions from the human's

- **Reze's actions make no input events.** Its current actions are AX calls, NSWorkspace calls and Apple Events, so any change in the idle counters is human.
  - To verify in Phase 0: a change in the counters after Reze's own `AXPress` or `setValue` would show otherwise.
  - The visual fallback planned for R6 will post its events from a private event source. Phase 0 must verify that this does not reset the hardware counters.
- **Window and app notifications can come from Reze's own actions.** Each mutating host method sets an "own change" window lasting until 1 s after the method ends, for the expected target pid only. Notifications inside that window are Reze's. Input events are never suppressed.
- **While Reze's confirmation is open:**
  - Reze's own panel coming to the front is not interference, and neither is the Return key while Reze itself is in front.
  - A click in the target window **is** interference. It aborts the confirmation and nothing was done.

### 4.2 Pause and resume state machine (owned by `electron/automation/cooperative.ts`)

```
idle --run--> running --activity (target-scoped)--> paused --user Continue--> resuming --checks pass--> running
                 |                                     |                         |--checks fail--> re-plan (≤2 total) / stop
                 +--Escape / Stop / voice stop--> idle  +--Stop / Escape / new task / expiry--> idle
```

**How the pause reaches the step pipeline:**
- `act()` passes `AbortSignal.any([cancel, pauseGate])`. The gate aborts with `reason: Paused(kind)`, and `AbortSignal.any` keeps the first reason, so pause and cancel can be told apart.
- Every existing checkpoint in `runStep` (after resolve, after confirm, after execute) and the host's wait-for-cancel then work unchanged.

**What `runStep` reports when paused**, as a delivery status:
- **none:** aborted before execute, or the host confirmed `CANCELLED`/`INTERRUPTED` with retry safe.
- **done:** the action returned ok and verified.
- **uncertain:** anything else (host killed, crash, `verified: false`, an osascript or agent-desktop path aborted mid-run). `Observation.outcome` gains `"uncertain"`.

**What `runPlan` returns when paused:** `stopped: "paused"` plus `{id, steps, next, done, replans, uncertain?}`. The re-plan closure is kept with it.

**Resume (`runPlan({ resumeFrom })`), checks in order before any execute:**
1. Re-validate the whole plan.
2. Re-run the pre-flight (Never-read, platform, installed apps) on what is left. The Never-read list may have changed while paused.
3. Observe (front app) and re-check the last done step's expectation.
4. Resolve each step's target fresh, never reusing old handles.
5. Run the normal policy and confirmation.

If the target is gone or renamed, the plan goes to a re-plan with nearby names; it never executes something else. If the app is no longer in front, Reze asks before bringing it forward.

**An uncertain step on resume:**
- **Verifiable** (`type_text` reads the value back): if the effect is present, mark it done and skip it. If absent, ask.
- **Not verifiable** (`click`): ask the user: *"Did ‘Send’ get clicked? [It happened, skip it] [Do it again, I'll confirm] [Stop]"*.
- **Never repeated automatically.** The repeat guard in `runPlan` treats `uncertain` like `done` for every action, not only `once` actions.

## 5. IPC changes

**reze-host (Swift):**
- `monitor.watch {app, element?, confirming, clear}` → `{armed: true}`. Idempotent; it re-targets. `clear` resets the latch, and is used only at run start and on Continue.
- `monitor.stop {}`.
- Event `{"event":"activity","kind":K,"at":<ms, rounded to 100>}`, where K is one of:
  - `key | click | scroll | app | window | sheet | gone | secure-input | screen-locked | sleep | session | monitor-lost`.
- `Method` gains `mutates: Bool`. For mutating methods, `Job.check()` also fails on the latch (`INTERRUPTED`, retry safe).
- `permissions` reports `secureInput` (a bool, never who holds it).
- Test build only: `debug.activity {kind}` to inject events. The shipped binary answers `UNKNOWN_METHOD`.

**`host-client.ts`:**
- `onEvent(listener)`, parsing activity lines with a strict schema.
- A line with an unknown key or kind → `monitor-lost`, which pauses and restarts the host.
- A host exit while armed → `monitor-lost`.

**`packages/shared`:**
- New `automation.ts`:
  - `AutomationEventSchema`: `paused {id, reason, done: string[], left: string[], uncertain?}` | `resumed {id}` | `ended {id, say}`
  - `AutomationResumeSchema = z.strictObject({ id: z.uuid(), uncertain: z.enum(["happened", "redo"]).optional() })`
- `channels.ts`: `automation:event` (main → renderer), `automation:resume` and `automation:cancel` (renderer → main).
- `DesktopApi`, `preload.ts`, and `ipc.ts` (`assertTrusted` + `parseInput`). A stale id is a no-op.

**`agent-core`:**
- the `Paused` abort reason;
- the `"uncertain"` outcome;
- `PausedPlan`;
- `runPlan({ resumeFrom })`;
- the repeat guard extended to uncertain steps.

**Voice and Escape:**
- Starting push-to-talk pauses an active run, so speaking to Reze is never interference that loses work.
- A fixed phrase match handles "stop", "cancel", "continue" and "go on" (no brain call). Whether "continue" counts as permission is decision D2.
- Escape cancels; it never pauses. While paused, Escape is released back to the user.

## 6. Privacy and permissions (security review)

**No new permission prompt.**
- Idle counters, `NSEvent.mouseLocation`, NSWorkspace notifications and `IsSecureEventInputEnabled()` need no permission. Phase 0 verifies this on macOS 27.
- AXObserver uses the Accessibility permission reze-host already inherits.
- Never called: `CGRequestListenEventAccess`, `CGEvent.tapCreate`, `addGlobalMonitorForEvents`.

**Data-minimisation contract:**

| | |
|---|---|
| **An activity event may carry only** | its kind and a timestamp rounded to 100 ms |
| **It never carries** | key codes, characters, modifier flags, keystroke counts or timing, pointer coordinates, window titles, AX values, or the names of other apps |

- **Edge-triggered:** the monitor sends one event, then latches silent until resume. This closes the typing-rhythm side channel.
- **Enforced in Swift:** `enum ActivityKind: String` has no associated values, and `Monitor.emit(_:)` is the only path to stdout. Enforced again in TypeScript with a strict zod schema.

**Fail closed:** if the monitor can't run (no Accessibility, the AXObserver fails to attach, the host crashed, no heartbeat), automation does not run.

**Secure Input and other system states:**
- **Secure Input on, or the target's focused element is a password field:** emit `secure-input` and pause.
- **Screen lock, sleep or a fast user switch:** pause, cancel the in-flight job, detach observers, and log nothing while locked.
- **Never** try to find out who holds Secure Input.

**Action log** (30-day JSONL, R5):
- `{type:"paused", runId, step, reason, at:<ISO, to the second>}`
- `{type:"resumed", by:"user"}`

Nothing more.

**Threats:**
1. **An app fakes "human" input.** That can only cause a pause, which is the safe direction. Nothing in the activity stream can resume a run.
2. **Reze's own actions misread.** Covered by §4.1.
3. **A future change turns the monitor into a keylogger.** Covered by:
   - a source-scan test that forbids key-code/character APIs, taps and value notifications in `reze-host/*.swift`;
   - a test that freezes uiohook subscribers to push-to-talk and Escape;
   - a new line in the `docs/architecture.md` security table.

## 7. Implementation phases (each needs its tests green plus the four project checks)

| Phase | Work | Acceptance |
|---|---|---|
| **P0 Spike, 1 day (no product code)** | On this Mac, a scratch Swift probe checks: (a) the idle counters need no prompt and see real clicks, scrolls and keys; (b) Reze's AXPress/setValue/AppleScript **do not** change them; (c) `NSEvent.mouseLocation` and the AX window frame agree under Stage Manager; (d) AXObserver latency for focus/window/sheet; (e) `IsSecureEventInputEnabled` behaviour. | A written result for each of a–e. If (a) or (b) fails, stop and re-plan before P1. |
| **P1 Host monitor** | `Monitor.swift`, `monitor.watch`/`stop`, the latch, the `mutates` flag, the `debug.activity` test hook, fixture additions (count presses on stdout, `sheet`/`rename`/`close` stdin commands). | The privacy source-scan test, a strict event shape under 120 bytes, the shipped binary refusing `debug.*`, and the scenarios in §8.B. |
| **P2 agent-core pause semantics** | The `Paused` reason, `paused` and `uncertain` outcomes, PausedPlan, `resumeFrom`, the repeat guard. | Scenarios §8.A 1–16, including the 500-run randomized property test. |
| **P3 Main and IPC** | `cooperative.ts`, host-client `onEvent`, `automation:*` channels, voice and Escape integration. **Still not wired to real tasks** until R4/R5 wire automation itself. | IPC contract tests, a stale id being a no-op, never resuming after 10 minutes on a fake clock. |
| **P4 Paused panel UI (Impeccable)** | The notch panel's paused state, Continue/Stop, and the uncertain-step question. | The user approves the UI. The manual script in §8.E passes. |
| **P5 Measure** | `coop.pause` and `coop.pause.engine` in `bench-automation.ts`. | Pause p90 ≤ 100 ms; 0 steps after a pause; 0 duplicated uncertain actions; front app and volume unchanged. |

## 8. Test plan (testing review, condensed)

**A. Unit tests with fakes, run anywhere:**
- Activity arriving:
  - between resolve and execute;
  - during confirmation (a pause, not "declined"; on resume it re-resolves and asks again);
  - during an action (cancel confirmed → none; host killed → uncertain);
  - just after the action finished;
  - while an expectation check is running.
- Reze's own window change → no pause.
- Input in another app → no pause; switching away from the target → pause.
- 200 events in 50 ms → exactly one pause.
- Pause then Stop → the old id is rejected.
- No auto-resume after 10 minutes on a fake clock.
- Resume:
  - after the target moved, it resolves again;
  - after a rename, it re-plans with nearby names;
  - after the window is gone, nothing executes;
  - when the app isn't in front, it asks.
- An uncertain `type_text` that reads back present is skipped; an uncertain `click` asks.
- A pause during re-planning; Escape winning over a pause.
- A randomized property test (500 runs): no execute after a pause, every step at most once, and done + uncertain + left always add up to the whole plan.

**B. Real processes on a Mac with Accessibility:**
- the fixture's press counter proves exactly one press before the pause;
- resuming never presses twice;
- Reze's own click opening a sheet does not pause, but the fixture opening a sheet itself does;
- a rename or close while paused;
- the shipped binary has no `debug.activity`;
- the front app is unchanged.

Human input is simulated only through `debug.activity` and the fixture's own stdin commands. Never through global CGEvent posting or `osascript keystroke`.

**C. Privacy:**
- every activity line's keys must be in the allowlist;
- the checkpoint, the action log and the brain's input carry only the activity kind;
- the Swift source scan;
- the uiohook subscriber freeze.

**D. Bench:** see P5.

**E. Manual, about 5 minutes:**
1. Click in a TextEdit document mid-run: it pauses within a blink.
2. Wait 30 s: nothing resumes.
3. Type `zq7canary`, then search the logs and data folder for it: no hits.
4. Continue: it looks again, then lists what's done and what's left, and types nothing twice.
5. Switch apps, then Continue: it asks before bringing TextEdit forward.
6. Close the document while paused: it says the document is gone.
7. Escape while paused: nothing resumes.
8. Scroll in another app mid-run: no pause.

## 9. Risks

1. **Unverified primitives on macOS 27** (no prompt for the idle counters; Reze's AX actions not touching the counters). P0 gates everything.
2. **An AX call that's already running can't be interrupted** (2 s messaging timeout). The osascript and agent-desktop paths have no latch, so an abort there is always "uncertain". That is safe, but it means more "did it happen?" questions.
3. **False pauses** when the user scrolls the target to check something during a confirmation. The confirmation is simply asked again on Continue.
4. **The 1 s own-change window could hide a dialog that appeared by itself.** The next resolve or verify catches it.
5. **Stage Manager and Spaces change window frames.** If the frame is unknown, any click counts (fail safe).
6. **This only becomes live when automation is wired into `main.ts`** (R4/R5). Until then it is tested with fakes and the fixture.

## 10. Decisions for the user

- **D1. Scope.** Target-scoped (recommended: you can keep working in other apps while Reze works in the background) or strict (any input anywhere pauses).
- **D2. Resume permission.** The panel's Continue only (recommended), or also the spoken "continue".
- **D3. Paused-plan expiry.** 10 minutes (recommended), then it's discarded with a note; or never.
- **D4. Uncertain step.** Ask "did it happen?" (recommended), or always re-plan from a fresh look.

## P1 status (2026-12-06): host monitor built (hybrid design from P0/P0b). Not wired into the app.

**Code:**
- `native/reze-host/Monitor.swift`, plus changes in `main.swift` and `Protocol.swift`.
- `monitor.watch {app, clear}` and `monitor.stop`.
- Mutating methods carry an "own" grace window: AX actions 50 ms, AppleScript 200 ms, launch/activate/quit 500 ms.
- The latch makes mutating jobs fail with `INTERRUPTED` (retry safe).
- `debug.activity` exists in the test build only.
- Target exit, screen lock and session switch are polled, because NSWorkspace notifications are not delivered to the plain host process.

**Tests:** 13. `monitor-privacy.test.ts` runs on every OS; `host-monitor.test.ts` needs a Mac with Accessibility. They show:
- Reze's own press, set value and raise are not reported.
- A change Reze did not make is reported once, within 150 ms. It is edge-triggered.
- While latched, a refused press does not happen (the fixture's press count stays 0). Reads still work. Clearing resumes.
- Nothing is reported while not armed.
- A target quitting reports `gone`.
- Events have exactly `{event, kind, at}` and are under 120 bytes.
- The shipped binary has no `debug.activity`.
- Without Accessibility the monitor refuses to arm (fail closed).
- Source scans forbid event taps, input monitors, key codes, characters and pointer positions. The monitor reads only the target's frontmost flag. uiohook stays frozen to push-to-talk.

**Not verified:**
- Sleep, screen-lock and session-switch detection: they were not exercised, because that would lock the user's screen.
- The counter backstop's live behaviour inside the host: shown in P0, not re-run here.
- p90 latency: P5's benchmark.

**Fixture:** prints `bump N` and accepts `window`/`focus` on stdin.

**Known bug, outside P1 scope:** `Apps.focusedPid()` uses the system-wide focused-app query, which returns nil on macOS 27.

## P2 status (2026-12-06): agent-core pause/resume built. Not wired: no IPC, UI or app wiring.

**Code (agent-core, provider-neutral, additive):**
- `step.ts`:
  - a `pause` signal kept separate from `signal` (Escape wins);
  - executors, resolution and confirmation receive both;
  - the host's `INTERRUPTED` counts as a pause;
  - each pause records `none`/`done`/`uncertain`, plus a new `"uncertain"` outcome and a `settled` marker;
  - optional `Executor.checkEffect`.
- `plan.ts`:
  - `runPlan` now runs on an internal `drive` loop; with no pause its behaviour is unchanged (all R3 tests pass);
  - `PausedPlan` checkpoint: in memory, single use, `crypto.randomUUID()` id, expires after `PAUSE_EXPIRY_MS` = 10 min;
  - `resumePlan(checkpoint, permit)`;
  - the repeat guard covers uncertain or settled steps and compares steps in canonical form (fixed: it used to compare raw against parsed arguments).
- `loop.ts`: exploration ends as `"interrupted"` when a person takes over.

**Tests:** `cooperative.test.ts`, 22 tests.
- **Interruption:**
  - before a step, during resolve, or during confirmation: a pause, never a "no";
  - during an action: a safe stop is `none`, an unknown outcome is `uncertain`;
  - after an action, or caught by the host latch.
- **Precedence:** Escape beats pause; exploration stops instead of pausing.
- **Resume:**
  - never resumes by itself;
  - a wrong id, a second resume, two concurrent resumes, and expiry are refused;
  - controls are resolved again and confirmation asked again;
  - Never-read is re-checked;
  - a renamed control is not acted on (the re-plan gets the failure);
  - the app no longer being in front stops the plan;
  - a pause during the resumed run gives a new checkpoint.
- **Uncertain steps:** effect present → settled; effect absent → asks, and only "redo" runs it again, with confirmation; cannot check → asks, "happened" skips it; a re-plan cannot slip it back in.
- **Randomized:** 500 runs per test run (3 runs: 1,500): no step after a pause, at most once per step except an explicit redo, and done + remaining equals the plan.

Totals: agent-core 77; repo 644, plus typecheck, lint and smoke.

**Integration still needed (P3):**
- host-client `onEvent` turns host activity into the `pause` AbortController;
- `CooperativeControl` in main: state, checkpoint storage, expiry timer;
- `monitor.watch` per step's target app, and `clear: true` only on the user's Continue;
- the `automation:*` IPC channels carrying the permit and the uncertain decision;
- `Executor.checkEffect` for reze-host (`type_text` reads back; `click` is unknown);
- Escape and voice integration.

## P3 status (2026-12-06, accepted): wired in main on macOS. No UI (P4), no R4/R5 wiring.

**Code:**
- `electron/automation/cooperative.ts`, `CooperativeControl` (no Electron import):
  - host activity aborts the run's `pause` signal;
  - holds one checkpoint, with a 10-minute expiry timer;
  - Continue and Stop come in by id; a new task drops the paused one;
  - `reserve()` runs synchronously, so two Continues cannot both start;
  - each run and each accepted Continue begins with `monitor.stop`, which resets the host latch (main only);
  - the monitor is armed on each step's target app, and again after `open_app`.
- **Escape on resumed runs (closure fix):**
  - a resumed run claims main's Escape key for its whole life through `escapeKey.claim("automation", …)`, even when voice is idle, and releases it in a `finally`;
  - `createEscapeKey` (`electron/voice/escape.ts`) now has owners (voice, automation), registers Escape once, and a stale release cannot drop a newer claim;
  - Escape keeps its own signal, so it still beats a pause.
- `electron/automation/automation-ipc.ts`: sender check, then strict schema, then `CooperativeControl`; it returns only `{ accepted }`.
- `packages/shared/src/automation.ts`:
  - the `automation:event`, `automation:resume` and `automation:stop` channels;
  - events are validated in main before they are sent;
  - the bridge now has 16 methods.
- `host-client.ts`: `onEvent` parses activity lines strictly; a malformed line or an unexpected host exit gives `monitor-lost`.
- `host-ui.ts`: `checkEffect` reads back `type_text` by exact name (200 characters at most); everything else is `unknown`.

**Tests:**
- `cooperative.test.ts`: 18 (Escape in a resumed run cancels and releases; Escape plus activity in the same moment gives `cancelled` with no new checkpoint; Escape is released after a normal finish or a second pause).
- `automation-ipc.test.ts`: 3.
- `escape.test.ts`: 5.
- `host-cooperative.test.ts`: 3, end to end on the real host and fixture.
- agent-core `cooperative.test.ts`: 22.
- Repo: 670 pass, 0 fail; typecheck, lint and smoke (33 checks) pass.

**Own-action window investigation (closure item 1; scratch probe, not in the repo):**

Method:
- real reze-host and a regular fixture app in front;
- "Reze" sends `ax.press` or `apps.activate`;
- the "person" is synthetic HID clicks at the HID tap (the same path as a real mouse: they update the HID counters and fire the same AX notifications), aimed only at the fixture;
- after each action Reze keeps pressing every 25 ms, like a fast plan.

| Case (n = 8 each) | Detected | Path | Latency from mouse-down | Reze actions after the person acted |
| --- | --- | --- | --- | --- |
| person 5 ms after `ax.press` returns | 8/8 | counter | p50 148, max 246 ms | 1–2 |
| person 20 ms after | 8/8 | counter | p50 130, max 534 ms | 1–4 |
| person 40 ms after (window just over) | 8/8 | AX | p50 17, max 22 ms | 0 |
| person 150 ms after (control) | 8/8 | AX | p50 17, max 20 ms | 0 |
| person 200 ms after `apps.activate` (500 ms grace) | 8/8 | counter | p50 446, max 498 ms | 1–4 |
| Reze only, 36 presses | 0 false pauses | – | – | – |

Findings:
- **Not harmless.** Inside an own window the person's AX notifications are dropped, and only the "seconds since last input" counter catches them. Those counters tick on a ~500 ms system timer: the measured lag was 12–482 ms, the same for `hidSystemState` and `combinedSessionState`, so there is no faster no-permission source. Until the counter ticks, Reze keeps acting: up to 4 actions here, and as many as fit in ~0.5 s in a real plan.
- **The window is longer than 50 ms.** It spans the whole mutating call plus the grace:
  - `ax.press` on an `NSButton` takes ~100 ms;
  - `apps.launch`, `apps.activate` and `apps.quit` take seconds, plus 500 ms;
  - `script.run` takes up to 10 s, plus 200 ms.
  A fast plan's back-to-back steps keep the window open almost continuously, so during such a plan AX detection is effectively off and the counter is the only detector.
- **Missed outright:**
  - when the target is not in front at the counter's tick. Example: during a long `script.run` the person clicks into the target and switches away within ~0.5 s; the switch-away notification falls inside the window too;
  - activity that changes nothing in a background target, such as scrolling (known since P0b).
- **Second issue found: pre-arm false pause.** A person's click just *before* the monitor is armed is reported by the counter after arming, so the run pauses at once:
  - 6/6 at 50 ms before arming;
  - 2/6 at 250 ms before arming.
  In the app this can happen when a task starts within ~0.5 s of the person's last click or key (a typed task's Return, a skillbook task) while the target app is in front.

**Counter timing, corrected:** the counters date an input to the START of the ~500 ms system tick it fell in. The age read when the counter updates is always ~0.5 s, whatever the true time; this was measured on synthetic clicks, and P0's real-click "latency ~506 ms" was this same reported age. So an input just before arming and one just after it cannot be told apart when both fall in the same tick. The age-based fix first proposed cannot work.

**Fix applied (option C, approved):**
- `Monitor.beforeArming`: a counter tick that began before arming is ignored ONLY when the target app was not in front at arming. That is the typed-task case: the person was in the notch or another app.
- When the target WAS in front at arming, the input still pauses the run, on purpose: a false pause is safe, a missed person is not.
- Tested through the test build's `debug.beforeArming` in `host-monitor.test.ts`: 2 new tests, 11 in that file.
- **Residual gap:** the target was behind at arming, and the person clicks it within the first ≤ 0.5 s, while Reze's own action hides the accessibility signal. That click is missed.
- **Not verified end to end:** the scratch driver could not reliably switch the front app on macOS 27 (its safety guard aborted the clicks), so this rule has unit coverage only.

**Still open (not implemented):**
- shrink the accessibility grace from 50 ms to ~10 ms;
- P4: show the steps done in the last ~0.6 s before a counter-path pause.
