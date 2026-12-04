# Architecture

How Playful AI is put together, why, and what has been verified. For setup and commands see the [README](../README.md); for the visual design see [apps/desktop/DESIGN.md](../apps/desktop/DESIGN.md).

## Overview

```
┌──────────────────────── Electron main process (Node.js) ────────────────────────┐
│ electron/main.ts      lifecycle, single-instance lock, display changes          │
│ electron/window.ts    the notch window + per-window security                    │
│ electron/protocol.ts  serves the static export over app://desktop/ with a CSP   │
│ electron/ipc.ts       IPC handlers: sender-origin check, then Zod validation    │
└──────────────▲────────────────────────────────────────────────────────────────────┘
               │ ipcRenderer.invoke("app:get-info")      (channel names: packages/shared)
┌──────────────┴──────── preload (sandboxed, CommonJS, under 1 KB) ─────────────────┐
│ electron/preload.ts   contextBridge.exposeInMainWorld("api", { 4 methods })      │
└──────────────▲────────────────────────────────────────────────────────────────────┘
               │ window.api.getAppInfo()                 (type: DesktopApi)
┌──────────────┴──────── renderer (Next.js static export, no Node.js) ─────────────┐
│ app/, components/notch/, hooks/, lib/   the notch pill                           │
└───────────────────────────────────────────────────────────────────────────────────┘
```

- **One workspace app:** `apps/desktop` holds the Electron code (`electron/`) and the Next.js renderer (`app/`, `components/`, `hooks/`, `lib/`, `types/`).
- **One shared package:** `packages/shared` holds the IPC contract: channel names, Zod schemas, the `DesktopApi` type and `parseInput()`. Main, preload and renderer all import it, so a channel name cannot drift between them.
- **Packages are added only when they have code.** The planned `agent-core`, `computer-use`, `database`, `models` and `memory` packages do not exist yet.

## Development and production

`getStartUrl()` in `electron/security.ts` decides what the window loads:

| | Development (`bun run dev`) | Production (`bun run build && bun run start`) |
| --- | --- | --- |
| Loads | `http://localhost:3000/` (Next dev server, hot reload) | `app://desktop/` (files from `apps/desktop/out/`) |
| Chosen when | the app is **not packaged** and `ELECTRON_DEV` is exactly `"1"` | always otherwise; a packaged app can never load localhost |
| Content-Security-Policy | none (hot reload needs `eval`) | strict, on every response |
| Started by | `scripts/dev.ts`: Next on :3000, waits for it, builds `dist-electron/`, runs Electron; Ctrl+C or quitting stops both | `electron .` |

The Electron code is bundled by `bun build` into `dist-electron/main.cjs` and `preload.cjs` as **CommonJS**, because a sandboxed preload cannot load ES modules.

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
| Bridge | the renderer gets only `window.api.getAppInfo()`, never `ipcRenderer`; the event object is never passed through | `electron/preload.ts` |
| IPC | every handler rejects a sender whose frame origin is not the app's own (`isAllowedOrigin`); inputs go through `parseInput(schema, value)` | `electron/ipc.ts`, `packages/shared/src/ipc.ts` |
| Navigation | `window.open` denied; `will-navigate` and `will-redirect` to another origin cancelled; `<webview>` blocked | `electron/window.ts` |
| Permissions | every permission request and check is denied (camera, microphone, notifications, …) until a feature opts in | `hardenSession()` in `electron/window.ts` |
| Content | production CSP on every `app://` response (below) | `electron/security.ts`, `electron/protocol.ts` |

The production Content-Security-Policy:

```
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

- `'unsafe-inline'` in `script-src` is required: Next's static export starts the page from inline `<script>` tags, and nonces need a server. The real boundary is the sandbox plus context isolation.
- **`'unsafe-eval'` is never allowed.** The smoke test proves `eval` throws `EvalError` in the production page.
- `originOf()` is built by hand because Node's `URL.origin` returns `"null"` for custom schemes such as `app://`, which would make every `app://` page look like the same origin.

## IPC

The bridge has four methods (`DesktopApi`), each with its own channel:

