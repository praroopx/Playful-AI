import { expect, test } from "bun:test";
import { FALLBACK_MODEL } from "@desktop-agent/shared";
import { createZhipuBrain } from "./zhipu";

test("the GLM backup calls Z.ai's fixed URL with thinking off and its own output field", async () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)) });
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "hmm", content: "Hi." } }] })}\n\ndata: [DONE]\n\n`);
  }) as unknown as typeof globalThis.fetch;
  const brain = createZhipuBrain({ key: () => "abc.def", fetch });
  const out: unknown[] = [];
  for await (const e of brain.stream("s", [], new AbortController().signal)) out.push(e);
  expect(out).toEqual([{ type: "text", delta: "Hi." }]); // reasoning_content is never passed on
  expect(calls[0].url).toBe("https://api.z.ai/api/paas/v4/chat/completions");
  expect(calls[0].body).toMatchObject({ model: FALLBACK_MODEL, stream: true, thinking: { type: "disabled" }, max_tokens: 1024, tool_choice: "auto" });
  expect(calls[0].body).not.toHaveProperty("include_reasoning");
});
