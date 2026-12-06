# Cooperative Control P4: pause / continue UI (plan only)

**Goal:** when Reze pauses because the person took over, the notch shows the following, and nothing else:
- that it paused, and why;
- what it already did and what is left;
- any uncertain step, as a question;
- Continue and Stop.

**Spec:**
- `2026-12-06-cooperative-control.md`: the P3 status section, accepted; the IPC is already built.
- `apps/desktop/DESIGN.md`: "The notch, alive".
- `apps/desktop/PRODUCT.md`.

**Mode:** Operate. Precision and restraint: the person is mid-task in another app.

**Status:** not implemented. Waiting for approval.

## 0. What P4 is not

- **No R4/R5 wiring.** Nothing in the app calls `CooperativeControl.run()` yet. A real pause can therefore only happen once R4/R5 wire typed and spoken tasks to runs. Until then the card is reached only through:
  - the dev page's fake API;
  - a smoke-only main hook (`PLAYFUL_E2E`), which runs a fake two-step task.
  
  This keeps the rule "don't present planned agent features as working".
- **No confirmation UI.** The "press Return to confirm" step for sensitive actions is R4/R5. Until it exists, the run's `confirm` fails closed. So "do it again" on a sensitive step is refused, never run.
- **No IPC changes** beyond one new window mode (§4). The renderer still sends only `{ id, uncertain? }`.

## 1. Safety rules this UI must keep (each one is a test or a review check)

| Rule | How P4 keeps it |
| --- | --- |
| Only main authorizes a resume; the renderer never clears the latch | The card sends `resumeAutomation({ id, uncertain? })` and nothing else, and changes only on main's word: the `resumed` or `ended` event, or an `accepted: false` refusal. (`accepted: true` comes back only when the resumed run ends, because main awaits the whole run.) No latch, permit or checkpoint data lives in the page. |
| One active checkpoint; a stale id is refused | The card shows only the latest `paused` id. Any other event clears it. An `accepted: false` answer drops the card and says "That task can't continue anymore." |
| Stop is terminal | Stop is its own button and the only way to end a paused task. There is no undo after Stop. |
| Escape rules from P2/P3 are unchanged | **Running** (the first run or a resumed one): Escape cancels the run, through main's global Escape claim. **Paused**: Escape does nothing. Main holds no Escape claim while paused, and the page ignores Escape while the card shows: it neither stops the task nor closes the panel. The panel closes with its own close control (§3) or when the pointer leaves. |
| No automatic resume after expiry, restart or monitor recovery | The card never sends anything by itself: no timer, focus or hover sends Continue. Expiry arrives as `ended` from main. A restart starts with no card. |
| Uncertain actions never replay automatically | While a question is shown, Continue is replaced by two explicit answers. Neither answer is the default button or has initial focus. Return does not answer (§6). A redo of a sensitive step still goes through agent-core's confirmation, which fails closed until R4/R5. |
| Sensitive actions always need confirmation | Unchanged; P4 adds no way around `confirm`. |
| The model never overrides policy | The card shows only text from main, built from the catalog's own `describe()`. There is no model text except an `ended` reply, which is already length-capped (500 characters, one line). |
| Escape beats a pause | Unchanged in main (P3). While a resumed run is going, the line says "Esc stops". |
| Never take focus from the person's app; the panel opens only on hover or from the Dock | A pause never opens the panel or takes focus (§3). |
| Strict CSP, no eval | Plain React. Events are checked again with the shared Zod schemas (already `jitless`). |
| Page cannot request arbitrary window sizes | The new size is a fixed enum value. Main grants it only while a checkpoint is held (§4). |
| No pointer, key or screen content in the UI | The card shows the activity *kind* only ("You clicked"), never where or what. |

## 2. States the person sees