| Method | Channel | Direction | Validation |
| --- | --- | --- | --- |
| `getAppInfo(): Promise<AppInfo>` | `app:get-info` | renderer → main | output checked with `AppInfoSchema` (`name`, `version`, `platform` limited to `darwin \| win32 \| linux`, `electron`) |
| `getVoiceShortcut(): Promise<VoiceShortcut>` | `shortcut:get-voice` | renderer → main | output checked with `VoiceShortcutSchema` (`accelerator`, `registered`) |
| `setNotchOpen(open: boolean)` | `notch:set-open` | renderer → main | input must pass `NotchOpenSchema` (a boolean), so the page can never ask for an arbitrary window size |
| `onNotchOpenRequested(listener)` | `notch:open-requested` | main → renderer | no payload; the preload never passes the event object through |

On the renderer side, `getDesktopApi()` (`lib/desktop-api.ts`) is the only code that touches `window.api` and returns `null` outside Electron; `loadAppInfo()` (`lib/app-info.ts`) turns the call into `loading | ready | unavailable | error` and never throws.

**Adding a channel:**

1. Add its name to `packages/shared/src/channels.ts`. This file stays free of Zod so the preload stays tiny.
2. Add its input or output schema and the method to `DesktopApi` in `packages/shared/src/ipc.ts`.
3. Add an `ipcMain.handle` in `apps/desktop/electron/ipc.ts`: check the sender's origin first, then `parseInput(schema, value)`.
4. Add the method to the preload's `api` object in `apps/desktop/electron/preload.ts`.
5. Add it to `fakeDesktopApi()` in `apps/desktop/lib/fake-desktop-api.ts`.
6. Write tests for the schema and any renderer logic.
7. Update the smoke test's `window.api exposes only the four bridge methods` check in `apps/desktop/scripts/smoke.ts`.

## The notch window and cross-platform design

- **Placement** (`electron/notch-layout.ts`, pure and unit-tested): the window is the pill, `PILL_WIDTH = 260` px wide, centred on the primary display's top edge. `hasNotch()` returns true on macOS for a built-in display whose menu bar is 30 pt or taller (Electron has no notch API). With a notch the pill is exactly the menu-bar height; otherwise it is 32 px.
- **Shape** (`lib/notch-path.ts`): the real notch's outline, slightly wider. Details in [DESIGN.md](../apps/desktop/DESIGN.md).
- **Open panel:** hovering the pill (200 ms), pressing **Option + Space** from any app, or clicking the Dock icon opens a 400 × 156 panel: greeting, a voice-shortcut chip and an "Ask for a task…" box. The renderer asks main to grow the window first (`setNotchOpen(true)`), then morphs the same notch path into the panel; closing animates first, then shrinks the window. Open/close rules live in a pure, tested state machine (`lib/notch-state.ts`): leaving closes a hover-opened panel after 450 ms, typing or the shortcut pins it, Escape closes it and blocks hover until the pointer leaves.
- **Voice shortcut** (`electron/voice-shortcut.ts`): `Alt+Space` (Option + Space) registered with `globalShortcut`, released on quit. Voice itself is not built: today the shortcut opens the panel with the task box focused. It is not user-changeable yet (decided 2026-12-05: that comes with voice). If another app owns the shortcut, `registered` is false and the panel says so.
- **Window type:** `panel` on macOS (a non-activating window that can sit over the menu bar), `toolbar` elsewhere. Frameless, transparent, no shadow, not resizable or movable, shown with `showInactive()` so it never steals focus. `roundedCorners: false`: macOS otherwise rounds frameless window corners, which clipped the notch's concave top curves into convex ones.
- **Layering:** `setAlwaysOnTop(true, "status")`; `setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false })` keeps it on every desktop Space but hides it over full-screen apps (macOS).
- **Displays:** the pill is re-placed on `display-added`, `display-removed` and `display-metrics-changed`.
- **Lifecycle:** one instance only; a second launch quits at once. macOS keeps the Dock icon and recreates the window from the Dock if it was closed; on Windows and Linux, closing the last window quits.
- **Paths:** all file paths go through `node:path`; the resolver's containment check is tested with Windows rules (`path.win32`).

## Testing

| Command | What it covers |
| --- | --- |
| `bun test` | 70 unit tests in 10 files: security helpers, the `app://` resolver (POSIX and Windows rules), notch placement (closed and open), the notch outline (including the morph), the open/close state machine, shortcut labels, the IPC contract, and the renderer's bridge, app-info and status logic. |
| `bun run typecheck` | `bun check` in each workspace. |
| `bun run lint` | ESLint 9 with `eslint-config-next` (core web vitals and TypeScript). |
| `bun run smoke` | Builds, launches the production app with a throwaway `--user-data-dir` and a local debug port (9333), and checks it through the Chrome DevTools Protocol. |

