# Playful AI

A personal desktop agent for macOS and Windows: tell your computer **what** to do, and the agent works out **how**.

**Status: foundation only.** Today the app is a small black pill that extends the MacBook notch, with two eyes on the left and a status dot on the right. There is no AI, voice or automation yet. Progress is tracked in [docs/Features.md](docs/Features.md).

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

## Commands

Run these from the repository root.

| Command | What it does |
| --- | --- |
| `bun run dev` | Starts Next.js on `localhost:3000`, builds the Electron code, then opens the app pointed at the dev server. Ctrl+C stops both. |
| `bun run build` | Builds the renderer into `apps/desktop/out/` (static export) and the Electron code into `apps/desktop/dist-electron/`. |
| `bun run start` | Runs the production build: Electron serves `out/` over `app://desktop/`. Run `bun run build` first. |
| `bun run smoke` | Builds, launches the production app in a throwaway profile and runs 17 security and behaviour checks. `-- --no-build` skips the build. |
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
  scripts/                    dev.ts (dev launcher), smoke.ts (production smoke test)
  PRODUCT.md  DESIGN.md       product context and the design system
packages/shared/              IPC channel names, Zod schemas and the DesktopApi type
docs/                         architecture, feature checklist, implementation plan
```

## Documentation

- [docs/architecture.md](docs/architecture.md): processes, security model, IPC, the notch window, testing, known issues, decisions.
- [apps/desktop/DESIGN.md](apps/desktop/DESIGN.md): the notch pill's design system: geometry, colour, motion, accessibility.
- [apps/desktop/PRODUCT.md](apps/desktop/PRODUCT.md): who it is for and the product principles.
- [docs/Features.md](docs/Features.md): the feature checklist.

## Troubleshooting

- **`bun run dev` says the Next dev server did not start:** something else is using port 3000, or another `next dev` is already running in `apps/desktop`. Stop it and retry.
- **The app starts and immediately quits:** another copy of Playful AI is already running (the app allows one instance). Quit it from the Dock first. `bun run smoke` is not affected: it uses its own profile.
- **ESLint or TypeScript complain about versions:** TypeScript is pinned to 6.0 and ESLint to 9, because the Next.js lint plugins do not support newer versions yet. Do not upgrade them separately.
