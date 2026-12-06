import type { ActionSpec, Resolved } from "./catalog";

export type Decision = { verdict: "run" } | { verdict: "confirm" } | { verdict: "deny"; reason: string };

/**
 * One spelling per app, so the Never-read list cannot be dodged (security audit, R3): Unicode is normalised (NFKC,
 * so a decomposed "Café" equals the composed one), invisible format characters are removed, a path or a ".app"
 * suffix is reduced to the app's name, and case and surrounding spaces are ignored.
 */
export function appKey(name: string): string {
  const base = name.normalize("NFKC").replace(/\p{Cf}/gu, "").trim().split("/").filter(Boolean).at(-1) ?? "";
  return base.replace(/\.app$/i, "").trim().toLocaleLowerCase("en");
}
export const onNeverRead = (app: string, neverRead: readonly string[]) => onList(app, neverRead);
const onList = (app: string | undefined, neverRead: readonly string[]) =>
  app === undefined ? undefined : neverRead.find((name) => sameApp(appKey(name), appKey(app)));
/** "1password" covers "1password 7" and "1password-beta" (a version or edition after a space, dash or dot), not "1passwordx". */
const sameApp = (listed: string, asked: string) => asked === listed || (asked.startsWith(listed) && /^[\s\-–—._(]/.test(asked.slice(listed.length)));

/**
 * What may run, decided here and never by the model. Evaluated again against the RESOLVED target right before
 * each action: an app on the user's "Never read" list is refused (by the model's words or the real element's app),
 * a password field is refused, a "confirm" action waits for the user; the rest runs.
 */
export function decide<Args>(spec: ActionSpec<Args>, args: Args, neverRead: readonly string[], target?: Resolved): Decision {
  const named = typeof (args as { app?: unknown })?.app === "string" ? (args as { app: string }).app : undefined;
  const blocked = onList(named, neverRead) ?? onList(target?.app, neverRead);
  if (blocked) return { verdict: "deny", reason: `${blocked} is on the Never read list.` };
  if (target?.secure) return { verdict: "deny", reason: "That’s a password field; I never type into or read those." };
  return { verdict: spec.risk === "confirm" || spec.confirmIf?.(args) === true ? "confirm" : "run" };
}
