import { describe, expect, test } from "bun:test";
import { loadAppInfo } from "./app-info";
import { fakeDesktopApi, SAMPLE_APP_INFO as info } from "./fake-desktop-api";

describe("loadAppInfo", () => {
  test("is 'unavailable' without a bridge", async () => {
    expect(await loadAppInfo(null)).toEqual({ status: "unavailable" });
  });

  test("is 'ready' with the info the bridge returns", async () => {
    expect(await loadAppInfo(fakeDesktopApi())).toEqual({ status: "ready", info });
  });

  test("is 'error' with the message when the bridge rejects", async () => {
    const api = fakeDesktopApi({
      getAppInfo: async () => {
        throw new Error("Blocked IPC call from an untrusted sender");
      },
    });
    expect(await loadAppInfo(api)).toEqual({
      status: "error",
      message: "Blocked IPC call from an untrusted sender",
    });
  });

  test("is 'error' with a generic message when the rejection is not an Error", async () => {
    const api = fakeDesktopApi({ getAppInfo: () => Promise.reject("nope") });
    expect(await loadAppInfo(api)).toEqual({ status: "error", message: "Unknown error" });
  });
});
