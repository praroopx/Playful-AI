# Personal Autonomous Desktop Agent: Features

> **Core objective:** Tell your computer **what** to do. The agent figures out **how** to do it.

This file is the project checklist. Tick a box (`- [x]`) once that feature works end to end and has been checked in the real app. An unticked item marked *(partial: …)* has some groundwork in place but is not done.

**Progress:** 11 / 62 done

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
- [ ] **Interrupt and cancel tasks:** stop a running task immediately, by voice or key. *(partial: Escape stops a recording, a pending answer or a spoken reply, and a new hold interrupts too; there are no desktop tasks to cancel yet.)*

## 2. AI Agent

The brain that turns a goal into finished work.

- [x] **Natural language understanding:** reads plain-English requests. *(Groq `gpt-oss-120b`, 2026-12-05: answers questions and turns requests into structured action requests; it cannot act on them until desktop automation exists.)*
- [ ] **Goal breakdown:** splits an objective into concrete steps.
- [ ] **Autonomous task execution:** carries out the steps without hand-holding.
- [ ] **Multi-step planning:** orders steps and handles dependencies between them.
- [ ] **Context awareness:** knows what app, window and data you are working with.
- [ ] **Failure detection and recovery:** notices when a step fails and tries another way.
- [ ] **Result verification:** checks the outcome matches what you asked for.

## 3. Computer Control

The hands and eyes: how the agent operates the computer.

- [ ] **Screen observation:** captures and reads what is on screen.
- [ ] **Mouse and keyboard control:** clicks, types and scrolls.
- [ ] **Accessibility API integration:** reads and drives UI elements directly (macOS AX, Windows UI Automation).
- [ ] **OCR and visual recognition:** finds text and controls in screenshots.
- [ ] **Window and application management:** opens, focuses, moves and closes apps and windows.
- [ ] **Browser automation:** navigates sites, fills forms, reads pages.
- [ ] **Cross-application workflows:** moves data and actions between apps in one task.

## 4. Memory & Learning

What the agent remembers so it gets better over time.

- [ ] **Personal preferences:** remembers how you like things done.
- [ ] **Task history:** keeps a record of past tasks and results.
- [ ] **Workflow learning:** spots tasks you repeat and learns the steps.
- [ ] **Reusable skills:** saves a learned workflow to run again on demand.
- [ ] **User-approved memory:** nothing is stored long-term without your OK.
- [ ] **Context retention:** carries context across steps and sessions.

## 5. Autonomy & Safety

The guardrails that keep you in control.

- [ ] **Permission management:** choose what the agent may do on its own.
- [ ] **Voice-based approvals:** approve or reject an action by voice.
- [ ] **Sensitive action confirmation:** always asks before payments, deletions, sending messages and similar actions.
- [ ] **Execution checkpoints:** pauses at key points so you can review.
- [ ] **Undo and recovery:** reverses actions where possible.
- [ ] **Activity logs:** a full record of every action taken.

## 6. Dashboard

The window where you watch and steer the agent.

- [ ] **Floating assistant:** an always-available presence the user can reach from any app. *(partial: the notch pill is always on screen on every desktop Space and opens into a short panel on hover or from the Dock, with a task box; it cannot carry out tasks yet.)*
- [ ] **Active task monitoring:** live view of what is running now.
- [ ] **Task history:** browse past tasks.
- [ ] **Execution timeline:** step-by-step view of each task.
- [ ] **Screenshots and evidence:** proof of what was done at each step.
- [ ] **Approval requests:** one place to answer what the agent is waiting on.
- [ ] **Cost tracking:** spend per task, per day and per model.

## 7. AI Intelligence

Which models the agent uses and how it keeps costs down.

- [ ] **Multiple LLM providers:** plug in more than one model provider.
- [ ] **Automatic model selection:** picks the right model for each step.
- [ ] **Cheap-model-first routing:** tries the cheapest capable model before stronger ones.
- [ ] **Vision model integration:** uses image-capable models to understand the screen.
- [ ] **API key management:** stores keys securely in the OS keychain.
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
