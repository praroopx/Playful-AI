# Architecture

How Playful AI is put together, why, and what has been verified. For setup and commands see the [README](../README.md); for the visual design see [apps/desktop/DESIGN.md](../apps/desktop/DESIGN.md).

## Overview

```
┌──────────────────────── Electron main process (Node.js) ────────────────────────┐
│ electron/main.ts      lifecycle, single-instance lock, display changes          │
│ electron/window.ts    the notch window + per-window security                    │
│ electron/protocol.ts  serves the static export over app://desktop/ with a CSP   │
│ electron/ipc.ts       IPC handlers: sender-origin check, then Zod validation    │
│ electron/voice/       hold-to-talk, the voice session, model files              │
│ electron/brain/       the AI brain: Groq, its key, replies                      │
└──────┬───────▲────────────────────────────────────────────────────────────────────┘
       │ fork  │ ipcRenderer.invoke / send / on            (channel names: packages/shared)
       ▼       │
┌──────────────────── speech utility process (Node.js, isolated) ───────────────────┐
│ electron/voice/engine.ts   Parakeet (speech → text), Kokoro (text → speech)       │
└───────────────────────────────────────────────────────────────────────────────────┘
┌──────────────┴──────── preload (sandboxed, CommonJS, about 1 KB) ─────────────────┐
│ electron/preload.ts   contextBridge.exposeInMainWorld("api", { 17 methods })     │
└──────────────▲────────────────────────────────────────────────────────────────────┘
               │ window.api.getAppInfo()                 (type: DesktopApi)
┌──────────────┴──────── renderer (Next.js static export, no Node.js) ─────────────┐
│ app/, components/notch/, hooks/, lib/   the notch pill                           │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- **One workspace app:** `apps/desktop` holds the Electron code (`electron/`) and the Next.js renderer (`app/`, `components/`, `hooks/`, `lib/`, `types/`).
- **One shared package:** `packages/shared` holds the IPC contract: channel names, Zod schemas, the `DesktopApi` type and `parseInput()`. Main, preload and renderer all import it, so a channel name cannot drift between them.
- **Voice runs locally.** Microphone audio, speech-to-text and text-to-speech never leave the machine; see [Voice](#voice).
- **Packages are added only when they have code.** The planned `agent-core`, `computer-use`, `database`, `models` and `memory` packages do not exist yet.

## Development and production

`getStartUrl()` in `electron/security.ts` decides what the window loads:

| | Development (`bun run dev`) | Production (`bun run build && bun run start`) |
| --- | --- | --- |
| Loads | `http://localhost:3000/` (Next dev server, hot reload) | `app://desktop/` (files from `apps/desktop/out/`) |
| Chosen when | the app is **not packaged** and `ELECTRON_DEV` is exactly `"1"` | always otherwise; a packaged app can never load localhost |
| Content-Security-Policy | none (hot reload needs `eval`) | strict, on every response |
| Started by | `scripts/dev.ts`: Next on :3000, waits for it, builds `dist-electron/`, runs Electron; Ctrl+C or quitting stops both | `electron .` |

The Electron code is bundled by `bun build` into `dist-electron/main.cjs`, `preload.cjs` and `engine.cjs` as **CommonJS**, because a sandboxed preload cannot load ES modules. The native addons `sherpa-onnx-node` and `uiohook-napi` stay external and load from `node_modules` at runtime.

## The `app://` protocol

