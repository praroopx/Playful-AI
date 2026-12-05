/**
 * `bun run voice:models`: installs the pinned local voice models into <userData>/models, checking
 * every file's size and SHA-256 against voice-models.lock.json. Re-running skips verified files.
 *   --dir <path>   install into this models root instead of the app's userData
 *   --write-lock   (maintainers) rebuild the lock from the pinned Hugging Face trees, checking each
 *                  LFS file against the API's sha256, then install as usual
 */
import { mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import {
  MODEL_SPECS,
  defaultUserDataDir,
  lockedFiles,
  modelDir,
  modelsRoot,
  resolveUrl,
  sha256File,
  treeUrl,
  verifyFile,
  type LockedFile,
  type ModelId,
  type VoiceModelsLock,
} from "../electron/voice/models";

const LOCK_PATH = path.join(import.meta.dir, "..", "voice-models.lock.json");
const ids = Object.keys(MODEL_SPECS) as ModelId[];
const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

const args = process.argv.slice(2);
const dirFlag = args.indexOf("--dir");
const root =
  dirFlag >= 0 && args[dirFlag + 1]
    ? path.resolve(args[dirFlag + 1])
    : modelsRoot(defaultUserDataDir(process.platform, process.env, homedir()));

/** Streams one pinned file to <dest>.part, and only renames it into place once `verify` passes. */
async function download(id: ModelId, file: string, size: number, verify: (part: string) => Promise<boolean>) {
  const { repo, revision } = MODEL_SPECS[id];
  const dest = path.join(modelDir(root, id), file);
  const part = `${dest}.part`;
  mkdirSync(path.dirname(dest), { recursive: true });
  console.log(`  downloading ${id}/${file} (${mb(size)} MB)`);
  const res = await fetch(resolveUrl(repo, revision, file));
  if (!res.ok) throw new Error(`${id}/${file}: HTTP ${res.status} from Hugging Face`);
  await Bun.write(part, res);
  if (!(await verify(part))) {
    rmSync(part, { force: true });
    throw new Error(`${id}/${file}: size or SHA-256 does not match, deleted the download`);
  }
  renameSync(part, dest);
}

async function writeLock() {
  const lock: VoiceModelsLock = { schema: 1, models: {} as VoiceModelsLock["models"] };
  for (const id of ids) {
    const { repo, revision, licence, files } = MODEL_SPECS[id];
    const res = await fetch(treeUrl(repo, revision));
    if (!res.ok) throw new Error(`${id}: HTTP ${res.status} listing ${repo}@${revision}`);
    const tree = (await res.json()) as { type: string; path: string; size: number; lfs?: { oid: string } }[];
    const locked: LockedFile[] = [];
    for (const file of files) {
      const entry = tree.find((e) => e.type === "file" && e.path === file);
      if (!entry) throw new Error(`${id}: ${file} is not in ${repo}@${revision}`);
      const dest = path.join(modelDir(root, id), file);
      const ok = async (p: string) =>
        statSync(p, { throwIfNoEntry: false })?.size === entry.size && (!entry.lfs || (await sha256File(p)) === entry.lfs.oid);
      if (!(await ok(dest))) await download(id, file, entry.size, ok);
      locked.push({ path: file, size: entry.size, sha256: entry.lfs?.oid ?? (await sha256File(dest)) });
    }
    lock.models[id] = { repo, revision, licence, files: locked };
  }
  await Bun.write(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`);
  console.log(`wrote ${path.relative(process.cwd(), LOCK_PATH)}`);
}

async function install() {
  const lock = (await Bun.file(LOCK_PATH).json()) as VoiceModelsLock;
  const started = performance.now();
  let total = 0;
  for (const id of ids) {
    for (const file of lockedFiles(lock, id)) {
      total += file.size;
      const dest = path.join(modelDir(root, id), file.path);
      if (await verifyFile(dest, file)) continue;
      await download(id, file.path, file.size, (part) => verifyFile(part, file));
    }
  }
  const secs = ((performance.now() - started) / 1000).toFixed(1);
  console.log(`voice models ready in ${root} (${mb(total)} MB verified, ${secs}s)`);
}

try {
  console.log(`voice models -> ${root}`);
  if (args.includes("--write-lock")) await writeLock();
  await install();
} catch (err) {
  console.error(`voice:models failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
