import { describe, expect, test } from "bun:test";
import { bridgeStatus } from "./format";
import { SAMPLE_APP_INFO } from "./fake-desktop-api";

describe("bridgeStatus", () => {
  test("ready reads as connected and live", () => {
    expect(bridgeStatus({ status: "ready", info: SAMPLE_APP_INFO })).toEqual({ label: "Connected", tone: "live" });
  });

  test("loading reads as checking", () => {
    expect(bridgeStatus({ status: "loading" })).toEqual({ label: "Checking", tone: "idle" });
  });

  test("a plain browser says where the live data is", () => {
    expect(bridgeStatus({ status: "unavailable" })).toEqual({ label: "Desktop app only", tone: "idle" });
  });

  test("an error says it failed", () => {
    expect(bridgeStatus({ status: "error", message: "x" })).toEqual({ label: "Not connected", tone: "fault" });
  });
});