The 21 smoke checks: loads over `app://`; pill is 260 px wide and menu-bar tall; pill sits at the top centre; `getAppInfo` returns the app's identity; the status line reads Connected; `window.api` exposes only its four methods; the voice shortcut is `Alt+Space`; opening grows the window to 400 × 156; a window size sent from the page is rejected; closing shrinks it back to the pill; no Node.js in the renderer; responses carry the CSP; the CSP never allows eval; `eval` is blocked; path traversal gets 404 and leaks nothing; an unknown route gets Next's 404 page with status 404; bundled scripts load (200); `window.open` is blocked; navigation to other sites is blocked; the camera permission is denied; no console errors or CSP violations while loading.

The smoke test evaluates with DevTools' `allowUnsafeEvalBlockedByCSP` turned **off**. The protocol's default lifts the CSP's eval block for code DevTools injects, which once made `eval` look allowed when it was not. Every DevTools call has a 10-second limit, and the connection retries, so a stuck step fails with its name instead of hanging.

## Verification

### macOS, performed on 2026-12-05 (notched MacBook, one display)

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
| A real Option + Space through System Events | ✓ from the closed pill: the panel opens, the app takes focus and the cursor is in the task box; Escape closes it |

### macOS, documented for later (not performed)

- An external display as the primary display, and plugging or unplugging one while running: the pill should move with it and be 32 px tall.
- A full-screen app: the pill should be hidden; switching back to a desktop Space should show it.
- Quitting from the Dock menu and with Cmd+Q.
- The real "Reduce motion" system setting (only emulated so far).
- A packaged, signed and notarised build (no packaging exists yet).

## Known issues and platform limits

### Windows: designed for, never run

These are **known issues**, not features. None is fixed yet.

1. **No way to quit.** The window is frameless, of type `toolbar` (no taskbar button), and there is no tray icon, so a user can only close it from Task Manager. A quit path (probably a tray icon) needs its own task.
   - **Alt + Space is a Windows system shortcut** (the window menu). Registering it globally takes that over in every app; it should probably be a different default on Windows.
2. **Full-screen hiding and virtual desktops do nothing on Windows.** `setVisibleOnAllWorkspaces` and `visibleOnFullScreen` are macOS features, so the pill will likely cover full-screen videos, presentations and F11 browsers.
3. **Always-on-top level.** `"status"` is a macOS level; on Windows every level above normal is plain topmost. Its order against the taskbar is untested.
4. **Placement.** The pill sits at the top of `display.bounds`, not the work area, so a taskbar at the top of the screen (Windows 10) may overlap it.
5. **Transparency and DPI.** Corner transparency, scaling at 100–175 %, scale changes while running and mixed-DPI monitors are untested.
6. **Smoke test on Windows.** Its traversal check looks for `root:` (a Unix `/etc/passwd` marker), which proves nothing on Windows. A Windows run should check for `[fonts]` from `win.ini` instead. The resolver's Windows rules are unit-tested.
7. **Dev script.** Ctrl+C may end the `bunx` wrapper but leave `next dev` running on port 3000.
8. **Install.** Confirm `bun install` and the first `bunx electron` download the binary, and that `build:electron`'s quoted `'[name].cjs'` produces `main.cjs`.

### Everywhere

- **Option + Space is taken from every app** while Playful AI runs (on a Mac it normally types a non-breaking space). It is not changeable yet.
- Asking for a task gets an honest "I can’t do tasks yet" reply; tasks are not stored or sent anywhere.
- The status dot tells its states apart by colour alone. A screen-reader line carries the status as text; a visible non-colour cue should come with the ears' real functions.
- The pill has no controls yet, so there is nothing to click and no keyboard focus.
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
| No `transpilePackages` | The renderer imports only types from `@desktop-agent/shared`. |
| The panel opens on hover and with Option + Space | The user asked for it on 2026-12-05 (an earlier panel had been removed as "too much"); it stays short, and closing is easy (leave, Escape). |
| The voice shortcut is fixed for now | The user chose to make it changeable together with voice control. |
| The smoke test uses its own `--user-data-dir` | A running copy's single-instance lock and data are left alone. |
