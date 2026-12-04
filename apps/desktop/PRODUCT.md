# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Electron desktop app whose UI is a Next.js static export. One design language on both macOS and Windows (confirmed). The UI is a frameless pill that extends the MacBook notch (top centre on displays without one), always hardware black in light and dark mode alike, because it must read as part of the notch. macOS ships first; Windows is designed for from day one but not yet tested on real hardware.

## Users

Technically curious power users and professionals who want to control and automate the applications on their own computer through natural language. They are at their desk, mid-task, and want to hand off the "how" of multi-step, cross-application work.

## Product Purpose

Playful AI is a cross-platform personal desktop agent. The user says **what** they want done; the agent works out **how**: it observes the screen, plans steps, operates applications with mouse, keyboard and accessibility APIs, and verifies the result. Success is a task finished correctly in the user's real apps without them doing the clicking.

## Positioning

A personal agent that operates the user's own desktop applications end to end (observe, act, verify), driven by voice or text, rather than a chat assistant that only answers or a single-app automation.

## Operating Context

- Lives on the user's own machine alongside their everyday apps; summoned by a global shortcut or push-to-talk.
- Runs tasks that span several applications, so the user watches progress, answers occasional questions, and reviews outcomes.
- Feature roadmap and its status: `docs/Features.md` (repo root).

## Capabilities and Constraints

- **Shipped today (foundation only):** a secure Electron shell with a typed `window.api` bridge; the only capability exposed is `getAppInfo()` (name, version, platform, Electron version). No AI, voice or automation exists yet.
- **The UI today:** the notch pill only: two eyes in its left ear (idle blink and glance) and one status dot in its right ear (green connected, grey checking, red error). It has no panel and no controls yet; both ears get real functions later (user decision, 2026-12-05). It is hidden over full-screen apps, and the Dock icon stays.
- **Planned, not built:** voice and text commands, multi-step planning, screen observation and control, memory, approvals, activity logs, multiple model providers, cost tracking (see `docs/Features.md`).
- Must work offline for local features: no runtime dependency on remote fonts, CDNs or web assets.
- Strict Content-Security-Policy in production (no `eval`); the renderer has no Node.js access.

## Brand Commitments

- Name: **Playful AI** (confirmed). Earlier working name "Desktop Agent" is retired.
- Core line from the product brief: "Tell your computer what to do. The agent figures out how."

## Evidence on Hand

- None yet: no users, testimonials, benchmarks, demos or screenshots of agent work. Future surfaces must not imply capabilities, customers or results that do not exist.

## Product Principles

1. **Autonomy first (confirmed).** The agent acts on its own by default and interrupts the user only when it is genuinely stuck. Sensitive actions (payments, deletions, sending messages) still require confirmation, as listed in `docs/Features.md`.
2. **Show, don't claim.** The interface reports what the agent actually did and verified; it never presents planned features as working.
3. **Stay out of the way.** The user is mid-task in other apps; the agent's UI is quick to summon, quick to dismiss, and readable at a glance.

## Accessibility & Inclusion

- Voice is a primary input, so every action must also be reachable by keyboard and text (no voice-only paths).
- Respect reduced-motion preferences: no launch motion, blink or glance when it is on.
- Status must reach assistive technology as text (the pill has a screen-reader status line); colour alone is not enough as more states are added.
