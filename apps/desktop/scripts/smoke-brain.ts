/**
 * `bun run smoke:brain`: the real Groq brain, through the same code the app uses (no Electron). Needs
 * GROQ_API_KEY (Bun loads .env.local); skips without one. Sends two neutral test prompts, never the key.
 */
import { BrainKeySchema, keyProvider } from "@desktop-agent/shared";
import { createGroqBrain } from "../electron/brain/groq";
import { Conversation } from "../electron/brain/conversation";
import { createResponder } from "../electron/brain/responder";
import { createZhipuBrain } from "../electron/brain/zhipu";

const key = BrainKeySchema.safeParse(process.env.GROQ_API_KEY ?? "");
if (!key.success || keyProvider(key.data) !== "groq") {
  console.log("- skipped: no GROQ_API_KEY");
  process.exit(0);
}

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `  → ${JSON.stringify(detail)}`}`);
};
const actions: unknown[] = [];
const responder = createResponder({
  brain: createGroqBrain({ key: () => key.data }),
  conversation: new Conversation(),
  configured: () => true,
  speak: async (text) => ({ samples: new Float32Array(text.length), sampleRate: 24_000 }), // no Kokoro here
  onActions: (list) => actions.push(...list),
});

const time = async <T>(run: () => Promise<T>) => {
  const t0 = performance.now();
  const value = await run();
  return { value, ms: Math.round(performance.now() - t0) };
};

const answer = await time(() => responder.ask("What is the capital of Japan?", AbortSignal.timeout(20_000)));
check(`a question gets a short spoken-style answer (${answer.ms} ms)`, answer.value.ok && /tokyo/i.test(answer.value.text) && answer.value.text.length < 300, answer.value);
const action = await time(() => responder.ask("Open Spotify and play some jazz.", AbortSignal.timeout(20_000)));
check(`an action becomes a structured request, answered honestly (${action.ms} ms)`, action.value.ok && actions.length > 0 && /can’t .+ yet/.test(action.value.text) && !/\bdone\b/i.test(action.value.text), { answer: action.value, actions });
// The GLM backup, when ZHIPU_API_KEY is set: same checks, straight to Z.ai (verifies the model ID, tools and thinking-off).
const glmKey = BrainKeySchema.safeParse(process.env.ZHIPU_API_KEY ?? "");
if (glmKey.success && keyProvider(glmKey.data) === "zhipu") {
  const glmActions: unknown[] = [];
  const glm = createResponder({
    brain: createZhipuBrain({ key: () => glmKey.data }),
    conversation: new Conversation(),
    configured: () => true,
    speak: async (text) => ({ samples: new Float32Array(text.length), sampleRate: 24_000 }),
    onActions: (list) => glmActions.push(...list),
  });
  const q = await time(() => glm.ask("What is the capital of Japan?", AbortSignal.timeout(30_000)));
  check(`GLM backup answers a question (${q.ms} ms)`, q.value.ok && /tokyo/i.test(q.value.text), q.value);
  const a = await time(() => glm.ask("Open Spotify and play some jazz.", AbortSignal.timeout(30_000)));
  check(`GLM backup turns an action into a structured request (${a.ms} ms)`, a.value.ok && glmActions.length > 0 && !/\bdone\b/i.test(a.value.text), { answer: a.value, glmActions });
} else console.log("- GLM backup skipped: no ZHIPU_API_KEY");
console.log(failed ? `\n${failed} brain check(s) failed.` : "\nAll brain checks passed.");
process.exit(failed ? 1 : 0);
