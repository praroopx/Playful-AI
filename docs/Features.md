# Personal Autonomous Desktop Agent: Features

> **Core objective:** Tell your computer **what** to do. The agent figures out **how** to do it.

This file is the project checklist. Tick a box (`- [x]`) once that feature works end to end and has been checked in the real app. An unticked item marked *(partial: …)* has some groundwork in place but is not done.

**Progress:** 13 / 62 done

> **Automation status (2026-12-06):** the desktop automation engine (Task 10, R1–R3) and Cooperative Control (P0–P3) are built and tested, but not yet connected to typed or spoken tasks (that is R4/R5). So the automation items below are marked *partial*, not done. P4 (the pause/continue panel) is in progress.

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

- [x] **Natural language understanding:** reads plain-English requests. *(Groq `gpt-oss-120b`, 2026-12-05: answers questions and turns requests into structured action requests; it cannot act on them until desktop automation exists.)*
- [ ] **Goal breakdown:** splits an objective into concrete steps. *(partial: plan-then-execute planner (R3) turns a request into a checked step plan; not connected to the app yet.)*
- [ ] **Autonomous task execution:** carries out the steps without hand-holding. *(partial: `agent-core` runs plans step by step with policy, confirmation and verification (R2/R3); not connected to the app yet.)*
- [ ] **Multi-step planning:** orders steps and handles dependencies between them. *(partial: validated plans, preflight checks and up to 2 re-plans (R3); live Groq validation still blocked by the daily token limit.)*
- [ ] **Context awareness:** knows what app, window and data you are working with.
- [ ] **Failure detection and recovery:** notices when a step fails and tries another way. *(partial: failed steps trigger a re-plan; uncertain steps are never replayed automatically (R3, P2).)*
- [ ] **Result verification:** checks the outcome matches what you asked for. *(partial: each step is verified, e.g. typed text is read back (R2, P3).)*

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
- [ ] **Sensitive action confirmation:** always asks before payments, deletions, sending messages and similar actions. *(partial: policy in `agent-core` requires confirmation for sensitive actions and the model cannot override it (R2); the confirm UI comes with R4/R5.)*
- [ ] **Execution checkpoints:** pauses at key points so you can review. *(partial: Cooperative Control (P0–P3, 2026-12-06): Reze pauses when you take over the app it is using, keeps one checkpoint for 10 minutes, and only continues when you press Continue. Tested end to end with the real helper; the pause/continue panel (P4) is in progress.)*
- [ ] **Undo and recovery:** reverses actions where possible.
- [ ] **Activity logs:** a full record of every action taken.

## 6. Dashboard

The window where you watch and steer the agent.

- [ ] **Floating assistant:** an always-available presence the user can reach from any app. *(partial: the notch pill is always on screen on every desktop Space and opens into a short panel on hover or from the Dock, with a task box; it cannot carry out tasks yet.)*
- [ ] **Active task monitoring:** live view of what is running now.
- [ ] **Task history:** browse past tasks.
- [ ] **Execution timeline:** step-by-step view of each task.
- [ ] **Screenshots and evidence:** proof of what was done at each step.
- [ ] **Approval requests:** one place to answer what the agent is waiting on. *(partial: the P4 paused panel will hold Continue, Stop and uncertain-step questions.)*
- [ ] **Cost tracking:** spend per task, per day and per model.

## 7. AI Intelligence

Which models the agent uses and how it keeps costs down.

- [x] **Multiple LLM providers:** plug in more than one model provider. *(Groq first, with Zhipu's free GLM as automatic backup when Groq is rate-limited; Task 9, 2026-12-05.)*
- [ ] **Automatic model selection:** picks the right model for each step.
- [ ] **Cheap-model-first routing:** tries the cheapest capable model before stronger ones.
- [ ] **Vision model integration:** uses image-capable models to understand the screen.
- [x] **API key management:** stores keys securely in the OS keychain. *(Groq and GLM keys saved encrypted with the OS keychain from the panel, never echoed back; Task 9.)*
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
