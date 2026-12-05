/** Shown and spoken in place of anything that looks like a credential. */
const HIDDEN = "[hidden]";

// Not part of a token on either side, so a match never starts or ends mid-word.
const edge = (body: string) => new RegExp(`(?<![A-Za-z0-9_-])(?:${body})(?![A-Za-z0-9_-])`, "g");

const PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  edge("gsk_[A-Za-z0-9]{20,}"), // Groq
  edge("sk-[A-Za-z0-9_-]{20,}"), // OpenAI-style
  edge("gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"), // GitHub
  edge("[0-9a-f]{32}\\.[A-Za-z0-9]{16}"), // Zhipu GLM (id.secret)
  edge("AKIA[0-9A-Z]{16}"), // AWS access key id
  edge("eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}"), // JWT
];
// Any other long run of token characters that mixes letters and digits (ordinary words have no digits).
const GENERIC = edge("[A-Za-z0-9_-]{32,}");
const mixed = (s: string) => /[A-Za-z]/.test(s) && /\d/.test(s);

/** Removes anything that looks like a key, token or private key before text is shown or spoken. */
export function redactSecrets(text: string): string {
  let out = text;
  for (const pattern of PATTERNS) out = out.replace(pattern, HIDDEN);
  return out.replace(GENERIC, (token) => (mixed(token) ? HIDDEN : token));
}
