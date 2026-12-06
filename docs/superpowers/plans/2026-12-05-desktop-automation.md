# Task 10 plan: Native desktop automation (macOS first, Windows-ready)

Approved by the user on 2026-12-05. Their decisions (they override anything below):

1. **Screen text:** accessibility snapshots of the **target app only** go to Groq, with an editable "Never read" list (for example 1Password, Messages).
2. **Confirmation:** every sensitive action (send, delete, move, settings) needs **Return in the open panel**. A spoken "yes" is not enough; voice can only cancel.
3. **agent-desktop:** a pinned exact-version npm dependency, after T1 vets its install script and binary.
4. **Action log:** JSON Lines in userData, entries older than 30 days deleted automatically.
5. **First catalog:** the 12 actions in T3.

## Two tools, two jobs
| Tool | Good at | How we call it |
|---|---|---|
| **AppleScript** (`osascript`) | app-level commands through each app's scripting dictionary: open or quit apps, Music/Spotify play and pause, volume, open a URL, Finder, Reminders, Notes, Calendar | fixed templates; the model's words are passed as `argv` to an `on run argv` handler and are **never** pasted into script text, so they can't inject code |
| **agent-desktop** (vercel-labs, Apache-2.0, Rust, macOS / Windows / Linux) | seeing and using any app's UI through the **accessibility tree**: `snapshot`, `find`, `click`, `type`, `set-value`, `wait --predicate`; headless by default (doesn't move your pointer) | its CLI with JSON output, run as a subprocess (or its `mcp` server) |

agent-desktop has **no safety checks of its own** ("no interactive prompt"), so all guardrails live in our code.

## Architecture
```
Groq (Brain, unchanged interface) ── tool calls ──▶ packages/agent-core (new, pure TS, no Electron)
                                                     ├─ action catalog: each action = zod schema + risk level + verifier
                                                     ├─ policy: risk → auto-run / confirm / never allowed
                                                     └─ agent loop: observe → choose → confirm → execute → verify → repeat (≤ 8 steps)
                                                                   │
                         electron/automation/ (platform adapters behind one Executor interface)
                         ├─ macos/applescript.ts     osascript templates, 10 s timeout, killed on Escape
                         ├─ macos/agent-desktop.ts   snapshot/find/click/type/wait via the CLI's JSON
                         └─ windows/ (stubs only: agent-desktop's UI Automation + PowerShell later; nothing claimed)
```
- **Groq stays replaceable.** The catalog generates the tool list; `groq.ts` only translates it into Groq's format.
- **Windows** reuses the same catalog, policy and loop; only the adapters change.

