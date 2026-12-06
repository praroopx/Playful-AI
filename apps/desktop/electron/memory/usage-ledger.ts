import { type DayFilesFs, cleanText, count, createDayFiles, localDay, nodeDayFs } from "./task-history";

/**
 * Usage ledger (Phase A): tokens and estimated cost per brain call, one JSON line per call in a file per local day,
 * kept 90 days. The cost is worked out when the call is recorded, so a later price change never rewrites history.
 */
export type Price = { input: number; output: number };
export type Totals = { calls: number; prompt: number; completion: number; costUsd: number };
export type UsageEntry = { at: string; model: string; prompt: number; completion: number; task?: string; costUsd: number; estimated: boolean };

/** USD per million tokens. Groq model pages, checked 2026-12-06; Groq's docs disagree across pages, so this is an estimate. */
export const PRICES: Readonly<Record<string, Price>> = {
  "openai/gpt-oss-120b": { input: 0.33, output: 0.71 },
  "openai/gpt-oss-20b": { input: 0.17, output: 0.36 },
  "glm-4.7-flash": { input: 0, output: 0 }, // free
};

const KEEP_DAYS = 90;
const zero = (): Totals => ({ calls: 0, prompt: 0, completion: 0, costUsd: 0 });
const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
const addTo = (t: Totals, e: Record<string, unknown>) => {
  t.calls++;
  t.prompt += count(e.prompt);
  t.completion += count(e.completion);
  t.costUsd += num(e.costUsd);
};

export function createUsageLedger(deps: { dir: string; now?: () => number; fs?: DayFilesFs; prices?: Readonly<Record<string, Price>> }) {
  const now = deps.now ?? Date.now;
  const prices = deps.prices ?? PRICES;
  const files = createDayFiles({ dir: deps.dir, prefix: "usage", keepDays: KEEP_DAYS, now, fs: deps.fs ?? nodeDayFs });

  const add = (entry: { model: string; prompt: number; completion: number; task?: string }) => {
    try {
      const price = Object.hasOwn(prices, entry.model) ? prices[entry.model] : undefined; // an unknown model costs 0, not estimated
      const prompt = count(entry.prompt);
      const completion = count(entry.completion);
      const line: UsageEntry = {
        at: new Date(now()).toISOString(),
        model: cleanText(String(entry.model), 100),
        prompt,
        completion,
        ...(entry.task ? { task: cleanText(entry.task, 200) } : {}),
        costUsd: price ? (prompt * price.input + completion * price.output) / 1_000_000 : 0,
        estimated: price !== undefined,
      };
      files.append(line);
    } catch (error) {
      // The ledger must never stop a task.
      console.error("usage ledger:", error instanceof Error ? error.message : error);
    }
  };

  const totalsFor = (day: string) => files.read(day).reduce<Totals>((t, e) => (addTo(t, e), t), zero());

  const today = (): Totals => totalsFor(localDay(new Date(now())));

  /** The last `n` local days (1–90) including today, oldest first; days without calls are zero. */
  const days = (n: number): { day: string; totals: Totals }[] => {
    const span = Math.min(KEEP_DAYS, Math.max(1, Math.floor(n) || 1));
    const d = new Date(now());
    return Array.from({ length: span }, (_, i) => {
      const day = localDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (span - 1 - i)));
      return { day, totals: totalsFor(day) };
    });
  };

  /** Totals per task, most recently used first: `limit` defaults to 20, at most 500. Calls without a task are left out. */
  const perTask = (limit = 20): { task: string; last: string; totals: Totals }[] => {
    const max = Math.min(500, Math.max(1, Math.floor(limit) || 20));
    const tasks = new Map<string, { task: string; last: string; totals: Totals }>();
    for (const day of files.days()) {
      for (const e of files.read(day).reverse()) {
        if (typeof e.task !== "string") continue;
        let row = tasks.get(e.task);
        if (!row) {
          if (tasks.size >= max) continue;
          row = { task: e.task, last: typeof e.at === "string" ? e.at : day, totals: zero() };
          tasks.set(e.task, row);
        }
        addTo(row.totals, e);
      }
    }
    return [...tasks.values()];
  };

  files.prune();
  return { add, today, days, perTask, prune: files.prune };
}
