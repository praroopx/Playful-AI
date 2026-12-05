import type { VoiceStatus } from "@desktop-agent/shared";
import type { VoicePhaseState } from "./voice-phase";

/** The line under the task box: how to talk right now, or why voice can't. */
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
  "engine-error": "Voice hit a snag. Try again.",
} as const;

/** The caption under the pill, or null when the pill has nothing to say. */
export function voiceCaption(state: VoicePhaseState): string | null {
  switch (state.phase) {
    case "heard":
    case "speaking":
      return state.heard ? `“${state.heard}”` : null;
    case "nothing-heard":
      return "I didn’t catch that.";
    case "unavailable":
      return state.reason ? UNAVAILABLE[state.reason] : null;
    default:
      return null;
  }
}
