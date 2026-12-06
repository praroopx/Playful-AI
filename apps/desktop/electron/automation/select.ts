import type { ExecFailure, Resolved, Role, Selector } from "@desktop-agent/agent-core";

/** A control an executor found by name, before choosing. */
export type Candidate = { handle: string; role: string; name: string; secure?: boolean; enabled?: boolean };

/** At most 10 names of at most 80 characters, without control or format characters (they go to the model). */
const unique = (names: string[]) => [...new Set(names.map((n) => n.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, 80)).filter(Boolean))].slice(0, 10);

/**
 * Picks the one control a selector means, the same way for every executor: filter by role family and name;
 * `index` chooses among several; otherwise exactly one match, or exactly one exact-name match, else it is ambiguous.
 * Failures carry at most 10 nearby control names (for re-planning), never a snapshot.
 */
export function pick(app: string, found: Candidate[], selector: Selector, inFamily: (role: string, family: Role) => boolean, nearby: Candidate[] = []): { ok: true; target: Resolved } | ExecFailure {
  const want = selector.name.toLowerCase();
  const named = (c: Candidate) => (selector.match === "exact" ? c.name.toLowerCase() === want : c.name.toLowerCase().includes(want));
  const hits = found.filter((c) => inFamily(c.role, selector.role) && named(c));
  let chosen: Candidate | undefined;
  if (selector.index !== undefined) chosen = hits[selector.index];
  else if (hits.length === 1) chosen = hits[0];
  else {
    const exact = hits.filter((c) => c.name.toLowerCase() === want);
    if (exact.length === 1) chosen = exact[0];
  }
  if (!chosen) {
    if (hits.length > 1) {
      return { ok: false, code: "AMBIGUOUS", message: `“${selector.name}” matches ${hits.length} controls in ${app}.`, retry: "safe", candidates: unique(hits.map((c) => c.name)) };
    }
    const near = nearby.filter((c) => inFamily(c.role, selector.role)).map((c) => c.name);
    return { ok: false, code: "NOT_FOUND", message: `I can’t find “${selector.name}” in ${app}.`, retry: "safe", ...(near.length ? { candidates: unique(near) } : {}) };
  }
  if (chosen.enabled === false) return { ok: false, code: "NOT_ACTIONABLE", message: `“${chosen.name}” in ${app} is greyed out.`, retry: "safe" };
  return { ok: true, target: { handle: chosen.handle, app, role: chosen.role, name: chosen.name, ...(chosen.secure ? { secure: true } : {}) } };
}
