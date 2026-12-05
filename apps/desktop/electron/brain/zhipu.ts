import { FALLBACK_MODEL } from "@desktop-agent/shared";
import type { Brain } from "./brain";
import { createChatBrain, type GroqBrainOptions } from "./groq";

/** Fixed host (Z.ai, Zhipu's international API; data processed in Singapore per its API terms). */
const ZHIPU_URL = "https://api.z.ai/api/paas/v4/chat/completions";

/**
 * The backup brain: Zhipu's GLM-4.7-Flash, listed as free on docs.z.ai (2026-12-05). Thinking is switched off
 * (its reasoning would only add latency; it arrives as `reasoning_content`, which is never read).
 */
export function createZhipuBrain({ model = FALLBACK_MODEL, url = ZHIPU_URL, ...rest }: GroqBrainOptions): Brain {
  return createChatBrain({ ...rest, name: "GLM", url, model, body: { thinking: { type: "disabled" }, max_tokens: 1024 } });
}
