/** One timed operation: the cold first call on its own, then p50 and p90 of the warm calls. */
export type Metric = { label: string; unit: "ms"; n: number; first: number; p50: number; p90: number; target?: number };
/** A size the engine sends somewhere, such as tokens per model call. */
export type Size = { label: string; unit: "tokens" | "nodes"; value: number; target?: number };
export type Report = {
  version: 1;
  createdAt: string;
  machine: { cpu: string; os: string; arch: string };
  metrics: Record<string, Metric>;
  sizes: Record<string, Size>;
};

const round = (n: number) => Math.round(n * 100) / 100;

/** `times[0]` is the cold start; p50 and p90 (nearest rank) come from the rest. */
export function summarize(label: string, times: number[], target?: number): Metric {
  const warm = (times.length > 1 ? times.slice(1) : times).toSorted((a, b) => a - b);
  const mid = warm.length >> 1;
  const p50 = warm.length % 2 ? warm[mid]! : (warm[mid - 1]! + warm[mid]!) / 2;
  const p90 = warm[Math.max(0, Math.ceil(warm.length * 0.9) - 1)]!;
  return { label, unit: "ms", n: warm.length, first: round(times[0]!), p50: round(p50), p90: round(p90), ...(target === undefined ? {} : { target }) };
}

export type Comparison = {
  ok: boolean;
  machineMismatch: boolean;
  regressions: { id: string; baseline: number; now: number }[];
  added: string[];
  missing: string[];
};

/**
 * A p50 slower than `ratio` x the baseline AND more than `floorMs` slower is a regression (the floor keeps
 * sub-millisecond noise from failing the gate). A dropped metric fails too. Baselines from another CPU are not compared.
 */
export function compare(now: Report, baseline: Report, { ratio = 1.2, floorMs = 2 } = {}): Comparison {
  const machineMismatch = now.machine.cpu !== baseline.machine.cpu;
  const missing = Object.keys(baseline.metrics).filter((id) => !(id in now.metrics));
  const added = Object.keys(now.metrics).filter((id) => !(id in baseline.metrics));
  const regressions = machineMismatch
    ? []
    : Object.entries(now.metrics).flatMap(([id, m]) => {
        const base = baseline.metrics[id];
        return base && m.p50 > base.p50 * ratio && m.p50 - base.p50 > floorMs ? [{ id, baseline: base.p50, now: m.p50 }] : [];
      });
  return { ok: regressions.length === 0 && missing.length === 0, machineMismatch, regressions, added, missing };
}
