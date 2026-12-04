import { describe, expect, test } from "bun:test";
import path from "node:path";
import { resolveAppPath } from "./resolve-app-path";

const root = path.resolve("/tmp/out");
const at = (...parts: string[]) => path.join(root, ...parts);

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
