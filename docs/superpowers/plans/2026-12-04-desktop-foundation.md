# Desktop Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Status (2026-12-05):** Tasks 1-6 are done (Task 6 awaiting review). The task text below was corrected to match what was built; the "Execution rulings" at the end record each deviation and why.

**Goal:** A Bun monorepo where `bun run dev` opens a secure Electron window showing the Next.js UI, and `bun run build && bun run start` runs the same UI from a static export, with lint, typecheck and tests passing.

**Architecture:** Next.js is the renderer only, built with `output: 'export'` into `apps/desktop/out`. Electron's main process serves that folder over a custom `app://` protocol in production and loads `http://localhost:3000` in development. The renderer talks to main only through one typed `window.api` bridge in a sandboxed preload; channel names and Zod schemas live in `packages/shared`.

**Tech Stack:** Bun 1.4.5, Next.js 16.5.0, React 19.3, Electron 45.6.1, TypeScript 6.0.3 (pinned, see constraints), Tailwind CSS 4.3.5 via `@tailwindcss/postcss`, ESLint 9.39 (pinned, see rulings) + `eslint-config-next` 16.5, Zod 4.6.

**Spec:** the user's goal list in chat on 2026-12-04 (audit, monorepo, Next/TS/Tailwind/ESLint, secure Electron, docs, verify) plus the agreed changes: Next static export, only `packages/shared` now, no Zustand/packaging yet.

## Global Constraints

- Bun only. Never npm, npx, pnpm or yarn. Use `bunx` for one-off binaries.
- **No git commits or pushes.** Every "checkpoint" step means: show `git status --short` and stop for review.
- No AI, voice, computer automation, Neon or Prisma code.
- TypeScript pinned to `~6.0.3`: `typescript-eslint` 8.74 peer range is `>=4.8.4 <6.1.0`; 7.0.2 (installed now) breaks linting. `bun check` stays the fast checker.
- Electron `webPreferences` must be exactly: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, `preload` set.
- Preload is bundled as CommonJS: sandboxed preloads cannot load ES modules.
- Windows-safe: use `node:path` for every path, no shell commands in code, quit on `window-all-closed` except when `process.platform === 'darwin'`.
- Package scope: `@desktop-agent/*`. Renderer stays in `apps/desktop/app` (where Next already is).

## Review Focus

1. `app://` URL with `..` or `%2e%2e` segments must never read a file outside `out/` → tested in Task 3 (`resolveAppPath`).
2. Renderer sends a malformed IPC payload → main rejects it with a Zod error, never calls the handler → tested in Task 2 (`parseInput`).
3. Page tries `window.open` or navigates to an external URL → blocked → checked manually in Task 4 step 6.
4. Deep link such as `app://desktop/settings/` (trailing slash) → serves `settings/index.html`; unknown path → `404.html` → tested in Task 3.
5. Fresh clone: `bun install` must download the Electron binary (Bun blocks postinstall scripts by default) → `trustedDependencies` in Task 1, checked by `bunx electron --version`.

---

## File Structure

```
package.json                     root: workspaces, scripts that delegate with --filter
tsconfig.base.json               shared strict compiler options (from current root tsconfig)
tsconfig.json                    root: extends base, used by `bun check` for packages/
README.md                        rewritten: what it is, setup, commands
docs/architecture.md             decisions and why
packages/shared/
  package.json                   @desktop-agent/shared, exports ./src/index.ts (no build step)
  src/index.ts                   re-exports
  src/ipc.ts                     channel names, Zod schemas, DesktopApi type, parseInput()
  src/ipc.test.ts
apps/desktop/
  package.json                   @desktop-agent/desktop, main: dist-electron/main.cjs
  next.config.ts                 output export, trailingSlash, images.unoptimized, agentRules/agentUpgrade/devIndicators off
  postcss.config.mjs             @tailwindcss/postcss
  eslint.config.mjs              next core-web-vitals + typescript
  (ignore rules live in the root .gitignore: .next, out, dist-electron, next-env.d.ts)
  app/globals.css                @import "tailwindcss"
  app/layout.tsx                 imports globals.css (modify)
  app/page.tsx                   renders the notch pill (components/notch/*)
  types/window.d.ts              declares window.api?: DesktopApi
  electron/main.ts               app lifecycle, window creation, dev vs prod URL
  electron/window.ts             secure BrowserWindow factory + navigation guards
  electron/protocol.ts           app:// scheme registration and handler
  electron/resolve-app-path.ts   pure path resolver (testable)
  electron/resolve-app-path.test.ts
  electron/ipc.ts                registers handlers, checks sender + input
  electron/preload.ts            contextBridge exposes window.api
  scripts/dev.ts                 starts next dev, waits for :3000, builds electron, launches it
Delete: index.ts, apps/desktop/index.ts, apps/desktop/README.md, and the "module" field in both package.json files
docs/Features.md                 feature checklist (exists); Task 6 ticks finished Foundation items
```

