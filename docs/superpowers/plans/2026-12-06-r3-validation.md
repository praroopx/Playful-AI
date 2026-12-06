# R3 validation report (2026-12-06): blocked by Groq's daily token limit

**Result: R3 is not validated.** The controlled benchmark (3 tasks, ReAct against plan mode, one at a time, one key) was stopped at its first call:
- Groq answered with a rate-limit error, so the benchmark stopped with no retries.
- One diagnostic request then confirmed the cause: **the daily token limit (TPD), 199,374 of 200,000 used**, with 1,735 tokens requested. The per-minute limit (8,000 of 8,000 tokens left) and the daily request limit (880 of 1,000 left) were fine.
- Nothing was retried and no other key was used.

**Measured before the limit (2026-12-05 and 06, Groq `openai/gpt-oss-120b`, fake executor):**

| Task | ReAct | Plan |
|---|---|---|
| Set the volume to 30 | not measured (the script had a bug, then the rate limit) | 1 call, 1,321 + 55 tokens, 412 ms, correct; earlier run 1 call, 1,060 + 70, 477 ms, correct |
| Open Spotify and play | 3 calls, 2,951 + 75 tokens, 1,179 ms, correct | not measured cleanly (a fake-executor bug caused the re-plan) |
| Groceries note | not measured | 2 calls, failed: **cause unknown**. The plan was not captured then; the benchmark script now captures the plan and the failure reason. Nothing ran, so the first plan was rejected before any step: invalid, or no plan at all. |

**Not measurable yet:**
- skill selection accuracy;
- skill success rate;
- end-to-end latency for the three tasks;
- the Groceries failure cause.

**Ready to rerun:** the scratchpad script `r3-bench.ts`, run once with about 15K tokens of daily budget free.
