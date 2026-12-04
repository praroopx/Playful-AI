import { describe, expect, test } from "bun:test";
import {
  CONTENT_SECURITY_POLICY,
  DEV_URL,
  PROD_URL,
  getStartUrl,
  isAllowedOrigin,
  originOf,
} from "./security";

describe("getStartUrl", () => {
  test("unpackaged with ELECTRON_DEV=1 loads the Next dev server", () => {
    expect(getStartUrl({ isPackaged: false, env: { ELECTRON_DEV: "1" } })).toBe(DEV_URL);
  });

  test("unpackaged without ELECTRON_DEV loads the app:// build", () => {
    expect(getStartUrl({ isPackaged: false, env: {} })).toBe(PROD_URL);
  });

  test("ELECTRON_DEV must be exactly '1'", () => {
    expect(getStartUrl({ isPackaged: false, env: { ELECTRON_DEV: "0" } })).toBe(PROD_URL);
  });

  test("a packaged app ignores ELECTRON_DEV and never loads localhost", () => {
    expect(getStartUrl({ isPackaged: true, env: { ELECTRON_DEV: "1" } })).toBe(PROD_URL);
  });
});

describe("originOf", () => {
  test("keeps scheme and host for custom app:// URLs", () => {
    expect(originOf("app://desktop/settings/index.html")).toBe("app://desktop");
  });
});

describe("isAllowedOrigin", () => {
  const dev = originOf(DEV_URL);
  const prod = originOf(PROD_URL);

  test("accepts a page on the dev server origin", () => {
    expect(isAllowedOrigin("http://localhost:3000/settings/", dev)).toBe(true);
  });

  test("accepts a page on the app:// origin", () => {
    expect(isAllowedOrigin("app://desktop/index.html", prod)).toBe(true);
  });

  test("rejects another port", () => {
    expect(isAllowedOrigin("http://localhost:4000/", dev)).toBe(false);
  });

  test("rejects another scheme on the same host and port", () => {
    expect(isAllowedOrigin("https://localhost:3000/", dev)).toBe(false);
  });

  test("rejects another app:// host", () => {
    expect(isAllowedOrigin("app://evil/index.html", prod)).toBe(false);
  });

  test("rejects about:blank and file:// pages", () => {
    expect(isAllowedOrigin("about:blank", prod)).toBe(false);
    expect(isAllowedOrigin("file:///etc/passwd", prod)).toBe(false);
  });

  test("rejects missing and malformed URLs", () => {
    expect(isAllowedOrigin(null, prod)).toBe(false);
    expect(isAllowedOrigin(undefined, prod)).toBe(false);
    expect(isAllowedOrigin("", prod)).toBe(false);
    expect(isAllowedOrigin("not a url", prod)).toBe(false);
  });
});

describe("CONTENT_SECURITY_POLICY", () => {
  test("locks everything to the app's own origin and never allows eval", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("connect-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("object-src 'none'");
    expect(CONTENT_SECURITY_POLICY).not.toContain("unsafe-eval");
  });
});
