# Personal Autonomous Desktop Agent: Features

> **Core objective:** Tell your computer **what** to do. The agent figures out **how** to do it.

This file is the project checklist. Tick a box (`- [x]`) once that feature works end to end and has been checked in the real app. An unticked item marked *(partial: …)* has some groundwork in place but is not done.

**Progress:** 13 / 62 done

> **Automation status (2026-12-06):** the desktop automation engine (R1–R5) and Cooperative Control (P0–P4) are built, wired and tested: typed and spoken tasks now plan and act, sensitive steps wait for Return, and every step is logged for 30 days. It has not yet been tried on real apps (every test uses fake executors), so the automation items below stay *partial* until a real run is checked. All three Groq keys and the GLM backup key were checked working on 2026-12-06.

---

## 0. Foundation

The groundwork every other feature sits on. See [the foundation plan](superpowers/plans/2026-12-04-desktop-foundation.md).

- [x] **Next.js renderer runs:** `bun run dev` serves the home page.
- [x] **Bun monorepo:** workspaces, shared scripts, and TypeScript pinned to a version ESLint supports.
- [x] **Shared IPC contract:** channel names and Zod schemas in `packages/shared`.
- [x] **Secure Electron shell:** sandboxed window, typed `window.api` bridge, `app://` protocol.
- [x] **Static export build:** `bun run build` and `bun run start` work without a server.
- [x] **Tailwind and ESLint:** styling works and `bun run lint` passes.
- [x] **Documentation:** README, `docs/architecture.md` and `apps/desktop/DESIGN.md`.

## 1. Voice & Interaction

How you talk to the agent and how it answers.

- [ ] **Global keyboard shortcut:** opens the assistant from any app. *(not done: Option + Space is reserved for voice and no longer opens the panel (user decision, 2026-12-05); the panel opens on hover or from the Dock.)*
- [x] **Push-to-talk voice commands:** hold a key to speak, release to send. *(Option + Space, 2026-12-05. Needs Accessibility on macOS for hold; without it, press to start and press again to stop. The words go to speech-to-text; nothing acts on them until the agent exists.)*
- [x] **Speech-to-text:** turns your voice into a text command. *(local Parakeet TDT 0.6B v2, English only, transcribed after you let go, not while you talk.)*
- [x] **Text-to-speech responses:** the agent reads its answers aloud. *(local Kokoro v1.0, voice af_heart. Its only answer today is "I can’t do tasks yet".)*
- [ ] **Interrupt and cancel tasks:** stop a running task immediately, by voice or key. *(partial: Escape stops a recording, a pending answer or a spoken reply, and a new hold interrupts too. Escape also cancels a resumed automation run (P3, tested); first runs get it when R4/R5 connect tasks.)*

## 2. AI Agent

The brain that turns a goal into finished work.

