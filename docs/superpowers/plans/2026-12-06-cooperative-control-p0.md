# Cooperative Control: P0 spike results (2026-12-06, macOS 27.3, Apple M2)

Scratch experiments only, in the session scratchpad. No product code, no event tap, no new permissions. Never captured: key codes, typed text, pointer coordinates.

| # | Question | Result |
|---|---|---|
| 1 | Do the input counters work without extra permissions? | **They work** for every kind (click, scroll, key, modifiers, move) and update every ~2.5 ms. **Permission isolation is not proven:** the test processes inherit Claude's permissions, which include Input Monitoring (`CGPreflightListenEventAccess = true`). |
| 2 | Do Reze's own actions move the counters? | **No: 0 of 240 trials.** 40 each of AXPress, AXSetValue, AXRaise, compiled AppleScript and the NSWorkspace front-app query. Delivery was confirmed ("count 3"). |
| 3 | Can Reze's input be told from the user's? | **Yes, for everything Reze generates today.** CGEvents posted to one pid did not move the counters either (0 of 80), and they were really delivered ("aaa"). Global HID-level posting was not tested on purpose. |
| 4 | Is front-app information enough to tell where the user acted? | **Not measured validly.** The probe used `kAXFocusedApplicationAttribute` on the system-wide element, which **returns nil on macOS 27** even with Accessibility; `NSWorkspace.frontmostApplication` works. By design, apps that never come to the front (accessory or panel apps), and scrolling over a background window without clicking, cannot be placed without pointer coordinates. |
| 5 | Mistaken and missed pause rates | **Not measurable in these runs** (the front-app check was broken, see 4). Detecting that input happened at all: click 3/3, key 2/2, scroll 2/2 in other apps, move correctly ignored, idle 0. A scroll over a background window without clicking was never seen (0/2, unexplained). |
| 6 | Detection latency (target p90 < 100 ms) | **Fails. Both counter states update on a ~500 ms tick:** p50 501–507 ms, p90 503–512 ms (n = 35 in the guided run, plus 32–33 in a passive sample). Polling cost is negligible (0.3 µs a poll, 0.24% of a core at 10 ms), but polling faster cannot beat the tick. |

**Side finding for R2 (not fixed: no code changes allowed):** `reze-host` `Apps.focusedPid()` uses the same nil-returning AX query, so `apps.launch`/`apps.activate` would always report `frontmost: false` on macOS 27. It should use NSWorkspace (or the target app's `kAXFrontmostAttribute`).

## Go/no-go for P1: **NO-GO as designed**

Counter-only detection cannot meet the ≤ 100 ms requirement, and window-level attribution is not established. Options (any new permission or data source needs approval):

- **A. Recommended next spike (P0b):** AXObserver push notifications on the target pid only: FocusedUIElementChanged, FocusedWindowChanged, WindowCreated, and ValueChanged **without ever reading the value**. Plus NSWorkspace activation notifications. This needs no new permission (Accessibility is already held), is target-scoped by construction, and is expected to take a few ms. To measure: latency, coverage (a click that changes nothing fires nothing), and Reze's own actions firing the same notifications. Counters stay as a 0.5 s backstop for "any input".
- **B. Accept ~0.6 s:** pause on counters plus front app. Simplest, no new permissions, but it misses the requirement.
- **C. A mouse-only listen-only event tap** (never keyboard): about 1 ms, but it receives pointer coordinates (would be used in-host and never stored) and may need Input Monitoring. Needs your approval and a permission test.