---

### Task 1: Monorepo baseline and toolchain fixes

**Files:**
- Modify: `package.json`, `tsconfig.json`, `apps/desktop/package.json`, `.gitignore` (root)
- Create: `tsconfig.base.json`
- Delete: `index.ts`, `apps/desktop/index.ts`, `apps/desktop/README.md`

**Interfaces:**
- Produces: root scripts `dev`, `build`, `start`, `lint`, `typecheck`, `test`; package name `@desktop-agent/desktop`.

- [ ] **Step 1: Root `package.json`** — remove `module` and the `typescript ^7` peerDependency; add devDependency `typescript: ~6.0.3`; add `"trustedDependencies": ["electron"]`; scripts:
  - `"dev": "bun run --filter @desktop-agent/desktop dev"`
  - `"build"`, `"start"`, `"lint"` the same pattern
  - `"typecheck": "bun check"`, `"test": "bun test"`
- [ ] **Step 2: `tsconfig.base.json`** — move the current root `compilerOptions` there unchanged; root `tsconfig.json` becomes `{ "extends": "./tsconfig.base.json", "include": ["packages/**/*.ts"] }`.
- [ ] **Step 3: `apps/desktop/package.json`** — name `@desktop-agent/desktop`, drop `module` and the TS 7 peer/dev entries (TS comes from root), add `"main": "dist-electron/main.cjs"`, add deps `@desktop-agent/shared: workspace:*`, `zod`, devDeps `electron@45.6.1`, `tailwindcss`, `@tailwindcss/postcss`. Scripts: `dev: bun scripts/dev.ts`, `build:renderer: next build`, `build:electron: bun build electron/main.ts electron/preload.ts --outdir dist-electron --target node --format cjs --external electron --entry-naming [name].cjs`, `build: bun run build:renderer && bun run build:electron`, `start: electron .`, `lint: eslint .`.
- [ ] **Step 4: `.gitignore`** (root) — append `.next`, `dist-electron`, `next-env.d.ts` (`out` already there).
- [ ] **Step 5: Delete** the three stub/boilerplate files listed above.
- [ ] **Step 6: Install** — Run: `bun install`. Expected: no errors; `bunx electron --version` prints `v45.6.1`; `bunx tsc --version` prints `Version 6.0.3`.
- [ ] **Step 7: Checkpoint** — show `git status --short`, wait for review.

### Task 2: `packages/shared` — typed IPC contract

**Files:**
- Create: `packages/shared/package.json`, `packages/shared/src/index.ts`, `packages/shared/src/ipc.ts`, `packages/shared/src/ipc.test.ts`

**Interfaces:**
- Produces (from `@desktop-agent/shared`):
  - `IPC_CHANNELS = { getAppInfo: 'app:get-info' } as const`
  - `AppInfoSchema = z.object({ name: z.string(), version: z.string(), platform: z.enum(['darwin','win32','linux']), electron: z.string() })`; `type AppInfo = z.infer<typeof AppInfoSchema>`
  - `type DesktopApi = { getAppInfo(): Promise<AppInfo> }`
  - `parseInput<T>(schema: z.ZodType<T>, value: unknown): T` — throws `Error` with message starting `Invalid IPC input:` on failure.