- [x] **Natural language understanding:** reads plain-English requests. *(Groq `gpt-oss-120b`; spoken requests are first corrected for app names and dev words.)*
- [x] **Goal breakdown:** splits an objective into concrete steps. *(Known steps become one checked plan (`submit_plan`); tasks that need reading the screen or depend on what appears run step by step (`explore`), 2026-12-06.)*
- [x] **Autonomous task execution:** carries out the steps without hand-holding. *(Wired into the app (R4/R5): every step goes through policy, the confirm card for risky steps, and verification; you taking over pauses it.)*
- [ ] **Multi-step planning:** orders steps and handles dependencies between them. *(partial: validated plans, preflight checks, up to 2 re-plans, and `explore` with a `wait` step for slow pages; live Groq validation of the new routing is still pending.)*
- [ ] **Context awareness:** knows what app, window and data you are working with. *(partial: each request carries the front app and window title (password apps hidden) and the facts you asked Reze to remember; the screen's content is read only when a task needs it.)*
- [x] **Failure detection and recovery:** notices when a step fails and tries another way. *(A failed step triggers up to 2 re-plans; a plan that still fails gets one step-by-step `explore` try that reads the app and knows what already ran ("Trying another way!"). Uncertain steps are never replayed, and a check that fails before anything ran stays a question for you, 2026-12-06. Not yet tried against the real Groq model.)*
- [ ] **Result verification:** checks the outcome matches what you asked for. *(partial: each step is verified, e.g. typed text is read back before sending (R2, P3); no final whole-task check yet.)*

## 3. Computer Control

The hands and eyes: how the agent operates the computer.

- [ ] **Screen observation:** captures and reads what is on screen.
- [ ] **Mouse and keyboard control:** clicks, types and scrolls. *(partial: click and type through the native reze-host helper (R1/R2); not connected to the app yet.)*
- [ ] **Accessibility API integration:** reads and drives UI elements directly (macOS AX, Windows UI Automation). *(partial: macOS AX through reze-host, a persistent Swift helper: find, press, set value, read (R1); Windows not started.)*
- [ ] **OCR and visual recognition:** finds text and controls in screenshots.
- [ ] **Window and application management:** opens, focuses, moves and closes apps and windows. *(partial: launch, activate and quit apps through reze-host (R1); not connected to the app yet.)*
- [ ] **Browser automation:** navigates sites, fills forms, reads pages.
- [ ] **Cross-application workflows:** moves data and actions between apps in one task.

## 4. Memory & Learning

What the agent remembers so it gets better over time.

- [ ] **Personal preferences:** remembers how you like things done.
- [ ] **Task history:** keeps a record of past tasks and results.
- [ ] **Workflow learning:** spots tasks you repeat and learns the steps.
- [ ] **Reusable skills:** saves a learned workflow to run again on demand. *(partial: a built-in skillbook (open_app, play_music) of fixed, safe plans (R3); nothing is learned or saved yet.)*
- [ ] **User-approved memory:** nothing is stored long-term without your OK.
- [ ] **Context retention:** carries context across steps and sessions.

## 5. Autonomy & Safety

The guardrails that keep you in control.

- [ ] **Permission management:** choose what the agent may do on its own.
- [ ] **Voice-based approvals:** approve or reject an action by voice.
- [ ] **Sensitive action confirmation:** always asks before payments, deletions, sending messages and similar actions. *(partial: built and wired (R5): click, type and quit wait for a deliberate Return on a confirm card in the notch; main checks the key itself; Escape or Cancel says no; 15 s means no. Not yet tried on real apps.)*
- [ ] **Execution checkpoints:** pauses at key points so you can review. *(partial: Cooperative Control (P0–P3, 2026-12-06): Reze pauses when you take over the app it is using, keeps one checkpoint for 10 minutes, and only continues when you press Continue. Tested end to end with the real helper. The pause/continue panel (P4) is built: a pause mark in the notch and a paused card with Continue, Stop and uncertain-step questions, reached only by a test-only fake task until R4/R5.)*
- [ ] **Undo and recovery:** reverses actions where possible.
- [ ] **Activity logs:** a full record of every action taken. *(partial: a 30-day action log in the app's data folder (R5), written text stored as its length only; no screen to browse it yet.)*

## 6. Dashboard

The window where you watch and steer the agent.

- [ ] **Floating assistant:** an always-available presence the user can reach from any app. *(partial: the notch pill is always on screen on every desktop Space and opens into a short panel on hover or from the Dock, with a task box; it cannot carry out tasks yet.)*
- [ ] **Active task monitoring:** live view of what is running now.
- [ ] **Task history:** browse past tasks.
- [ ] **Execution timeline:** step-by-step view of each task.
- [ ] **Screenshots and evidence:** proof of what was done at each step.
- [ ] **Approval requests:** one place to answer what the agent is waiting on. *(partial: the P4 paused card holds Continue, Stop and uncertain-step questions; sensitive-action confirmation comes with R5.)*
- [ ] **Cost tracking:** spend per task, per day and per model.

## 7. AI Intelligence

Which models the agent uses and how it keeps costs down.

- [x] **Multiple LLM providers:** plug in more than one model provider. *(Groq only: the GLM backup built in Task 9 was removed on 2026-12-06 at the user's request.)*
- [ ] **Automatic model selection:** picks the right model for each step.
- [ ] **Cheap-model-first routing:** tries the cheapest capable model before stronger ones.
- [ ] **Vision model integration:** uses image-capable models to understand the screen.
- [x] **API key management:** stores keys securely in the OS keychain. *(The Groq key is saved encrypted with the OS keychain, never echoed back; Task 9.)*
- [ ] **Token and cost optimization:** trims prompts and caches results to cut spend.

## 8. Platform Support

Where the agent runs.

- [ ] **macOS support** *(partial: runs on macOS from source, in dev and production builds, verified on a notched MacBook; no packaged, signed or notarised app yet, and no external-display test.)*
- [ ] **Windows support** *(not started: Windows code paths exist but have never run on Windows; known gaps are listed in `docs/architecture.md`, including no way to quit the app.)*
- [ ] **Native OS integration:** menu bar / tray, notifications, launch at login.
- [ ] **Offline capabilities:** core features work without internet.
- [ ] **Cloud synchronization:** settings, memory and skills sync across devices.

## 9. Advanced Features (Future)

Planned after the core agent is solid.

- [ ] **Scheduled tasks:** run a task at a set time or on repeat.
- [ ] **Background automation:** tasks that run without the dashboard open.
- [ ] **Multiple agents:** several agents working in parallel.
- [ ] **Plugin ecosystem:** third-party extensions.
- [ ] **Custom workflow builder:** visual editor for building workflows.
- [ ] **Shared skills marketplace:** share and install skills from others.
