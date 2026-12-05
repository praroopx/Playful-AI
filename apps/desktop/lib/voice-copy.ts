import { NOT_YET_REPLY, type AppInfo, type VoiceAccessRequest, type VoiceStatus } from "@desktop-agent/shared";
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
  "microphone-lost": "I lost the microphone. Check it’s connected, then try again.",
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

export interface PanelLineInput {
  voice: VoicePhaseState;
  status: VoiceStatus | null;
  /** The shortcut as the OS writes it; null until main answers. */
  label: string | null;
  platform: AppInfo["platform"];
  /** The microphone was refused and has not worked since. */
  micDenied: boolean;
  /** A task was typed in this panel. */
  replied: boolean;
}

export interface PanelLine {
  text: string;
  /** Eye White (a result or reply) rather than Muted Ink (a hint). */
  strong: boolean;
  /** A text button after the line that asks main to open a system prompt or setting. */
  action: { label: string; request: VoiceAccessRequest } | null;
}

/** The open panel's one line under the task box: a voice result, else the typed-task reply, else how to talk. */
export function panelLine({ voice, status, label, platform, micDenied, replied }: PanelLineInput): PanelLine {
  const denied = voice.phase === "unavailable" && voice.reason === "microphone-denied";
  const caption = denied ? null : voiceCaption(voice); // the long refusal sentence would not fit beside its button
  if (caption) return { text: caption, strong: true, action: null };
  if (replied) return { text: NOT_YET_REPLY, strong: true, action: null };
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
  return { text: voiceHint(status, label), strong: false, action: null };
}