- [ ] **Step 1: Write failing tests** in `ipc.test.ts`:
  - `parseInput(z.object({ n: z.number() }), { n: 1 })` returns `{ n: 1 }`
  - `parseInput(z.object({ n: z.number() }), { n: 'x' })` throws `/^Invalid IPC input:/`
  - `AppInfoSchema.safeParse({ name:'a', version:'1', platform:'beos', electron:'45' }).success` is `false`
- [ ] **Step 2: Run** `bun test packages/shared` — Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `ipc.ts` and `index.ts`; `package.json` with `"name": "@desktop-agent/shared"`, `"exports": { ".": "./src/index.ts" }`, dep `zod`.
- [ ] **Step 4: Run** `bun test packages/shared` — Expected: 3 pass. Then `bun check` — Expected: no type errors.
- [ ] **Step 5: Checkpoint.**

### Task 3: `app://` protocol path resolver

**Files:**
- Create: `apps/desktop/electron/resolve-app-path.ts`, `apps/desktop/electron/resolve-app-path.test.ts`

**Interfaces:**
- Produces: `resolveAppPath(urlPathname: string, rootDir: string): string` — absolute file path inside `rootDir`. Rules: decode URI; `/` or a path ending in `/` → `<dir>/index.html`; path without extension → `<path>/index.html` (matches `trailingSlash: true`); result outside `rootDir` → `<rootDir>/404.html`. Uses `path.resolve` + `path.relative` check (works on Windows separators).

- [ ] **Step 1: Write failing tests** (rootDir = `path.resolve('/tmp/out')`):
  - `'/'` → `<root>/index.html`
  - `'/settings/'` → `<root>/settings/index.html`
  - `'/settings'` → `<root>/settings/index.html`
  - `'/_next/static/a.js'` → `<root>/_next/static/a.js`
  - `'/../etc/passwd'` → `<root>/404.html`
  - `'/%2e%2e/%2e%2e/etc/passwd'` → `<root>/404.html`
- [ ] **Step 2: Run** `bun test apps/desktop/electron` — Expected: FAIL.
- [ ] **Step 3: Implement** `resolveAppPath`.
- [ ] **Step 4: Run** `bun test apps/desktop/electron` — Expected: 6 pass (10 after later additions: 3 safety cases and notFoundPath).
- [ ] **Step 5: Checkpoint.**

### Task 4: Secure Electron shell (main, window, protocol, IPC, preload)

**Files:**
- Create: `apps/desktop/electron/main.ts`, `window.ts`, `protocol.ts`, `ipc.ts`, `preload.ts`, `apps/desktop/scripts/dev.ts`

**Interfaces:**
- Consumes: `IPC_CHANNELS`, `AppInfo`, `DesktopApi`, `parseInput` (Task 2); `resolveAppPath` (Task 3).
- Produces:
  - `registerAppScheme(): void` (call before `app.whenReady`; `protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])`)
  - `handleAppProtocol(outDir: string): void` (`protocol.handle('app', req => net.fetch(pathToFileURL(resolveAppPath(new URL(req.url).pathname, outDir)).toString()))`)
  - `createNotchWindow(startUrl: string, preloadPath: string): BrowserWindow` (built in Task 5; originally `createMainWindow`)
  - `registerIpcHandlers(allowedOrigin: string): void`
  - Production URL `app://desktop/`; dev URL `http://localhost:3000` (dev chosen when `!app.isPackaged && process.env.ELECTRON_DEV === '1'`).
  - `window.api: DesktopApi` exposed via `contextBridge.exposeInMainWorld('api', …)`.

