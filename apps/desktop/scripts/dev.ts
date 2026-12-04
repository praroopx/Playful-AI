/**
 * `bun run dev`: Next dev server on :3000, then Electron pointed at it.
 * Closing the window or pressing Ctrl+C stops both.
 */
import { $ } from "bun";
import path from "node:path";

const appDir = path.join(import.meta.dir, "..");
const DEV_URL = "http://localhost:3000";
const STARTUP_TIMEOUT_MS = 60_000;

const next = Bun.spawn(["bunx", "next", "dev", "--port", "3000"], {
  cwd: appDir,
  stdout: "inherit",
  stderr: "inherit",
});
const children: ReturnType<typeof Bun.spawn>[] = [next];

const shutdown = (code: number) => {
  for (const child of children) child.kill();
  process.exit(code);
};
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

async function waitForServer(): Promise<boolean> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (next.exitCode !== null) return false; // e.g. another `next dev` already runs in this folder
    try {
      await fetch(DEV_URL);
      return true;
    } catch {
      await Bun.sleep(300);
    }
  }
  return false;
}

if (!(await waitForServer())) {
  console.error(`Next dev server did not start on ${DEV_URL}. Stop any other dev server and retry.`);
  shutdown(1);
}

await $`bun run build:electron`.cwd(appDir);

const electron = Bun.spawn(["bunx", "electron", "."], {
  cwd: appDir,
  env: { ...process.env, ELECTRON_DEV: "1" },
  stdout: "inherit",
  stderr: "inherit",
});
children.push(electron);
shutdown(await electron.exited);
