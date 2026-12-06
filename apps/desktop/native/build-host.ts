/**
 * Builds reze-host with the system Swift compiler (no Xcode project, no third-party code): the shipped binary and
 * the test binary (with the debug.* hooks). `bun run build:host`; the benchmark and tests build when stale.
 */
import { mkdirSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const NATIVE_DIR = import.meta.dir;
const SRC = path.join(NATIVE_DIR, "reze-host");
const OUT = path.join(NATIVE_DIR, "bin");
export const HOST_BIN = path.join(OUT, `reze-host-darwin-${process.arch}`);
export const HOST_TEST_BIN = path.join(OUT, `reze-host-test-darwin-${process.arch}`);
/** A harmless window for the Accessibility action tests (never takes focus). */
export const AX_TARGET_BIN = path.join(OUT, `ax-target-fixture-${process.arch}`);

const sources = () => readdirSync(SRC).filter((f) => f.endsWith(".swift")).map((f) => path.join(SRC, f));
const fixtures = () => readdirSync(path.join(NATIVE_DIR, "fixtures")).map((f) => path.join(NATIVE_DIR, "fixtures", f));
const newest = () => Math.max(...[...sources(), ...fixtures()].map((f) => statSync(f).mtimeMs), statSync(import.meta.path).mtimeMs);
const stale = (bin: string) => {
  try {
    return statSync(bin).mtimeMs < newest();
  } catch {
    return true;
  }
};

async function compile(out: string, extra: string[], files = sources()) {
  const target = process.arch === "arm64" ? "arm64-apple-macos13.0" : "x86_64-apple-macos13.0";
  const proc = Bun.spawn(["swiftc", "-O", "-swift-version", "5", "-target", target, ...extra, "-o", out, ...files], { stdout: "pipe", stderr: "pipe" });
  const [code, err] = [await proc.exited, await new Response(proc.stderr).text()];
  if (code !== 0) throw new Error(`swiftc failed for ${path.basename(out)}:\n${err}`);
}

/** Builds whichever binary is missing or older than its sources. */
export async function buildHost({ force = false } = {}): Promise<void> {
  if (process.platform !== "darwin") return;
  mkdirSync(OUT, { recursive: true });
  if (force || stale(HOST_BIN)) await compile(HOST_BIN, []);
  if (force || stale(HOST_TEST_BIN)) await compile(HOST_TEST_BIN, ["-D", "REZE_TEST"]);
  if (force || stale(AX_TARGET_BIN)) await compile(AX_TARGET_BIN, [], [path.join(NATIVE_DIR, "fixtures", "ax-target.swift")]);
}

if (import.meta.main) {
  const t = performance.now();
  await buildHost({ force: process.argv.includes("--force") });
  console.log(`reze-host built in ${((performance.now() - t) / 1000).toFixed(1)} s → ${path.relative(process.cwd(), OUT)}`);
}