- [ ] **Step 1: `window.ts`** — `createNotchWindow` with the exact webPreferences from Global Constraints: a frameless, transparent 260 × menu-bar-height pill at the top centre (`notchBounds`), shown with `showInactive()` on `ready-to-show` (Task 5 replaced the original 1200×800 window); `webContents.setWindowOpenHandler(() => ({ action: 'deny' }))`; `will-navigate` → `preventDefault()` unless the target origin equals the loaded URL's origin. In production every `app://` response carries `CONTENT_SECURITY_POLICY` from `security.ts`, set in `protocol.ts`; `script-src` needs `'unsafe-inline'` for the static export, never `'unsafe-eval'` (dev has no CSP because Next HMR needs eval). Log `renderer loaded: <url>` on `did-finish-load`.
- [ ] **Step 2: `protocol.ts`** — the two functions above.
- [ ] **Step 3: `ipc.ts`** — `ipcMain.handle(IPC_CHANNELS.getAppInfo, (event) => …)`: reject unless `new URL(event.senderFrame.url).origin === allowedOrigin`; return `AppInfoSchema.parse({ name: app.getName(), version: app.getVersion(), platform: process.platform, electron: process.versions.electron })`. Future handlers with input call `parseInput` first.
- [ ] **Step 4: `preload.ts`** — expose `{ getAppInfo: () => ipcRenderer.invoke(IPC_CHANNELS.getAppInfo) }` typed as `DesktopApi`. Nothing else (no raw `ipcRenderer`).
- [ ] **Step 5: `main.ts`** — `app.enableSandbox()`, `registerAppScheme()`, single-instance lock, on ready: `handleAppProtocol(path.join(app.getAppPath(), 'out'))` (prod only), `registerIpcHandlers(origin)`, `createNotchWindow(startUrl, preloadPath)`; reposition on display changes; macOS `activate` re-creates the window; `window-all-closed` quits except darwin.
- [ ] **Step 6: `scripts/dev.ts`** — `Bun.spawn` `next dev`; poll `fetch('http://localhost:3000')` every 300 ms up to 60 s; run `bun run build:electron`; spawn `electron .` with `ELECTRON_DEV=1`; when Electron exits, kill Next. Inherit stdio.
- [ ] **Step 7: Verify build** — Run: `bun run build:electron`. Expected: `dist-electron/main.cjs` and `dist-electron/preload.cjs` exist.
- [ ] **Step 8: Checkpoint.**

### Task 5: Next.js renderer — static export, Tailwind, ESLint, bridge on screen

