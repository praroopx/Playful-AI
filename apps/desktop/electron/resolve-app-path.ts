import nodePath from "node:path";

/** The path functions the resolver uses; tests pass `path.win32` to check Windows rules on any OS. */
type PathApi = Pick<typeof nodePath, "resolve" | "join" | "relative" | "extname" | "isAbsolute" | "sep">;

/** Next's exported 404 page; the protocol handler serves it with status 404. */
export function notFoundPath(rootDir: string, path: PathApi = nodePath): string {
  return path.join(path.resolve(rootDir), "404.html");
}

/**
 * Maps an `app://` URL pathname to a file inside `rootDir` (the Next static export).
 * Pure: no disk access, so it is safe to unit test. Anything that would land outside
 * `rootDir` (traversal, bad encoding, null bytes, a drive letter) resolves to `rootDir/404.html`.
 */
export function resolveAppPath(urlPathname: string, rootDir: string, path: PathApi = nodePath): string {
  const root = path.resolve(rootDir);
  const notFound = notFoundPath(root, path);

  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return notFound;
  }
  if (decoded.includes("\0")) return notFound;

  // "." prefix keeps a leading "/" from being treated as the filesystem root.
  let target = path.resolve(root, `.${decoded}`);
  // Next's `trailingSlash: true` exports every route as `<route>/index.html`.
  if (decoded.endsWith("/") || path.extname(target) === "") {
    target = path.join(target, "index.html");
  }

  const relative = path.relative(root, target);
  const outside =
    relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  return outside ? notFound : target;
}
