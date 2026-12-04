import path from "node:path";

/**
 * Maps an `app://` URL pathname to a file inside `rootDir` (the Next static export).
 * Pure: no disk access, so it is safe to unit test. Anything that would land outside
 * `rootDir` (traversal, bad encoding, null bytes) resolves to `rootDir/404.html`.
 */
export function resolveAppPath(urlPathname: string, rootDir: string): string {
  const root = path.resolve(rootDir);
  const notFound = path.join(root, "404.html");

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