**Files:**
- Create: `apps/desktop/next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `app/globals.css`, `types/window.d.ts`
- Modify: `apps/desktop/app/layout.tsx`, `apps/desktop/app/page.tsx`, `apps/desktop/tsconfig.json` (exclude `dist-electron`, `out`)

**Interfaces:**
- Consumes: `DesktopApi`, `AppInfo` (Task 2); `window.api` (Task 4).

- [ ] **Step 1: `next.config.ts`** — `{ output: 'export', trailingSlash: true, images: { unoptimized: true }, agentRules: false, experimental: { agentUpgrade: false }, devIndicators: false }` (`transpilePackages` dropped: the renderer imports only types).
- [ ] **Step 2: Tailwind** — `postcss.config.mjs` with `{ plugins: { '@tailwindcss/postcss': {} } }`; `globals.css` = `@import "tailwindcss";`; import it in `layout.tsx`.
- [ ] **Step 3: ESLint** — `eslint.config.mjs` exactly the `nextVitals + nextTs` example from `node_modules/next/dist/docs/app/api-reference/config/eslint.md`, with `dist-electron/**` added to `globalIgnores`.
- [ ] **Step 4: `page.tsx`** — renders the notch pill (`components/notch`): eyes in the left ear, a status dot in the right ear driven by `window.api?.getAppInfo()` through `getDesktopApi` and `loadAppInfo`; outside Electron the dot is grey ("Desktop app only"). Design pinned by the user; see `apps/desktop/DESIGN.md`.
- [ ] **Step 5: Verify** — Run in order, each must pass:
  - `bun run lint` → 0 problems
  - `bun run typecheck` and `cd apps/desktop && bunx tsc --noEmit` → no errors
  - `bun run build` → `apps/desktop/out/index.html` and `out/404.html` exist
- [ ] **Step 6: Run both modes** —
  - `bun run dev` → the pill appears on the notch with a green dot; terminal shows `renderer loaded: http://localhost:3000/`
  - `bun run smoke` → builds, launches the production app over `app://desktop/` and passes all 17 checks (window.open, require, eval, CSP, 404s and the rest)
- [ ] **Step 7: Checkpoint.**

### Task 6: Documentation

**Files:**
- Modify: `README.md`
- Create: `docs/architecture.md`

- [ ] **Step 1: `README.md`** — one paragraph on what the project is; prerequisites (Bun 1.4.5+, macOS or Windows); commands table: `bun install`, `bun run dev`, `bun run build`, `bun run start`, `bun run lint`, `bun run typecheck`, `bun test`; folder map (apps/desktop, packages/shared).
- [ ] **Step 2: `docs/architecture.md`** — one short section per decision, each with "why": static export + `app://` (vs Next server, vs `file://`); security settings and the `window.api` bridge; CJS preload; Zod at the IPC boundary; TS 6.0 pin and when to lift it (typescript-eslint supports 7); packages added only when they have code (list the planned ones); Windows-readiness rules.
- [ ] **Step 3: Features checklist** — link `docs/Features.md` from `README.md`; tick each "0. Foundation" item in `docs/Features.md` that passed its check in Tasks 1–5, and update the `Progress:` count (`grep -c '^- \[x\]' docs/Features.md`).
- [ ] **Step 4: Final verification** — `bun test`, `bun run lint`, `bun run typecheck`, `bun run build` all pass; `git status --short` shown. No commit.

---

## Not in this plan (deliberately)

Zustand, electron-builder packaging and code signing, auto-update, the agent-core / computer-use / database / models / memory packages, Prisma/Neon, any AI or voice code. `apps/desktop/AGENTS.md`, `apps/desktop/CLAUDE.md`, `apps/desktop/.gitignore` and the empty `bunfig.toml` were removed in a repo cleanup; the root `CLAUDE.md` and root `.gitignore` cover them.

## Execution rulings

- **Task 1:** `@desktop-agent/shared: workspace:*` not added yet: the package does not exist until Task 2 and `bun install` would fail. **Task 2 adds it** to `apps/desktop/package.json` and gives `packages/shared` its own `"typecheck": "bun check"` script.
- **Task 1:** desktop scripts kept as `next dev` / `next build` / `next start` so the app keeps running. **Task 4 switches** `dev`, `build`, `start` and adds `build:renderer`, `build:electron` exactly as written in Task 1 Step 3.
- **Task 1:** root `typecheck` is `bun run --filter '*' typecheck` (each workspace runs its own `bun check`), because the root tsconfig only covers `packages/`, which was empty.
- **Task 1:** removed a stale `apps/desktop/node_modules/typescript` link to 7.0.2 that `bun install` left behind; the app now resolves 6.0.3.
- **Task 2:** added `packages/shared/tsconfig.json` (extends `tsconfig.base.json`, includes `src/**/*.ts`) so `bun check` inside the package finds its files. `package.json` was created before the first test run, so the RED run failed on the missing `./ipc` module rather than on the missing `zod` package.
- **Task 3:** added `"types": ["bun", "node"]` to `apps/desktop/tsconfig.json`. TypeScript 6 no longer loads `@types/*` automatically, so `bun:test` in the new test file broke `bun check` and `next build`. Excluding tests instead would have left them untype-checked. Added 3 tests beyond the plan's 6 (malformed encoding, null byte, `..` staying inside root), approved by the user.
- **Cleanup (between Tasks 3 and 4, side session):** deleted `apps/desktop/CLAUDE.md`, `apps/desktop/AGENTS.md`, `apps/desktop/.gitignore` and the empty `bunfig.toml`. The desktop ignore rules moved to the root `.gitignore`; every plan reference to `apps/desktop/.gitignore` now means the root `.gitignore`. No code changed.
- **Design standard (user, 2026-12-04):** all UI work uses the Impeccable skill (installed globally with its design hook). Task 5 starts with `/impeccable init` (writes `PRODUCT.md`) before touching `page.tsx`/`layout.tsx`, and ends with `/impeccable critique` and `/impeccable audit` on the home screen; hook findings are blockers. Task 4 has no UI, so it is unaffected.
- **Task 4:** added `electron/security.ts` (pure `getStartUrl`, `originOf`, `isAllowedOrigin`, `CONTENT_SECURITY_POLICY`) with 13 tests. `originOf` is hand-built because Node's `URL.origin` is `"null"` for custom schemes, which would make every `app://` page look the same.
- **Task 4:** CSP is set on each `app://` response in `protocol.ts`, not via `session.webRequest`; `script-src` includes `'unsafe-inline'` because Next's static export boots from inline scripts. Session denies all permissions; `<webview>` and `will-redirect` to other origins are blocked.
- **Task 4:** `IPC_CHANNELS` moved to `packages/shared/src/channels.ts` (exported as `@desktop-agent/shared/channels`, re-exported from the main entry) so the sandboxed preload doesn't bundle zod: preload went from 158 KB to 317 bytes.
- **Task 4 bug found in live check:** `window.api` was undefined because Bun's bundler replaces `__dirname` with the *source* folder at build time. Preload path now comes from `app.getAppPath()` + `dist-electron/preload.cjs`; build check: `grep -c /Users/ dist-electron/*.cjs` must be 0.
- **Task 4:** added `"version": "0.1.0"` and `"productName": "Desktop Agent"` (renamed to "Playful AI" in Task 5) to `apps/desktop/package.json`; without a version `app.getVersion()` returned Electron's own version.
- **Task 4:** `createMainWindow(startUrl, preloadPath)` takes the preload path as a second argument.
- **Task 5 must add `agentRules: false` to `next.config.ts`:** `next dev` regenerates `apps/desktop/AGENTS.md` on every start (removed again after Task 4's dev run).
- **Task 5:** ESLint pinned to `^9.39.5`: `eslint-plugin-react` 7.37, `eslint-plugin-import` 2.32 and `eslint-plugin-jsx-a11y` 6.10 only support ESLint ≤ 9.
- **Task 5:** `next.config.ts` sets both `agentRules: false` and `experimental.agentUpgrade: false` (each writes its own AGENTS.md block), plus `devIndicators: false` (the dev badge would sit inside the pill). Verified: `next dev` no longer creates AGENTS.md.
- **Task 5:** `transpilePackages` skipped: the renderer imports only types from `@desktop-agent/shared`.
- **Task 5 (user direction):** the renderer is a notch pill, not a window: eyes in the left ear, a status dot in the right ear, hidden over full-screen apps, Dock icon kept. A hover/click expanding panel was built, then removed at the user's request ("Remove all this"); its IPC channel, state machine and tests were deleted with it.
- **Task 5:** production 404s: `notFoundPath()` shared by `resolveAppPath` and `protocol.ts`; traversal and unknown routes now return Next's 404.html with status 404 (was plain text, or 404.html with 200).
- **Task 5 finding:** DevTools `Runtime.evaluate` lifts the CSP eval block by default (`allowUnsafeEvalBlockedByCSP: true`); the smoke test sets it to false. With that, `eval` throws `EvalError` on app://, so the CSP works as written and no extra flag is needed.
- **Task 5:** `bun run smoke` (root and desktop) builds, launches the production app with a throwaway `--user-data-dir` and a local debug port, and runs 17 checks.
- **Task 5, not done:** Impeccable finish reviewer and DESIGN.md (user asked to prioritise functionality over design rounds); the dot shows status by colour only (P2).
- **Task 6:** `.claude/launch.json` (npm on :3000, created 2026-12-05 01:49) and `.env.example` (`GROQ_API_KEY=`, created 2026-12-04 22:57) were inspected: nothing referenced them and neither held a secret, but no session transcript showed who created them, so the decision went to the user, who had both **deleted** after Task 6. Tests, typecheck, lint and the 17 smoke checks passed afterwards.
- **Task 6:** `apps/desktop/DESIGN.md` and `apps/desktop/.impeccable/design.json` were written by Impeccable's documenter from the shipped code (north star "The notch, alive"), then two wording errors were corrected in both.
- **Task 6:** `resolveAppPath` and `notFoundPath` take an optional path implementation (default `node:path`) so the containment rules are unit-tested with `path.win32` on any OS. No Windows runtime behaviour changed.
- **Task 6:** reduced motion now also disables the eye transitions; the unused `--color-ink-soft` token was removed after confirming no references; the ear-width comment was corrected to about 37px.
- **Task 6:** the root `CLAUDE.md` got a short "This project" section at the top; its existing Bun guidance is unchanged.
