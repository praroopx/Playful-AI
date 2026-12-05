import { expect, test } from "bun:test";
import { z } from "zod";
import { BrainStatusSchema } from "./index";

test("importing the shared schemas turns Zod's JIT off, so it never probes with new Function (blocked by the renderer's CSP)", () => {
  expect(BrainStatusSchema).toBeDefined();
  expect(z.config().jitless).toBe(true);
});
