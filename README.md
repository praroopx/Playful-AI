# Playful AI

A personal desktop agent for macOS and Windows: tell your computer **what** to do, and the agent works out **how**.

**Status: local voice plus an AI brain.** The app is a small black pill that extends the MacBook notch, with two eyes on the left; the assistant inside it is called Reze. A lavender waveform shows on the right only while voice is active. Hold **Option + Space**, talk and let go: it shows what it heard, asks Groq, and speaks the answer. Speech recognition and the voice run on your Mac; only the text goes to Groq. It cannot act on your computer yet (desktop automation is the next task). Progress is tracked in [docs/Features.md](docs/Features.md).

## Requirements

- [Bun](https://bun.com) 1.4.5 or newer. Bun is the only package manager and runner; never use npm, npx, pnpm or yarn.
- macOS (main target; a notched MacBook shows the pill as intended). Windows is designed for but **not yet tested**: see [Known issues](docs/architecture.md#known-issues-and-platform-limits).

## Setup

```bash
bun install
```

`bun install` also downloads the Electron binary, because `electron` is listed in `trustedDependencies` (Bun blocks install scripts otherwise). Check it worked:

```bash
bunx electron --version
```

It should print `v45.6.1`.

### Voice models (once, about 1 GB)

```bash
bun run voice:models
```

This downloads Parakeet (speech to text) and Kokoro (text to speech) from Hugging Face at pinned revisions, checks every file's SHA-256 against `apps/desktop/voice-models.lock.json`, and installs them in `~/Library/Application Support/Playful AI/models` (Windows: `%APPDATA%\Playful AI\models`). Run it again any time: correct files are skipped, and a broken or missing file is downloaded again.

### Using voice

- **Hold Option + Space**, talk, let go. The right ear shows a lavender waveform while voice is active (it follows your voice while listening), then your words appear under the notch and a voice answers.
- **English only.** The words are transcribed after you let go, not while you talk.
- **macOS asks twice the first time:** once for the **microphone** (needed), and for **Accessibility** if you want hold-to-talk. Without Accessibility, press Option + Space to start and press it again to stop. The open panel says which mode is on.
- **Escape** stops a recording, a pending answer or a reply that is speaking.
- Audio never leaves the computer. **Only text** (what you said or typed, plus the last few messages) goes to Groq.

### AI answers (Groq)

1. Get a key at console.groq.com (the free tier is enough for one person).
2. Put `GROQ_API_KEY=gsk_…` in `.env.local` at the repository root (Git ignores it); `bun run dev` and `bun run smoke:brain` load it. The panel has no "Add Groq key" button, and a packaged app ignores `.env.local`, so a packaged app cannot get a Groq key yet.
3. A key saved earlier in the panel still works and is encrypted with your Mac's keychain; **Remove key** in the panel forgets it.
4. **Optional free backup:** with a Groq key set, when Groq's free limit is reached (or Groq fails before it starts answering), Reze can answer with Zhipu's free GLM-4.7-Flash instead. It is never used without a Groq key. Get a key at z.ai (API keys), then paste it into the same key field (or set `ZHIPU_API_KEY` in `.env.local`). Your text then also goes to Z.ai when Groq is busy.

## Commands

Run these from the repository root.

| Command | What it does |
| --- | --- |
| `bun run dev` | Starts Next.js on `localhost:3000`, builds the Electron code, then opens the app pointed at the dev server. Ctrl+C stops both. |
| `bun run build` | Builds the renderer into `apps/desktop/out/` (static export) and the Electron code into `apps/desktop/dist-electron/`. |
| `bun run start` | Runs the production build: Electron serves `out/` over `app://desktop/`. Run `bun run build` first. |
| `bun run smoke` | Builds, launches the production app in a throwaway profile and runs 33 security and behaviour checks. `-- --no-build` skips the build. |
| `bun run voice:models` | Downloads and verifies the voice models (see above). |
| `bun run smoke:brain` | Asks the real Groq brain neutral test questions through the app's own code (and the GLM backup too when `ZHIPU_API_KEY` is set). Needs a key in `.env.local`. |
| `bun run eval:brain` | Checks Reze's conversation quality and prompt-injection resistance against the real Groq brain. Needs `GROQ_API_KEY` in `.env.local`. |
| `bun run smoke:voice` | One real voice turn per run through a fake microphone (macOS `say`), checking the transcript, caption, reply and that the mic is released. Needs the models. |
| `bun test` | All unit tests (Bun's test runner). |
| `bun run typecheck` | Type checks every workspace with `bun check`. |
| `bun run lint` | ESLint on the desktop app. |

## How it runs

- **Development:** `bun run dev` loads `http://localhost:3000` with hot reload. There is no Content-Security-Policy in dev, because hot reload needs `eval`.
- **Production:** the renderer is a static export served from disk over a custom `app://` protocol, with a strict Content-Security-Policy and no `eval`. The renderer never has Node.js access; it reaches the main process only through a typed `window.api` bridge.

The details are in [docs/architecture.md](docs/architecture.md).

## Repository map

```
apps/desktop/                 the Electron app
  app/                        Next.js renderer (layout, page, globals.css)
  components/notch/           the notch pill UI
  hooks/  lib/  types/        renderer logic, pure helpers, window.api typing
  electron/                   main process, preload, app:// protocol, security, notch window maths
  electron/voice/             hold-to-talk, voice session, speech engine (utility process), model pins
  electron/brain/             the AI brain: Groq, the GLM backup, encrypted keys, spoken replies
  public/                     pcm-capture.worklet.js (microphone capture)
  scripts/                    dev.ts (dev launcher), smoke.ts (smoke test), voice-models.ts (model download)
  voice-models.lock.json      pinned model files with sizes and SHA-256
  PRODUCT.md  DESIGN.md       product context and the design system
packages/shared/              IPC channel names, Zod schemas and the DesktopApi type
docs/                         architecture, feature checklist, implementation plan
```

## Documentation

- [docs/architecture.md](docs/architecture.md): processes, security model, IPC, the notch window, testing, known issues, decisions.
- [apps/desktop/DESIGN.md](apps/desktop/DESIGN.md): the notch pill's design system: geometry, colour, motion, accessibility.
- [apps/desktop/PRODUCT.md](apps/desktop/PRODUCT.md): who it is for and the product principles.
- [docs/Features.md](docs/Features.md): the feature checklist.
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md): credits and licences for the voice models and native libraries.
- [docs/voice-testing.md](docs/voice-testing.md): the hands-on voice checklist (real microphones, Secure Input, sleep, Windows).

## Troubleshooting

- **`bun run dev` says the Next dev server did not start:** something else is using port 3000, or another `next dev` is already running in `apps/desktop`. Stop it and retry.
- **The app starts and immediately quits:** another copy of Playful AI is already running (the app allows one instance). Quit it from the Dock first. `bun run smoke` is not affected: it uses its own profile.
- **The caption says "Voice models aren’t installed":** run `bun run voice:models`.
- **The caption says "I can’t hear you":** allow the microphone for Playful AI (in development, for Electron) in System Settings → Privacy & Security → Microphone, then try again.
- **Option + Space only starts listening and you have to press it again to stop:** Accessibility is off, so the app is in toggle mode. Allow it in System Settings → Privacy & Security → Accessibility and restart the app.
- **ESLint or TypeScript complain about versions:** TypeScript is pinned to 6.0 and ESLint to 9, because the Next.js lint plugins do not support newer versions yet. Do not upgrade them separately.
