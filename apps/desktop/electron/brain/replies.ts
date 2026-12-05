import type { ActionRequest } from "@desktop-agent/shared";

/** "open Spotify and play jazz": the summary if the model gave one, else the intent with the app put sensibly. */
function phrase({ summary, intent, app }: ActionRequest): string {
  if (summary) {
    const text = summary.replace(/[.!?]+$/, "");
    return /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text;
  }
  if (!app) return intent;
  if (/\b(?:the |an? )?app(?:lication)?\b/i.test(intent)) return intent.replace(/\b(?:the |an? )?app(?:lication)?\b/i, app);
  return /\s/.test(intent) ? `${intent} in ${app}` : `${intent} ${app}`;
}

/** The spoken reply for action requests when the model said nothing itself. Nothing is ever executed. */
export function actionFallback(requests: ActionRequest[]): string {
  const phrases = [...new Set(requests.map(phrase))];
  return phrases.length ? `I can’t ${phrases.join(" and ")} yet, but controlling your Mac is coming soon.` : "";
}