| State | Pill (closed) | Panel (hover or Dock) |
| --- | --- | --- |
| Idle | eyes only (unchanged) | task box (unchanged) |
| Just paused | caption for 4 s: "Paused. You clicked." | the paused card |
| Paused | **pause mark** in the right ear | the paused card |
| Paused with an uncertain step | pause mark | the paused card with its question and two answers instead of Continue |
| Continue sent | pause mark until main's `resumed` event | the card's controls are disabled; the line reads "Carrying on…" |
| Resumed (running) | pause mark gone; eyes glance to the right ear once | the task box comes back; the line reads "Carrying on. Esc stops." |
| Ended (finished, stopped, expired, dropped) | pause mark gone | the line shows main's `say` once ("Okay, I stopped that task.", "That paused task expired, so I dropped it.", the final answer) |
| Refused (stale id, expired between clicks) | pause mark gone | "That task can't continue anymore." |

**Right-ear priority:** voice waveform, then pause mark, then fault ring. Only one ever shows.

**Reason copy** (`lib/automation-copy.ts`):
- The copy is exhaustive over `ACTIVITY_KINDS`; a test fails if a kind has no sentence.
- It names the kind only, never the app's contents:

| Kinds | Sentence |
| --- | --- |
| click | "You clicked, so I paused." |
| key | "You typed, so I paused." |
| scroll | "You scrolled, so I paused." |
| focus, window, value | "You took over, so I paused." |
| app | "You switched apps, so I paused." |
| gone | "The app closed, so I paused." |
| screenLocked, sleep | "Your Mac locked, so I paused." |
| session | "You switched users, so I paused." |
| secureInput | "A password field is active, so I paused." |
| monitor-lost | "I lost track of the screen, so I paused." |

## 3. Visual feedback design (inside the existing world)

There is no new hue, no shadow, no border and no looping motion. The One Hue Rule holds: lavender stays the waveform's only colour.

**The pause moment** (main sends `paused`):
1. The eyes blink once (the existing 140 ms acknowledge).
2. The pill grows into the caption shape (the existing 340 × 84 morph, which takes no clicks) with "Paused. You clicked." for 4 s.
3. It shrinks back to the pill, and the **pause mark** fades into the right ear (220 ms, ease-out).

There is no sound by default (decision 2). The panel does NOT auto-open: the person is busy, and the open window would block clicks under it.

**Pause mark:**
- Two 2 × 8 px bars, 3 px apart, Muted Ink (Eye White at 60%), centred on the right-ear centre.
- Static: no pulse, no loop.
- It reads as "paused" at a glance and sits in the fault ring's spot, with priority as in §2.
- Screen readers get it through the status region, not the mark.

**Paused card** (window 340 × 196; the outline morphs from the pill like the panel does today):

```
         ┌──────── camera band: nothing in the top 32 px ────────┐
   (• •)                                                     ❙❙
   You clicked, so I paused.                    until 14:32   ×
   ✓  Opened Mail
   ✓  Clicked “New Message”
   →  Type “Lunch at 1?” in Mail                         +2 more
   Did I click “Send” before you took over?
   ( Yes, skip it )  ( No, do it again )                   Stop
```

- **Status line** (top 40):
  - Body type in Eye White, one line, ending in an ellipsis if long.
  - At the right: "until 14:32" in Muted Ink Caption. This is the static expiry time (pause time + 10 min) with no countdown, so nothing ticks.
  - At the far right, the **close control** (×): a 20 px icon button with a stroked × in Dim Ink (Eye White on hover), accessible name "Close panel".
    - It only hides the panel; the task stays paused, and the pause mark stays in the ear.
    - This is how a Dock-opened card is put away, because Escape does nothing while paused. A hover-opened card also closes when the pointer leaves, as today.
- **Steps:**
  - Caption type, 18 px rows on the 26 px text inset, each row one line with an ellipsis. The full text is in the row's tooltip and in a screen-reader list.
  - Done rows: a stroked check, text in Muted Ink, at most the 2 most recent.
  - Next rows: an arrow, text in Eye White, at most 2 (1 while a question shows).
  - "+N more" in Dim Ink at the end of the last row counts the hidden left steps, and "N done" the hidden done ones. The screen-reader list has all of them (up to 20 + 20).
