import { describe, expect, test } from "bun:test";
import path from "node:path";
import { notFoundPath, resolveAppPath } from "./resolve-app-path";

const root = path.resolve("/tmp/out");
const at = (...parts: string[]) => path.join(root, ...parts);

describe("notFoundPath", () => {
  test("is 404.html at the export root, the same path resolveAppPath falls back to", () => {
    expect(notFoundPath(root)).toBe(at("404.html"));
    expect(resolveAppPath("/../etc/passwd", root)).toBe(notFoundPath(root));
  });
});

describe("resolveAppPath", () => {
  test("'/' serves the root index.html", () => {
    expect(resolveAppPath("/", root)).toBe(at("index.html"));
  });

  test("a trailing-slash route serves its index.html", () => {
    expect(resolveAppPath("/settings/", root)).toBe(at("settings", "index.html"));
  });

  test("a route without an extension serves its index.html", () => {
    expect(resolveAppPath("/settings", root)).toBe(at("settings", "index.html"));
  });

  test("a file with an extension is served as-is", () => {
    expect(resolveAppPath("/_next/static/a.js", root)).toBe(at("_next", "static", "a.js"));
  });

  test("'..' escaping the root falls back to 404.html", () => {
    expect(resolveAppPath("/../etc/passwd", root)).toBe(at("404.html"));
  });

  test("percent-encoded '..' escaping the root falls back to 404.html", () => {
    expect(resolveAppPath("/%2e%2e/%2e%2e/etc/passwd", root)).toBe(at("404.html"));
  });

  test("malformed percent-encoding falls back to 404.html instead of throwing", () => {
    expect(resolveAppPath("/%E0%A4%A", root)).toBe(at("404.html"));
  });

  test("a null byte falls back to 404.html", () => {
    expect(resolveAppPath("/a%00.js", root)).toBe(at("404.html"));
  });

  test("'..' that stays inside the root is allowed", () => {
    expect(resolveAppPath("/settings/../index.html", root)).toBe(at("index.html"));
  });
});

// Windows rules, tested on any OS through node:path's win32 implementation.
describe("resolveAppPath with Windows paths", () => {
  const winRoot = "C:\\app\\out";
  const win = (p: string) => resolveAppPath(p, winRoot, path.win32);
  const winNotFound = "C:\\app\\out\\404.html";

  test("routes and assets resolve inside the export with backslashes", () => {
    expect(win("/settings/")).toBe("C:\\app\\out\\settings\\index.html");
    expect(win("/_next/static/a.js")).toBe("C:\\app\\out\\_next\\static\\a.js");
  });

  test("backslash traversal falls back to 404.html", () => {
    expect(win("/..%5c..%5cWindows%5cwin.ini")).toBe(winNotFound);
    expect(win("/%2e%2e%5c%2e%2e%5cWindows%5cwin.ini")).toBe(winNotFound);
  });

  test("a drive-letter path falls back to 404.html", () => {
    expect(win("/C:/Windows/win.ini")).toBe(winNotFound);
    expect(win("/C:%5cWindows%5cwin.ini")).toBe(winNotFound);
  });

  test("a UNC-looking path stays a plain path inside the export, never a network share", () => {
    expect(win("//server/share/x.js")).toBe("C:\\app\\out\\server\\share\\x.js");
    expect(win("/%5c%5cserver%5cshare%5cx.js")).toBe("C:\\app\\out\\server\\share\\x.js");
  });
});
