import { describe, expect, test } from "bun:test";
import { getDesktopApi } from "./desktop-api";
import { fakeDesktopApi } from "./fake-desktop-api";

const fakeApi = fakeDesktopApi();

describe("getDesktopApi", () => {
  test("returns the bridge when the preload exposed one", () => {
    expect(getDesktopApi({ api: fakeApi })).toBe(fakeApi);
  });

  test("returns null in a plain browser with no bridge", () => {
    expect(getDesktopApi({})).toBeNull();
  });

  test("returns null during prerender, when there is no window", () => {
    expect(getDesktopApi(undefined)).toBeNull();
  });
});