- `registerAppScheme()` (`electron/protocol.ts`) registers `app` as `standard`, `secure` and `supportFetchAPI` before the app is ready, so `app://desktop/` behaves like an `https` origin: relative URLs, `fetch` and `/_next/…` asset paths all work. `file://` would let a page read any file on disk and breaks absolute asset paths.
- `resolveAppPath(urlPathname, outDir)` (`electron/resolve-app-path.ts`) maps a URL path to a file. It is pure (no disk access) and unit-tested with both POSIX and Windows path rules:
  - decodes the path; malformed encoding or a null byte → `404.html`;
  - a path ending in `/` or with no extension → `<path>/index.html` (matches Next's `trailingSlash: true`);
  - anything that lands outside `out/` (`..`, `%2e%2e`, `..\`, a drive letter) → `404.html`.
- The handler serves the file with **status 200**, and `404.html` (or a plain-text fallback) with **status 404**. Every response carries the CSP.

## Security model

| Layer | Setting | Where |
| --- | --- | --- |
| Window | `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, plus `app.enableSandbox()` | `electron/window.ts`, `electron/main.ts` |
| Bridge | the renderer gets only the seventeen `window.api` methods, never `ipcRenderer`; the event object is never passed through | `electron/preload.ts` |
| IPC | every handler rejects a sender whose frame origin is not the app's own (`isAllowedOrigin`); inputs go through `parseInput(schema, value)` | `electron/ipc.ts`, `packages/shared/src/ipc.ts` |
| Navigation | `window.open` denied; `will-navigate` and `will-redirect` to another origin cancelled; `<webview>` blocked | `electron/window.ts` |
| Permissions | every permission request and check is denied (camera, notifications, …) except the **microphone, audio only, for the app's own origin** (hold-to-talk). On macOS, main also asks the OS once with `systemPreferences.askForMediaAccess("microphone")` | `hardenSession()` in `electron/window.ts`, `microphoneAllowed()` in `electron/main.ts` |
| Native code | speech inference runs in an Electron `utilityProcess`, so a crash in the native model code cannot take down the window | `electron/voice/engine-client.ts` |
| Network | only the main process talks to the internet, and only to `https://api.groq.com` (a constant), carrying **text**: the transcript or a typed task plus the last few messages. Audio never leaves the Mac. The renderer's CSP still allows only its own origin | `electron/brain/groq.ts` |
| Secrets | the Groq key is encrypted with the OS keychain (`safeStorage`) in `<userData>/brain-key.bin` (mode 600; the removed GLM backup's `brain-key-zhipu.bin` is deleted at start); without OS encryption a key is refused, never stored as plain text. Keys are never sent to the renderer, never logged, and the provider's error bodies are never shown. `GROQ_API_KEY` from the root `.env.local` work only in unpackaged development builds | `electron/brain/key-store.ts` |
| Activity monitor (Cooperative Control, P1–P3; wired in main on macOS, no UI yet) | while a run is armed, reze-host notices that a *person* acted on the target app: Accessibility notifications from the target pid only (the callback reads no value, title or text) plus the per-type "seconds since last input" counters, counted only while the target is in front. It reports one event `{event, kind, at}` (time rounded to 100 ms) and latches; mutating requests then fail `INTERRUPTED` until main clears the latch (only at the start of a run or an accepted Continue; the renderer cannot). **It must never read key codes, characters or pointer positions**, and it uses no event tap and no new permission. Enforced by source-scan tests | `native/reze-host/Monitor.swift`, `electron/automation/macos/monitor-privacy.test.ts` |
| Content | production CSP on every `app://` response (below) | `electron/security.ts`, `electron/protocol.ts` |

The production Content-Security-Policy:

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

- `'unsafe-inline'` in `script-src` is required: Next's static export starts the page from inline `<script>` tags, and nonces need a server. The real boundary is the sandbox plus context isolation.
- **`'unsafe-eval'` is never allowed.** The smoke test proves `eval` throws `EvalError` in the production page.
- `originOf()` is built by hand because Node's `URL.origin` returns `"null"` for custom schemes such as `app://`, which would make every `app://` page look like the same origin.

## IPC

The bridge has seventeen methods (`DesktopApi`), each with its own channel:

| Method | Channel | Direction | Validation |
| --- | --- | --- | --- |
| `getAppInfo(): Promise<AppInfo>` | `app:get-info` | renderer → main | output checked with `AppInfoSchema` (`name`, `version`, `platform` limited to `darwin \| win32 \| linux`, `electron`) |
| `getVoiceStatus(): Promise<VoiceStatus>` | `voice:get-status` | renderer → main | output checked with `VoiceStatusSchema` (`accelerator`, `registered`, `mode` hold or toggle, `models` ready or missing) |
| `setNotchMode(mode)` | `notch:set-mode` | renderer → main | input must pass `NotchModeSchema` (`closed`, `caption`, `open` or `paused`), so the page can never ask for an arbitrary window size; `paused` (the 340 × 196 paused-task card, P4) is granted only while a task is really paused (`grantedMode`), otherwise the page gets `open` |
| `onNotchOpenRequested(listener)` | `notch:open-requested` | main → renderer | the Dock asked the panel to open; no payload, and the preload never passes the event object through |
| `onVoiceEvent(listener)` | `voice:event` | main → renderer | one `VoiceEvent`: `listening` (with the new turn id), `stopped`, `cancelled`, `transcribing`, `heard`, `nothing-heard`, `speaking` (with audio), `unavailable` (with a reason) or `status-changed` (re-read `getVoiceStatus`) |
| `sendVoiceAudio(turn, chunk)` | `voice:audio` | renderer → main, fire and forget | `turn` must pass `VoiceTurnSchema` (a positive whole number) and each chunk `VoiceAudioChunkSchema`: a `Float32Array` of 1 to 8,000 samples (half a second at 16 kHz), every sample finite and within [-1, 1]. A bad chunk is dropped and logged; a chunk for any turn but the current one is ignored; one turn holds at most 30 s (480,000 samples) and main stops listening itself at that cap |
| `endVoiceAudio(turn): Promise<void>` | `voice:audio-end` | renderer → main | `turn` checked; does nothing unless that turn was just stopped |
| `cancelVoice(turn): Promise<void>` | `voice:cancel` | renderer → main | `turn` checked; the renderer lost or could not open the microphone: main ends the turn and frees the key |
| `requestVoiceAccess(request): Promise<void>` | `voice:request-access` | renderer → main | must pass `VoiceAccessRequestSchema`: `"accessibility"` (macOS prompt, then main switches to hold mode once granted) or `"microphone-settings"` (opens a URL fixed in main; the page never sends a URL) |
| `getBrainStatus(): Promise<BrainStatus>` | `brain:get-status` | renderer → main | `{ configured, source: keychain \| env \| none, model }`; never a key |
| `setBrainKey(key): Promise<BrainStatus>` | `brain:set-key` | renderer → main | must pass `BrainKeySchema`: a Groq key (`gsk_` and 40–120 letters or digits); encrypted and saved; the key is not echoed back |
| `clearBrainKey(): Promise<BrainStatus>` | `brain:clear-key` | renderer → main | deletes the saved key |
| `ask(task): Promise<AskResult>` | `brain:ask` | renderer → main | must pass `TaskTextSchema` (1–1000 characters after trimming); returns the answer text or a plain-English failure; not spoken |
| `onAutomationEvent(listener)` | `automation:event` | main → renderer | one `AutomationEvent`, checked in main with `AutomationEventSchema` before it is sent: `paused` (task `id`, the activity `reason`, `done` and `left` step descriptions, at most 20 of 200 characters each, an optional `question` about an uncertain step), `resumed` (`id`) or `ended` (`id`, `say` up to 500 characters). No screen text, key or pointer data; the preload never passes the event object through |
| `resumeAutomation(request): Promise<AutomationAnswer>` | `automation:resume` | renderer → main | must pass `AutomationResumeSchema` (strict: `id` a UUID, optional `uncertain`: `happened` or `redo`). The renderer only asks; main accepts once, for the one paused task's id, before its 10-minute expiry, then clears the host latch itself. Returns only `{ accepted }` |
| `stopAutomation(request): Promise<AutomationAnswer>` | `automation:stop` | renderer → main | must pass `AutomationStopSchema` (strict `{ id }`). Terminal: the checkpoint is dropped and can never resume. Returns only `{ accepted }` |
| `confirmAutomation(request): Promise<AutomationAnswer>` | `automation:confirm` | renderer → main | R5. Must pass `AutomationConfirmSchema` (strict `{ id, yes }`). Main's confirm gate accepts only the pending confirmation's id, once. A `yes` counts only if main itself saw a deliberate Return in the panel (`before-input-event`: a plain, non-repeating Return at least 400 ms after the card arrived, with no other key in the 800 ms before it); the page's word alone is refused. Main sends `confirm {id, text}` and `confirm-closed {id}` over `automation:event`; text longer than 200 characters or holding a secret is never shown, it is a "no". Returns only `{ accepted }` |

On the renderer side, `getDesktopApi()` (`lib/desktop-api.ts`) is the only code that touches `window.api` and returns `null` outside Electron; `loadAppInfo()` (`lib/app-info.ts`) turns the call into `loading | ready | unavailable | error` and never throws.

**Adding a channel:**

1. Add its name to `packages/shared/src/channels.ts`. This file stays free of Zod so the preload stays tiny.
2. Add its input or output schema and the method to `DesktopApi` in `packages/shared/src/ipc.ts`.
3. Add an `ipcMain.handle` in `apps/desktop/electron/ipc.ts`: check the sender's origin first, then `parseInput(schema, value)`.
4. Add the method to the preload's `api` object in `apps/desktop/electron/preload.ts`.
5. Add it to `fakeDesktopApi()` in `apps/desktop/lib/fake-desktop-api.ts`.
6. Write tests for the schema and any renderer logic.
7. Update the smoke test's `window.api exposes only the seventeen bridge methods` check in `apps/desktop/scripts/smoke.ts`.

## The notch window and cross-platform design

- **Placement** (`electron/notch-layout.ts`, pure and unit-tested): the window is always 340 px wide (`OPEN_SIZE.width`) at the same x, centred on the primary display's top edge; only its height changes: the menu-bar height when closed, 84 for the caption, 106 when open. The closed pill (`PILL_WIDTH = 260`) is drawn in its middle. `hasNotch()` returns true on macOS for a built-in display whose menu bar is 30 pt or taller (Electron has no notch API). With a notch the closed window is exactly the menu-bar height; otherwise it is 32 px.
- **Click-through:** while closed or captioned the window ignores the mouse (`setIgnoreMouseEvents(true, { forward: true })` in `electron/window.ts`), so its transparent sides never block the menu bar; mouse moves are still forwarded, so hovering the pill still opens the panel. Only the open panel takes clicks. This replaced resizing x and width with the mode, which made macOS show one stale frame on close: the eyes jumped 40 pt (caught frame by frame in a screen capture).
- **Shape** (`lib/notch-path.ts`): the real notch's outline, slightly wider. Details in [DESIGN.md](../apps/desktop/DESIGN.md).
- **Open panel:** hovering the pill (200 ms) or clicking the Dock icon opens a 340 × 106 panel: an "Ask Reze anything…" box with the voice shortcut as a keycap at its end, and one line under it (with at most one text button, such as **Enable hold-to-talk**) only when there is something to say. The same box becomes the key field while a key is being added. The eyes and the voice waveform stay in their ears at the same screen position, open or closed, because the window never moves sideways. The renderer asks main to grow the window first (`setNotchMode("open")`), then morphs the same notch path into the panel; closing animates first, then shrinks the window. Open/close rules live in a pure, tested state machine (`lib/notch-state.ts`): leaving closes a hover-opened panel after 450 ms, typing or the Dock pins it, Escape closes it and blocks hover until the pointer leaves.
- **Voice caption:** while voice has something to show (what was heard, "I didn’t catch that", or why voice can't run), the window grows to 340 × 84 (`setNotchMode("caption")`) and the notch grows down to hold one or two lines of text. The panel wins over the caption: if it is open, the caption waits. `useNotch(caption)` grows the window before the animation and shrinks it after, for every size change.
- **Status and voice marks:** the right ear is empty at rest. While voice is busy a lavender waveform fades in there; a hollow ring appears only when the bridge to main has failed (macOS already shows its own dot while the microphone is on). A screen-reader line carries the state as text.
- **Voice shortcut:** Option + Space (Alt + Space on Windows) is hold-to-talk only and **never opens the panel or takes focus**. See [Voice](#voice).
- **Window type:** `panel` on macOS (a non-activating window that can sit over the menu bar), `toolbar` elsewhere. Frameless, transparent, no shadow, not resizable or movable, shown with `showInactive()` so it never steals focus. `roundedCorners: false`: macOS otherwise rounds frameless window corners, which clipped the notch's concave top curves into convex ones.
- **Layering:** `setAlwaysOnTop(true, "status")`; `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false })` keeps it on every desktop Space but hides it over full-screen apps (macOS).
- **Displays:** the pill is re-placed on `display-added`, `display-removed` and `display-metrics-changed`.
- **Lifecycle:** one instance only; a second launch quits at once. macOS keeps the Dock icon and recreates the window from the Dock if it was closed; on Windows and Linux, closing the last window quits.
- **Paths:** all file paths go through `node:path`; the resolver's containment check is tested with Windows rules (`path.win32`).

## Voice

Hold Option + Space, talk, let go. The bars appear flat while the microphone opens and follow your voice once it is live; then your words appear as a caption, the AI brain thinks, and its answer is spoken sentence by sentence while the caption shows it. Escape stops any of it. The agent answers but **cannot act on the computer yet**: when asked to do something it produces a structured action request (Task 10 will execute those) and says honestly that it cannot act yet.

## AI brain

```
transcript ─▶ responder.ts ─▶ Brain (interface, brain.ts) ─▶ groq.ts ─▶ https://api.groq.com (text only)
                 │                    ◀─ text deltas, action requests (streamed)
                 ├─ sentences.ts: cut into sentences as they arrive, strip markdown
                 ├─ each sentence ─▶ "answer" (caption) ─▶ Kokoro ─▶ "speaking" {last: false}
                 └─ action requests ─▶ onActions (Task 10's execution layer; today only counted) + an honest spoken line
```

| Piece | File | Notes |
| --- | --- | --- |
| Contract | `packages/shared/src/brain.ts`, `agent.ts` | `BRAIN_MODEL`, key and task schemas, `BrainStatus`, `AskResult`; the provider-neutral `ActionRequest` (`intent`, optional `app` and `details`, `sensitive`) |
| Brain interface | `electron/brain/brain.ts` | `stream(system, history, signal)` yields `text` and `action` events; `BrainError` carries a plain-English, key-free message (`no-key`, `auth`, `rate-limit`, `offline`, `timeout`, `server`, `bad-response`). Replacing Groq means writing another `Brain`; nothing else changes |
| Groq | `electron/brain/groq.ts` | `openai/gpt-oss-120b`, streaming, `reasoning_effort: "low"`, `include_reasoning: false` (the hidden reasoning is never requested, and ignored if it arrives), one tool `request_desktop_action` whose arguments are validated with `ActionRequestSchema` (malformed calls are dropped). 15 s to the first byte; Node's own `fetch`, no SDK |
| Conversation | `electron/brain/conversation.ts` | The system prompt (one to three spoken sentences, plain text, never claim to have acted) and the last 6 messages, forgotten after 5 minutes idle; nothing is saved to disk |
| Responder | `electron/brain/responder.ts` | Speaks each sentence as soon as it ends; a sentence Kokoro cannot say keeps its caption; without a key it says "I need a Groq key to answer. Add one in the panel." (spoken once, then reused); typed tasks get the whole answer as text |
| Escape | `electron/voice/escape.ts`, `session.ts` | The session reports busy from listening until the reply should have finished playing; only then is Escape a global shortcut, and `interrupt()` aborts the recording, the brain request and the remaining speech, and the renderer drops queued audio |

Measured on this Mac (M2 MacBook Air, home network, 2026-12-05): first answer token 280–620 ms after the request; a full short answer through the app's own brain code 0.8–0.9 s (`bun run smoke:brain`); Escape cancels a streaming answer in about 3 ms and aborts the request.

### One turn

```
hold ⌥ Space ─▶ push-to-talk.ts ─▶ session.start() ─▶ engine.warm() (Parakeet loads while you talk)
                                                 └▶ "listening" {turn} ─▶ renderer opens the mic
                                                                      AudioWorklet → 16 kHz chunks
                                                    ◀─ sendVoiceAudio(turn, chunk) ─┘ (validated, ≤ 30 s)
release      ─▶ session.stop()  ─▶ "stopped"   ─▶ renderer records 250 ms more, closes the mic,
                                                    sends the last chunk, calls endVoiceAudio(turn)
                session.end()   ─▶ "transcribing" ─▶ utility process: Parakeet ─▶ "heard" (caption)
                                ─▶ Kokoro reply (made once, then reused) ─▶ "speaking" ─▶ renderer plays it
```

| Piece | File | Notes |
| --- | --- | --- |
| Shortcut | `electron/voice/push-to-talk.ts`, `hold-state.ts` | `globalShortcut` always registers Alt+Space, so the keystroke never reaches the frontmost app. Key **release** comes from the `uiohook-napi` global keyboard hook. Releasing either key stops; a hold under 250 ms is a cancelled tap; key auto-repeat is ignored. On macOS the hook needs **Accessibility** permission; without it the app falls back to **toggle** mode (press to start, press again to stop) and the panel offers "Enable hold-to-talk", which opens macOS's prompt; main then checks every 2 s for 2 minutes and switches to hold mode without a restart. When the app ends a turn itself (30 s cap, models missing, microphone lost) the key is reset, so the next press starts a turn; keys still held cannot restart it by auto-repeat. After sleep or unlock the hook is restarted and any open turn dropped. **Secure Input** (a password field has focus): the hook misses Space, so when the shortcut fires with no matching Space press within 100 ms the hold starts anyway and ends on the Option release, which still arrives; a tap released before that check starts nothing. Electron, uiohook and the permission check are injected, so all of this is unit-tested. |
| Session | `electron/voice/session.ts` | One turn at a time, no `electron` import, unit-tested. Every turn has an id; audio and ends for any other turn are dropped. Warms the speech model when a turn starts, checks models and the microphone, caps a turn at 30 s, drops results from an older turn, and turns engine errors into `unavailable: engine-error`. Under a quarter second of audio is "nothing heard" without running the model. |
| Engine | `electron/voice/engine.ts` (utility process), `engine-client.ts` (main), `speakable.ts` | Started on first use; loads each model once; `warm` loads Parakeet early. Every request has a 30 s limit; a timeout or crash rejects the pending requests and the next request starts a fresh process; **3 crashes within 60 s pause it for 60 s**. Its stdout and stderr are forwarded to main's log as `[speech]`. Before Kokoro, `toSpeech()` turns numbers, times and symbols into words and drops emoji (the caption keeps the original text); a text with no word Kokoro knows is never sent to it. |
| Models | `electron/voice/models.ts`, `scripts/voice-models.ts`, `voice-models.lock.json` | Pinned Hugging Face commits, a SHA-256 for every file, installed under `<userData>/models` (outside the app). |
| Renderer | `lib/voice-controller.ts` (capture and playback, unit-tested with fakes), `hooks/use-voice.ts`, `lib/pcm.ts`, `lib/voice-phase.ts`, `lib/voice-copy.ts`, `public/pcm-capture.worklet.js` | The microphone is open only from `listening` until 250 ms after `stopped` (or at once on `cancelled`), and closed on unmount. The bars sit flat ("starting") until the first audio frame arrives. If the microphone track ends mid-turn or cannot open, the renderer calls `cancelVoice` and shows why. A new hold stops a reply that is still playing. With the panel open, the voice result shows in its hint line. |

### Models

| | Speech to text | Text to speech |
| --- | --- | --- |
| Model | NVIDIA Parakeet TDT 0.6B v2, **int8** (sherpa-onnx export) | Kokoro v1.0 multi-lang, **full precision** (fp32), voice `af_heart` (speaker 3), US English lexicon |
| Hugging Face repo @ revision | `csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8` @ `84b478d` | `csukuangfj/kokoro-multi-lang-v1_0` @ `f7b96bb` |
| Size on disk | 661 MB | 359 MB |
| Licence | CC-BY-4.0 (credit in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)) | Apache-2.0 |
| Speed on this Mac (M2 MacBook Air) | load about 1.2 s, now done while you talk (warm-up); then about 0.1 s per utterance (110 ms round trip from main for a 1.9 s clip) | first use about 2.4 s for the 3.3 s reply; reused after that |

- Install them with `bun run voice:models` (about 1 GB, verified file by file; a second run only re-checks, in under a second). Without them the pill says "Voice models aren’t installed".
- **English only.** Parakeet v2 is an English model. Hindi, Hinglish and other languages are **not supported**.
- **No streaming transcription.** The level bars are live, but the words are transcribed after you let go.
- **Release to transcript, measured end to end** (`bun run smoke:voice`, 10 turns): **425–508 ms**, of which 250 ms is the deliberate tail. Before warm-up the first turn took 1.8 s.
- **Short commands work.** One-word commands are only 0.28–0.46 s of voice ("Stop", "Yes", "No", "Hi"), so there is no minimum length beyond a quarter second and no loudness gate: Parakeet already returns nothing for silence and for noise from −70 to −45 dBFS. Its one false word ("Yeah.") came from a word cut in half, which the live-mic cue and the 250 ms tail address. Some single words are misheard ("Open" → "Orbits", "No" → "North" from `say`); see the [voice testing checklist](voice-testing.md).
- **Kokoro is full precision on purpose.** The int8 build sounded rough to the user and was slower here (4.5 s vs 2.7 s for the same 6 s sentence); the user chose fp32 on 2026-12-05.
- sherpa-onnx 2.x ignores Kokoro's `dataDir`/`lang`, so `espeak-ng-data` is not downloaded; the lexicon decides the language.
- The two models use about 1.1 GB of memory in the utility process once both are loaded.
- **Answering a question without the key** (user decision, 2026-12-06): when a spoken reply ends in "?", `electron/voice/session.ts` opens the microphone again once the reply should have finished playing (a new turn, same "listening" event, same earcon and notch). It waits up to 6 s for the user to start talking (louder than RMS 0.02), ends the turn after 0.8 s of quiet (below 0.01) and then answers as usual; nothing said closes it quietly. Escape or a ⌥ Space hold takes over at any time. A held-key turn never ends on silence.

### Packaging requirements (no installer exists yet)

- Ship `sherpa-onnx-node` with its platform package (`sherpa-onnx-darwin-arm64`, `-darwin-x64`, `-win-x64`, …) and `uiohook-napi` **with `node-gyp-build`**, which it needs at runtime. All `*.node`, `*.dylib` and `*.dll` files must be unpacked from `app.asar`. A packaged spike on macOS loaded both addons this way; Windows packaging is untested.
- macOS: the app's `Info.plist` needs `NSMicrophoneUsageDescription`. A signed app gets its own Accessibility entry, so it will start in toggle mode until the user grants Accessibility.

## Testing

| Command | What it covers |
| --- | --- |
| `bun test` | 478 tests in 38 files: security helpers, the `app://` resolver (POSIX and Windows rules), notch placement (closed, caption, open), the notch outline, the open/close state machine, shortcut labels, the IPC and voice contracts, the hold-to-talk rules (including Secure Input and app-ended turns), push-to-talk with faked Electron and uiohook, the voice session (turn ids, warm-up, key reset), the access watcher, the engine client (fake process: warm-up, crash-loop pause, log forwarding), text-to-speech normalisation, model pins and checksums, PCM helpers, the voice controller (faked microphone, clock and audio), the pill's voice phases and wording, and **model-backed engine tests** (macOS `say` → Parakeet, Kokoro output, round trips for the reply, "3 PM" and "10:30", and 59 hostile strings that once crashed Kokoro). The model-backed tests skip when the models are not installed. |
| `bun run typecheck` | `bun check` in each workspace. |
| `bun run lint` | ESLint 9 with `eslint-config-next` (core web vitals and TypeScript). |
| `bun run smoke` | Builds, launches the production app with a throwaway `--user-data-dir` and a local debug port (9333), and checks it through the Chrome DevTools Protocol. |
| `bun run smoke:brain` | The real Groq brain through the app's own code (no Electron): a question and an action request. Needs `GROQ_API_KEY` in the root `.env.local`; skips without it. Sends neutral test prompts only. |
| `bun run eval:brain` | Reze's conversation quality against the real Groq brain through the app's own code: the user's example conversation, then prompt-injection attacks. Checks intent, memory, honesty (never "done"), no stray disclaimers and no leaks. Needs `GROQ_API_KEY`; `--runs <n>` repeats it. |
| `bun run smoke:pause` | The paused-task card (Cooperative Control, P4) end to end in the production build, before R4/R5 connect real runs. A test-only hook in main (unpackaged + `PLAYFUL_E2E=1`, reached only through main's `--inspect` port) starts a fake three-step task (`electron/automation/pause-e2e.ts`: fake host, fake executor, harmless `set_volume` steps, confirmation always no) that pauses after its first step; it touches no app, no reze-host and no screen. 14 checks: the caption and the pause mark; the panel never opening by itself; the 340 × 196 card with its reason, steps and controls; no initial focus; Escape doing nothing while paused; Return pressing nothing; Close only hiding the panel; Continue resuming and ending the task; the uncertain step's question and two answers; Stop ending the task for good; no console errors or CSP violations. `--shots <dir>` saves screenshots. |
| `bun run smoke:voice` | One real voice turn per run, with no human: the production build with Chromium's fake microphone fed a WAV that `say` makes at test time. A test-only hook in main (unpackaged + `PLAYFUL_E2E=1`, reached only through main's `--inspect` port) starts and stops the turn. Checks the transcript, the 340 × 84 caption window, the answer caption and its speech ending in a last chunk, that every microphone track is released, an action request answered honestly, and Escape: claimed only while busy, cancelling a streaming answer, aborting the brain request and given back afterwards. The brain is a local fake Groq server started by the script with a fake key, so nothing goes to the internet. Prints release-to-transcript latency. The fake microphone needs `--disable-features=AudioServiceSandbox` (test runs only: Chromium's sandboxed audio process cannot read the file). Skips when the models or `say` are missing. |

The 35 smoke checks: loads over `app://`; closed, the window is panel-wide (340) and menu-bar tall, with the pill drawn in its middle; it sits at the top centre; `getAppInfo` returns the app's identity; the status line reads Connected; `window.api` exposes only its seventeen methods; voice status has the right shape; opening grows the window to the 340 × 106 panel; the caption sizes it to 340 × 84; a window size sent from the page is rejected; the paused card's size is refused while no task is paused (the panel's size instead); Continue with no paused task is refused; closing shrinks it back to the pill's height at the same width (no sideways jump); ending audio with no turn open is a no-op; a bad turn id is rejected; voice access requests only accept the two fixed actions; brain status says no key and never carries one; only a Groq-shaped key can be saved; an empty typed task is rejected; sending bad audio does not throw in the page; no Node.js in the renderer; responses carry the CSP; the CSP never allows eval; `eval` is blocked; path traversal gets 404 and leaks nothing; an unknown route gets Next's 404 page with status 404; bundled scripts load (200); the microphone worklet is served as JavaScript; it loads into a 16 kHz AudioContext under the CSP; `window.open` is blocked; navigation to other sites is blocked; the camera permission is denied; the microphone permission is allowed; no console errors or CSP violations while loading; the voice and pause test hooks are absent without `PLAYFUL_E2E`.

The smoke test evaluates with DevTools' `allowUnsafeEvalBlockedByCSP` turned **off**. The protocol's default lifts the CSP's eval block for code DevTools injects, which once made `eval` look allowed when it was not. Every DevTools call has a 10-second limit, and the connection retries, so a stuck step fails with its name instead of hanging.

## Verification

### macOS, performed on 2026-12-05 (notched MacBook, one display)

Sizes and the status dot in this table are as measured at the time. The window has since become always 340 wide (the 260-wide pill drawn in its middle, 340 × 84 captioned, 340 × 106 open) and the status dot is gone.

| Check | Result |
| --- | --- |
| Fresh `bun install` after deleting every `node_modules` | ✓ 367 packages. `bunx electron --version` → `v45.6.1`; the binary downloaded on that first run ("Downloading Electron binary…"), not during install. |
| `bun test`, `bun run typecheck`, `bun run lint`, `tsc --noEmit` | ✓ 54 pass; no type errors; no lint problems |
| `bun run dev` | ✓ `renderer loaded: http://localhost:3000/`; `AGENTS.md` not recreated |
| Ctrl+C on `bun run dev` | ✓ nothing left on port 3000, no Next or Electron process left |
| `bun run build` | ✓ `out/index.html`, `out/404.html`, `dist-electron/*.cjs`; 0 absolute `/Users/` paths in the bundles |
| `bun run start` | ✓ `renderer loaded: app://desktop/` |
| `bun run smoke` | ✓ 17 of 17, and 5 runs in a row after the connection fix; 21 of 21 after the panel was added |
| Pill on the notch | ✓ 260 × 33 at the top centre (measured by the smoke test and by screenshot) |
| Dock icon | ✓ present (`System Events`: `background only = false`) |
| Second launch | ✓ exits in about 1 s with code 0; one copy keeps running |
| Reduced motion (emulated) | ✓ normal: launch, eye, dot and ring animations run, glance 0.34 s, blink 0.16 s; reduced: all animations `none`, transitions `0s`, no blink or glance in 9 s |
| Hover, typing, Return, Escape (2026-12-05, after the panel was added) | ✓ hover opens 400 × 156 centred on the notch; typing pins it open; Return clears the box and shows the honest reply; Escape closes and the window shrinks back to 260 × 33; no exceptions |
| A real Option + Space through System Events | ✓ (after the change to listening, 2026-12-05) the panel stays closed, focus is not taken, the listening cue shows and ends by 3 s; on hover the eyes (627, 17) and dot (843, 17) stay at the same screen position open and closed |
| Native addons in Electron 45 (Task 7, 2026-12-05) | ✓ `sherpa-onnx-node` and `uiohook-napi` load in the main process, a worker thread and a `utilityProcess`, under Bun, and from a packaged folder and `app.asar` with the native files unpacked |
| Hold-to-talk keys (synthesised with uiohook) | ✓ hold mode chosen (`registered: true`); start on hold, stop on release; a 100 ms tap gives `listening` then `cancelled` and the window stays 260 × 33 with the panel closed. Toggle mode (Accessibility forced off) starts on one press |
| Full voice turns in the production app (`say` played while the keys were held) | ✓ `listening` 80 ms after the hold; after release, `transcribing` → `heard` in 140–180 ms; Kokoro reply follows; the caption shows under the notch (screenshot). The test machine used earphones, so the mic only caught leakage: 2 of 5 turns transcribed exactly, 2 were wrong, 1 was "nothing heard". These runs prove the pipeline, not accuracy |
| Real voice (the user, 2026-12-05) | ✓ the user held Option + Space, spoke and confirmed it works with the fp32 Kokoro voice |
| `bun run smoke:voice`, 5 runs in a row (Task 8) | ✓ 10 of 10 turns heard "Turn on the kitchen lights", showed the caption, played the reply and released the microphone; release → transcript 425–508 ms |
| Secure Input spike (Task 8, synthesized keys, real push-to-talk code in Electron) | ✓ normal hold: start/stop; 900 ms hold with Secure Input on: start 100 ms late, stop on Option release; 100 ms tap with Secure Input on: nothing; normal hold afterwards: start/stop. Confirmed by the user with a real keyboard in Terminal's Secure Keyboard Entry on 2026-12-05 (the app log shows the fallback starting twice, no errors) |

### macOS, documented for later (not performed)

- An external display as the primary display, and plugging or unplugging one while running: the pill should move with it and be 32 px tall.
- A full-screen app: the pill should be hidden; switching back to a desktop Space should show it.
- Quitting from the Dock menu and with Cmd+Q.
- The real "Reduce motion" system setting (only emulated so far).
- A packaged, signed and notarised build (no packaging exists yet), including the microphone prompt and Accessibility for its own app identity.
- Voice with Accessibility turned off (toggle mode) by a real key press, and recognition accuracy across voices, accents and noisy rooms.

## Known issues and platform limits

### Windows: designed for, never run

These are **known issues**, not features. None is fixed yet.

1. **No way to quit.** The window is frameless, of type `toolbar` (no taskbar button), and there is no tray icon, so a user can only close it from Task Manager. A quit path (probably a tray icon) needs its own task.
   - **Alt + Space is a Windows system shortcut** (the window menu). Registering it globally takes that over in every app; it should probably be a different default on Windows. Hold-to-talk on Windows (no permission needed for the key hook) is designed but never run.
2. **Full-screen hiding and virtual desktops do nothing on Windows.** `setVisibleOnAllWorkspaces` and `visibleOnFullScreen` are macOS features, so the pill will likely cover full-screen videos, presentations and F11 browsers.
3. **Always-on-top level.** `"status"` is a macOS level; on Windows every level above normal is plain topmost. Its order against the taskbar is untested.
4. **Placement.** The pill sits at the top of `display.bounds`, not the work area, so a taskbar at the top of the screen (Windows 10) may overlap it.
5. **Transparency and DPI.** Corner transparency, scaling at 100–175 %, scale changes while running and mixed-DPI monitors are untested.
6. **Smoke test on Windows.** Its traversal check looks for `root:` (a Unix `/etc/passwd` marker), which proves nothing on Windows. A Windows run should check for `[fonts]` from `win.ini` instead. The resolver's Windows rules are unit-tested.
7. **Dev script.** Ctrl+C may end the `bunx` wrapper but leave `next dev` running on port 3000.
8. **Install.** Confirm `bun install` and the first `bunx electron` download the binary, and that `build:electron`'s quoted `'[name].cjs'` produces `main.cjs`.

### Everywhere

- **Option + Space is taken from every app** while Playful AI runs (on a Mac it normally types a non-breaking space). It is not changeable yet.
- Asking Reze to do something on the computer, typed or spoken, gets an honest "I can’t <phrase> yet, but controlling your Mac is coming soon."; the action request is not executed.
- **Voice is English only** and is transcribed after release, not while you talk.
- **Kokoro (sherpa-onnx 2.0.3) crashes on text with no word it knows and silently skips digits.** Since Task 8 the engine turns numbers into words and never sends Kokoro a text without a known word, so "123", "😀" and "xyzzyq" no longer crash it and "3 PM" is spoken. Not handled yet: currency ("$5" is read as "five"), fractions ("1/2" is "one slash two"), and dates, which are read as written ("12/05" → "twelve slash oh five") because month and day order is ambiguous. A crash that still happens is contained in the utility process.
- **Licences to settle before distribution:** `uiohook-napi` (MIT) compiles in `libuiohook`, which is **LGPL-3.0-or-later**; and Parakeet's CC-BY-4.0 needs visible credit in the shipped app, not only in the repo.
- The renderer now imports runtime values (sample rate, the reply text) from `@desktop-agent/shared`, so Zod is in the renderer bundle.
- The closed pill has no controls; the open panel has the task box and, when needed, one text button: "Remove key", "Enable hold-to-talk" or "Open microphone settings".
- There is no packaged app, auto-update or code signing.

## Decisions log

| Decision | Why |
| --- | --- |
| TypeScript pinned to `~6.0.3` | `typescript-eslint` supports `<6.1.0`; TypeScript 7 broke linting. TypeScript 6 also stopped loading `@types/*` automatically, so the desktop `tsconfig.json` lists `"types": ["bun", "node"]`. |
| ESLint pinned to `^9.39.5` | `eslint-plugin-react` 7.37, `eslint-plugin-import` 2.32 and `eslint-plugin-jsx-a11y` 6.10 support ESLint 9 at most. |
| `trustedDependencies: ["electron"]` | Bun skips install scripts by default, so Electron's binary would never download. |
| Preload path from `app.getAppPath()`, not `__dirname` | Bun's bundler replaces `__dirname` with the source folder at build time, which broke the preload and would bake a machine path into the app. |
| `channels.ts` is free of Zod | The preload imports only channel names: 158 KB → 317 bytes. |
| CSP on the `app://` response, not `session.webRequest` | A header on the response we build is guaranteed to be there. |
| Static export over `app://`, not a Next server or `file://` | No second server process, fast start, and only our own folder is reachable. |
| `agentRules: false`, `experimental.agentUpgrade: false`, `devIndicators: false` | `next dev` otherwise writes `AGENTS.md` into the app folder, and its dev badge would sit inside the pill. |
| No `transpilePackages` | Next compiles `@desktop-agent/shared`'s TypeScript without it (the production build and smoke test pass with the renderer importing values from it). |
| The panel opens on hover and from the Dock, not the keyboard | The user asked for it on 2026-12-05 (an earlier panel had been removed as "too much"); the keyboard shortcut is reserved for voice. It stays short, and closing is easy (leave, Escape). |
| Option + Space is hold-to-talk only | The user's Task 7 rule: holding starts recording, releasing either key stops it, and it must never open the panel. It replaced the earlier listening cue. |
| Key release from `uiohook-napi`, with a toggle fallback | Electron's `globalShortcut` only reports presses. The hook needs Accessibility on macOS, so without it voice still works as press-to-start, press-to-stop. |
| Parakeet TDT 0.6B v2 int8 for speech to text | The user's choice (Task 7): local, fast, English. |
| Kokoro v1.0 **fp32** for text to speech | The user first chose int8, heard both and picked fp32 (2026-12-05): clearer, and faster on Apple Silicon. |
| Inference in a `utilityProcess` | The user asked for process isolation; a native crash (seen with Kokoro) cannot take down the window. |
| Models in `<userData>/models`, pinned and checksummed | The user's rule: exact revisions, SHA-256 checks, stored outside the install directory. |
| The fixed reply is synthesised once and reused | It never changes yet; this removes the 2–3 s Kokoro wait after the first turn. |
| The voice shortcut is fixed for now | Making it changeable was not part of Task 7. |
| No minimum utterance length beyond 0.25 s and no loudness gate (Task 8) | Measured: real one-word commands are 0.28–0.46 s of voice, and Parakeet returns nothing for silence and noise at every level tried. The user asked not to reject short commands blindly. |
| Keep the microphone closed between turns | Opening it takes 175–354 ms, but keeping it open would leave macOS's microphone indicator on; instead the bars only move once it is live, and recording continues 250 ms after release. |
| The Secure Input fallback starts only from a real Option + Space press | The user asked for proof before it shipped: a macOS spike showed the shortcut and the Option release still arrive under Secure Input while the hook misses Space, and caught a released tap starting a recording, which the code now prevents. |
| Groq `openai/gpt-oss-120b` as the brain (Task 9) | Measured in the spike: first token as fast as `gpt-oss-20b` (280–620 ms) and better answers; the Llama models were retired on 2026-08-16. User decision. |
| The brain sits behind a provider-neutral interface | The user's boundary: Groq can be replaced without touching speech or the future execution layer; action requests use a shared `ActionRequest` type, not a Groq format. |
| Task 9 never executes action requests | The user's boundary: automation is Task 10. The agent says it cannot act yet. |
| Escape is a global shortcut only while voice is busy | It must interrupt from any app, but taking Escape from every app all the time would break them. |
| A test-only hook in main for `smoke:pause` | The paused card cannot be reached by a real run until R4/R5; the hook runs a fake task through the real CooperativeControl, agent-core and IPC. Same rules as the voice hook: unpackaged with `PLAYFUL_E2E=1` only, reachable only through main's `--inspect` port, and `bun run smoke` checks it is absent otherwise. With the hook on, the real reze-host is not started. |
| A test-only hook in main for `smoke:voice` | Needed to drive a turn without a keyboard; it exists only unpackaged with `PLAYFUL_E2E=1`, is reachable only through main's `--inspect` port, and `bun run smoke` checks it is absent otherwise. |
| The smoke test uses its own `--user-data-dir` | A running copy's single-instance lock and data are left alone. |
| The notch window keeps one width (340) and x; only its height changes, and it lets clicks through unless open | Resizing x and width together made macOS show one stale frame on close, and the eyes jumped 40 pt (caught in a frame-by-frame screen capture, 2026-12-05). With a fixed width the transparent sides would block the menu bar, so the window ignores clicks while closed or captioned and still forwards mouse moves for hover. |
| No backup brain (2026-12-06) | The GLM-4.7-Flash backup was removed at the user's request ("useless"): Groq is the only brain, and when its limit is reached Reze says so. |
| No spoken filler while thinking | The user found "Hmm." grating; the lavender waveform shows Reze is thinking, and short earcons mark the microphone opening, closing and errors. |
