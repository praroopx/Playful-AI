import { NOT_YET_REPLY, type AppInfo, type AskResult, type BrainStatus, type VoiceAccessRequest, type VoiceStatus } from "@desktop-agent/shared";
import type { VoicePhaseState } from "./voice-phase";

/** How to talk right now, or why voice can't: the keycap's tooltip, and the panel's line when voice can't. */
export function voiceHint(status: VoiceStatus | null, label: string | null): string {
  if (!status || !label) return "Type a task and press Return.";
  if (!status.registered) return `${label} is taken by another app, so voice can’t use it yet.`;
  if (status.models === "missing") return "Voice needs its models: run bun run voice:models.";
  return status.mode === "hold"
    ? `Hold ${label} and talk, or type a task.`
    : `Press ${label} to talk and again to stop, or type a task.`;
}

const UNAVAILABLE = {
  "models-missing": "Voice models aren’t installed. Run bun run voice:models.",
  "microphone-denied": "I can’t hear you. Allow the microphone for Playful AI in your system settings.",
  "microphone-lost": "I lost the microphone. Check it’s connected, then try again.",
  "engine-error": "Voice hit a snag. Try again.",
  "brain-error": "Answers hit a snag. Try again.", // only when main sent no detail
} as const;

/** Why the key field refused what was entered (see keyErrorLine). */
const NOT_A_KEY = "That doesn’t look like a Groq or GLM key.";

/** What is sent to Groq: the task box's tooltip once a key is set, and the line while one is entered. */
export const BRAIN_PRIVACY = "Only the text you say or type goes to Groq.";
/** Names every provider that can receive text: the GLM backup too, once it has a key. */
export const brainPrivacy = (brain: BrainStatus | null | undefined): string =>
  brain?.fallback?.configured ? "Only the text you say or type goes to Groq, or to GLM when Groq is busy." : BRAIN_PRIVACY;

/** About two Voice Caption lines (13px across 352px), kept short so the CSS clamp never cuts the newest words. */
export const CAPTION_CHARS = 74;
/** About one panel line (12px across 360px). */
export const LINE_CHARS = 48;

/**
 * The newest `max` characters of a growing answer: whole text when it fits, otherwise "…" and the tail,
 * starting on a whole word (unless one word alone is longer than the room).
 */
export function captionTail(text: string, max: number): string {
  if (text.length <= max) return text;
  const start = text.length - (max - 1);
  let tail = text.slice(start);
  const space = tail.search(/\s/);
  if (!/\s/.test(text[start - 1]!) && space !== -1) tail = tail.slice(space);
  return `…${tail.trimStart()}`;
}

/** The caption under the pill (or, with LINE_CHARS, the panel's line), or null when there is nothing to say. */
export function voiceCaption(state: VoicePhaseState, max = CAPTION_CHARS): string | null {
  switch (state.phase) {
    case "heard":
    case "thinking":
    case "speaking":
      // The answer grows every few words while it streams: show its newest words. A transcript keeps its start.
      if (state.answer) return captionTail(state.answer, max);
      return state.heard ? `“${state.heard}”` : null;
    case "nothing-heard":
      return "I didn’t catch that.";
    case "unavailable":
      if (state.reason === "brain-error" && state.detail) return state.detail;
      return state.reason ? UNAVAILABLE[state.reason] : null;
    default:
      return null;
  }
}

export interface PanelLineInput {
  voice: VoicePhaseState;
  status: VoiceStatus | null;
  /** The shortcut as the OS writes it; null until main answers. */
  label: string | null;
  platform: AppInfo["platform"];
  /** The microphone was refused and has not worked since. */
  micDenied: boolean;
  /** A task typed in this panel: waiting, its answer, or the honest reply when there is no key. */
  reply: "thinking" | AskResult | "not-yet" | null;
  /** Whether answers can be fetched; null until main answers. */
  brain: BrainStatus | null;
  /** The key field (Groq or GLM) is showing, or main just refused what was entered in it. */
  keyEntry: "editing" | "invalid" | null;
  /** Why the key was refused (keyErrorLine); shown while keyEntry is "invalid". */
  keyError?: string;
  /** A paused task's line (Cooperative Control, P4): a resumed run going, or main's last words about it. */
  task?: { text: string; strong: boolean } | null;
}

/** What a text button after the line does: open a system prompt or setting, or the key field (Groq or GLM), or forget the saved keys. */
export type PanelAction = VoiceAccessRequest | "add-key" | "remove-key";

export interface PanelLine {
  text: string;
  /** Eye White (a result or reply) rather than Muted Ink (a hint). */
  strong: boolean;
  /** A text button after the line that asks main to open a system prompt or setting. */
  action: { label: string; request: PanelAction } | null;
}

/**
 * The open panel's one line under the task box, in order: a voice result; the key field's line; the typed-task
 * reply; the voice setup offers; where answers come from; why voice can't run. Null when there is nothing to
 * say, so the panel stays a bare box: how to talk is its keycap, what is sent its tooltip.
 */
export function panelLine({ voice, status, label, platform, micDenied, reply, brain, keyEntry, keyError, task }: PanelLineInput): PanelLine | null {
  const denied = voice.phase === "unavailable" && voice.reason === "microphone-denied";
  // Groq rate-limited (main says "Groq’s limit is reached…") and no backup brain: offer the key field for a GLM key.
  const failed = (text: string): PanelLine => ({
    text,
    strong: true,
    action: /limit is reached/i.test(text) && brain && !brain.fallback.configured ? { label: "Add backup key", request: "add-key" } : null,
  });
  const caption = denied ? null : voiceCaption(voice, LINE_CHARS); // the long refusal sentence would not fit beside its button
  if (caption) return voice.phase === "unavailable" && voice.reason === "brain-error" ? failed(caption) : { text: caption, strong: true, action: null };
  if (keyEntry === "invalid") return { text: keyError ?? NOT_A_KEY, strong: true, action: null };
  if (keyEntry) return { text: brainPrivacy(brain), strong: false, action: null };
  if (task) return { text: task.text, strong: task.strong, action: null };
  if (reply === "thinking") return { text: "Thinking…", strong: false, action: null };
  if (reply === "not-yet") return { text: NOT_YET_REPLY, strong: true, action: null };
  if (reply) return reply.ok ? { text: reply.text, strong: true, action: null } : failed(reply.message);
  if (denied || micDenied) {
    return { text: "I can’t hear you.", strong: false, action: { label: "Open microphone settings", request: "microphone-settings" } };
  }
  if (platform === "darwin" && label && status?.mode === "toggle" && status.registered && status.models === "ready") {
    return {
      text: `Press ${label} to talk, again to stop.`,
      strong: false,
      action: { label: "Enable hold-to-talk", request: "accessibility" },
    };
  }
  // A development key (GROQ_API_KEY) is not the panel's to remove, so it leaves nothing to say.
  if (brain?.source === "keychain") return { text: brainPrivacy(brain), strong: false, action: { label: "Remove key", request: "remove-key" } };
  if (status && label && (!status.registered || status.models === "missing")) return { text: voiceHint(status, label), strong: false, action: null };
  return null;
}

/** Why a key was not saved: the main process refuses keys that are neither Groq- nor GLM-shaped, and refuses to store any key without OS encryption. */
export function keyErrorLine(error: unknown): string {
  return String((error as Error)?.message ?? error).includes("store the key safely")
    ? "This computer can’t store the key safely."
    : NOT_A_KEY;
}