- **Question** (only when the event has `question`): Body type in Eye White, one line plus a tooltip.
- **Controls** (bottom row, 30 px tall, 14 px from the outline's bottom):
  - **Continue**, the primary: a Raised Black pill button with no border and an Eye White label. It uses the task box's material, the panel's only "solid" thing, so the eye lands there.
  - **Answers**, when a question shows: two Raised Black buttons in Continue's place, "Yes, skip it" (`uncertain: "happened"`) and "No, do it again" (`uncertain: "redo"`). Equal weight, so neither looks like the default.
  - **Stop**: the existing Text Button style (underlined, Eye White), right-aligned. It is secondary but always visible.
  - **In flight:** after a click, every control is disabled until main's `resumed` or `ended` event, or a refusal, arrives. Main also refuses a second Continue.
- **Layout:**
  - 14 px side insets and the 26 px text inset, as today.
  - Nothing in the top 32 px of the camera band; the eyes and the pause mark stay in their ears (the panel never moves them).
- **Reduced motion:** no morph and no mark fade; the card and the caption only fade.
- **Accessibility:**
  - The card is a labelled region ("Paused task"). The status region announces "Paused: you clicked. 2 done, 3 left. Continue or Stop are in the panel."
  - Every button is a real `<button>` with the global focus outline.
  - Tab order: answers or Continue, then Stop, then Close. No initial focus on any of them (§6).

## 4. Window size and main's guard

- `NotchModeSchema` gains `"paused"`, and `electron/notch-layout.ts` gains `PAUSED_SIZE = { width: 340, height: 196 }`. The width is unchanged (the eye-jump lesson).
- Main grants `"paused"` only while `CooperativeControl.pausedId !== null`; otherwise it falls back to `"open"`. A page can never get the tall window without a held checkpoint.
- The open window takes clicks in its rectangle (as today). The card is only open while the person is hovering it or after they opened it from the Dock.

## 5. Implementation tasks (after approval; each ends with the four project checks)

1. **Pure state and copy** (TDD):
   - `lib/automation-state.ts`: a reducer over `AutomationEvent` plus local "sending" and "refused" states;
   - `lib/automation-copy.ts`: reason sentences, the step-row trimming (2 done, 2 or 1 next, +N), the expiry time;
   - tests for every state in §2, a stale id, an event for another id, a question present or absent, a duplicate click, and exhaustive reason copy.
2. **Main guard and size:** the `"paused"` mode, `PAUSED_SIZE`, and the `pausedId` guard in the `setNotchMode` handler. Tests: layout maths, and the guard refusing `"paused"` with no checkpoint.
3. **Hook and card:**
   - `hooks/use-automation.ts`: subscribes to `onAutomationEvent`, re-parses each event with `AutomationEventSchema`, and drops anything bad;
   - `components/notch/paused-card.tsx`;
   - the pause mark and caption hand-off in `notch.tsx` and `notch.module.css`;
   - `use-notch.ts` picks `"paused"` when open while paused;
   - Escape (P2/P3 rules kept):
     - `lib/notch-state.ts` gains a `closeRequested` event, used by the card's close control;
     - its `escape` event is ignored while a task is paused, so the panel stays and the task stays paused;
     - tests in `notch-state.test.ts`: Escape while paused changes nothing; `closeRequested` closes the panel and blocks hover until the pointer leaves, like Escape does when idle; Escape when idle still closes the panel, as today;
   - `TaskPanel` itself is unchanged, and the card takes its place while paused.
4. **Fake and smoke:**
   - `lib/fake-desktop-api.ts` can play a paused event, with and without a question, for the dev page.
   - The smoke run also checks that Escape while paused changes nothing: the card stays and the task stays paused.
   - Under `PLAYFUL_E2E` only, a main hook runs a fake two-step task (fake executor, no host) that pauses after step 1. Smoke checks:
     - the card shows;
     - Continue gives resumed then ended;
     - Stop gives ended and cannot resume;
     - a bad id is refused;
     - `"paused"` mode is refused when nothing is paused;
     - the hook is absent without `PLAYFUL_E2E`;
     - no console or CSP errors.
5. **Look and document:**
   - Impeccable `shot` of the card at 340 × 196: no question, with a question, long step text, 20 + 20 steps, reduced motion;
   - an Impeccable finish review against DESIGN.md;
   - add Paused Card, Pause Mark and Control Button to DESIGN.md, update the notch surface brief, add architecture.md IPC notes and a P4 status section.

**Estimate:** about a day of work across the five tasks.

## 6. Keyboard (why Return does nothing here)

- Return in the open panel is reserved for confirming sensitive actions (the user's Task 10 decision). So on the card Return never presses Continue or an answer.
- A deliberate click, or Tab to a button and then Space, is required.
- Escape keeps the P2/P3 rules:
  - **while running**, it cancels the run (main's global claim);
  - **while paused**, it does nothing: no stop, no resume, and the panel stays as it is.
- The panel's close control (×) hides the card; Stop ends the task.

## 7. Decisions (made by the user, 2026-12-06)

1. On pause: a 4 s caption, then the pause mark. **No automatic panel opening.**
2. **No sound on pause.**
3. Uncertain-step answers: **"Yes, skip it" / "No, do it again".**
4. **Voice resume deferred to R4/R5.** P4 is button only.
5. **Escape keeps the P2/P3 rules** (running: cancels; paused: nothing). The panel closes with its close control.

## P4 status (2026-12-06, accepted): built. Reached only by the test-only fake task until R4/R5.

**What the person gets:**
- On a pause:
  - the eyes blink;
  - a 4 s caption: "Paused. You clicked.";
  - then a still pause mark in the right ear.
- On hover or from the Dock: the 340 × 196 card with:
  - the reason and "until 14:32";
  - a close control;
  - the 2 last done steps and the next 2;
  - Continue, or for an uncertain step a two-line question with "Yes, skip it" / "No, do it again";
  - Stop.
- After Continue: "Carrying on. Esc stops."
- After Stop, expiry or finish: main's last words, once.

**Safety rules, as built and tested:**
- Escape cancels a running task (main's claim, P3, unchanged) and does nothing while paused (`notch-state.ts`; unit tests plus a smoke check).
- Close only hides the panel.
- Stop is final.
- The page sends only `{ id, uncertain? }`, only on a click. There is no autofocus, and Return presses nothing on the card.
- Main grants the tall window only while a task is paused (`grantedMode`).

**Tests:**
- Unit tests:
  - `automation-state.test.ts` (10);
  - `automation-copy.test.ts` (8);
  - `notch-state.test.ts` (+2);
  - `notch-layout.test.ts` (+2);
  - `voice-copy.test.ts` (+1);
  - `desktop-api.test.ts` (+2, the fake bridge);
  - `pause-e2e.test.ts` (2).
- `bun run smoke`: 35 checks (+2: the paused size refused with no task paused, and Continue with no task refused), and the pause hook absent.
- `bun run smoke:pause` (new): 15 checks on the production build with the test-only hook.

**Finish review (Impeccable, subagent):** it found 3 fixes, all applied:
- the pause mark now waits for the caption;
- DESIGN.md's Raised Black rule now covers the card's controls;
- the close × now lines up with Stop.

**Rulings:**
- The fake task uses `set_volume`. `click` and `type_text` always need confirmation, which fails closed here; the executor is fake, so nothing changes.
- The "sleep" reason reads "Your Mac went to sleep", not "locked".
- `fakeAutomation()` serves the unit tests. There is no separate dev page: the real-app smoke with screenshots is the preview.