## The loop
1. **Observe:**
   - cheap facts first (running and frontmost apps, via System Events);
   - an accessibility snapshot of the **target app only** (`--compact` / `--skeleton`), when the task needs its UI;
   - no screenshots at first (they need the Screen Recording permission, and they're a privacy cost).
2. **Choose:** the brain picks typed actions from the catalog, not free text.
3. **Confirm** (by risk level):
   - **Read and reversible** (open app, play/pause, volume, open URL, a new Note or Reminder): run at once ("autonomy first").
   - **Sensitive** (send a message or email, delete or move to Trash, overwrite or move files, change settings, buy anything, type into another app's text field): the caption shows exactly what will happen, it's spoken, the panel opens and it waits for **Return** (a spoken "yes" does not count). Escape, a spoken "no" or 15 s without Return means no.
   - **Never allowed:** shell commands, free-form AppleScript or `do shell script`, password and secure fields (the accessibility tree hides them anyway), Keychain, payments, security settings.
4. **Execute:**
   - subprocesses with timeouts;
   - Escape kills the running step and stops the loop;
   - one action at a time.
5. **Verify:** each action has a check, for example:
   - "open app" → it's running and in front;
   - "set volume" → the volume reads back;
   - "type" → the field's value matches (`wait --predicate value`).

   If no exact check exists, a new snapshot goes back to the brain to judge.
6. **Failures:**
   - typed errors (Automation permission denied, app not found, timeout, outdated UI reference, unexpected UI) go back to the brain to re-plan;
   - only safe reads are retried;
   - 2 failures in a row stop the loop, and it **always says what happened**.
7. **Log:** every executed action (what, when, result, whether you confirmed it) goes into a local JSON Lines file in userData. No database.

## Subtasks
| # | What | Done when |
|---|---|---|
| T1 | **Spike:** install agent-desktop (exact version; check its install scripts and binary), run `snapshot`, `click` and `type` on **TextEdit**, and measure them; one AppleScript template with an `argv` injection test | real numbers, and macOS permission prompts seen and documented |
| T2 | `packages/agent-core`: catalog types, policy, loop with fake brain and fake executor | unit tests for every risk path, step limit, retry rule and Escape |
| T3 | The first catalog, about 12 actions: open/quit/focus app, play/pause/next, volume, open URL, new Note, new Reminder, find in Finder, plus the generic UI actions (snapshot, click, type, wait) | each action has a schema, a risk level and a verifier, with tests |
| T4 | AppleScript adapter | template tests that try to inject quotes, backslashes and `do shell script`; a timeout test |
| T5 | agent-desktop adapter | parses its JSON, maps its error and "safe to retry" info, kills it on Escape |
| T6 | Brain: catalog → tools; tool results go back to the brain for the next step | fake-Groq tests for several steps and for re-planning after a failure |
| T7 | Confirmation UX: "Do it?" caption plus speech; the panel opens; Return confirms, Escape or "no" cancels | renderer and session tests; DESIGN.md through Impeccable |
| T8 | Permissions: the Automation prompt per app; Accessibility (already used for hold-to-talk); `NSAppleEventsUsageDescription` noted for packaging | permission-denied errors become plain-English messages |
| T9 | End-to-end tests on **harmless targets only:** TextEdit (open, type, check the text, close without saving), volume (read, set, restore), Calculator; plus `smoke:automation`. Never Mail, Messages or Finder deletes in tests | 5 runs in a row |
| T10 | Docs, security notes (what can run unasked), Features ticks, Windows checklist marked "not run" | — |

## New dependency
- **agent-desktop**: pinned exact version, Apache-2.0, about 28k GitHub stars.
- **Why:** an accessibility-tree controller for 3 operating systems would take months to build ourselves.
- **What T1 checks first:** its npm package (including any install script), binary size, and whether it really needs no Screen Recording permission.

## Risks
1. **Privacy:** accessibility snapshots contain what's on screen, and they go to Groq as text. → Snapshot only the target app, and you decide below.
2. **The model may propose a harmful action.** → The policy, not the model, decides what needs confirming; the catalog has no shell.
3. **Wrong clicks** when the UI changes between snapshot and click. → agent-desktop's outdated-reference errors plus the verify step.
4. **macOS permissions are per app** (Automation) and hard to test with the dev Electron (it inherits your terminal's Accessibility). → The full check needs a packaged build.
5. **Windows:** designed for, not built or tested in Task 10.

## T1 findings (2026-12-05, agent-desktop 1.4.0 on macOS, Stage Manager on)

**Vetting**
- npm `agent-desktop@1.4.0` (published 2026-12-01): Apache-2.0, no dependencies, registry signature and provenance attestation present, tarball sha512 matches.
- `postinstall` only downloads the release from the project's own GitHub with checksum checks, and skips that when the bundled binaries match their `.sha256` files. Bun does not run it unless the package is trusted: **don't trust it**; call `bin/agent-desktop-darwin-<arch>` directly with `AGENT_DESKTOP_MACOS_HELPER_PATH` set.
- The macOS binaries are **ad-hoc signed only** (no Developer ID, not notarized). Fine for development; a packaged app must re-sign them with our identity.
- The package is 32.8 MB unpacked (binaries for all 3 OSes); macOS arm64 is 4.1 MB plus a 0.5 MB helper.
- It keeps state in `~/.agent-desktop` (check for a setting to move it under userData).

**Measured**
| Step | Time |
|---|---|
| first (cold) snapshot | about 2.4 s |
| warm snapshot of TextEdit (`-i --compact`, 8 refs, 1.5 KB JSON) | about 0.29 s |
| a failed or refused call | about 0.13 s |
| `close-app` (graceful) | about 0.9 s |

**Constraints found**
1. **Headless cannot bring a window forward:** `launch --activate` returns `POLICY_DENIED` (focus steal) unless `--headed`. Opening or focusing an app should be the AppleScript adapter's job; agent-desktop stays headless.
2. **Windows that are not on stage are invisible:** with Stage Manager, a window in the side strip reports `accessible: false` or `WINDOW_NOT_FOUND`. The target app must be in front before a snapshot.
3. **macOS refuses to bring an app forward from the background** (cooperative activation, macOS 14+). With Brave in front, both `open -a TextEdit` and AppleScript `tell application "TextEdit" to activate` left Brave in front, and the window stayed invisible for over 14 s. **What works:** `tell application "System Events" to set frontmost of process "TextEdit" to true`, which uses the Accessibility permission we already need. TextEdit came forward, and the snapshot succeeded on the first try.
   - After `close-app`, macOS gave focus to another app (WhatsApp), not back to the one the user was in. The executor should remember the frontmost app and bring it back when a task ends.
4. **Refs go stale:** one `type` returned `STALE_REF` about 2 s after the first (cold) snapshot, with no visible UI change (cause unconfirmed). Snapshot right before acting, and treat `STALE_REF` as "observe again".
5. `type` and `get` worked as documented when they had a fresh ref (`get <ref> --property value`).
6. **Full loop verified** (System Events front, snapshot, `type`, `get`, close): typing `hello "q" & $HOME; do shell script` took 0.27 s and came back `delivered_verified`; reading it back returned exactly that text.
   - A graceful close **autosaved** the change into the file, because TextEdit autosaves file-backed documents. Tests that must not save should use an untitled document.
7. **AppleScript `argv` needs `--`:** an `on run argv` template returned hostile strings unchanged (an escaped `do shell script`, a quote-and-comment break, a newline). But T4's real-process test found that `osascript -e <script> <arg>` still parses options, so an argument starting with `-e` became another line of script code. It only caused a syntax error, and nothing ran. **Always call `osascript -e <script> -- <argv…>`**: after `--`, every argument is data (tested).
