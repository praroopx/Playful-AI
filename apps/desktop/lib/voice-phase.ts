import type { VoiceEvent, VoiceUnavailableReason } from "@desktop-agent/shared";

/** How long the caption stays after Kokoro finishes. */
export const CAPTION_MS = 4000;
/** How long "nothing heard" shows before the pill rests. */
export const NOTHING_HEARD_MS = 1500;

/** "starting": main said listening but the microphone has not delivered a frame yet; "listening": it has. */
export type VoicePhase = "idle" | "starting" | "listening" | "transcribing" | "heard" | "thinking" | "nothing-heard" | "speaking" | "unavailable";

export interface VoicePhaseState {
  phase: VoicePhase;
  /** The transcript, shown as the caption until an answer arrives. */
  heard?: string;
  /** The AI brain's answer so far; replaces the transcript in the caption. */
  answer?: string;
  reason?: VoiceUnavailableReason;
  /** brain-error only: main's plain-English reason. */
  detail?: string;
  /** The reply finished playing; only then does the caption start its countdown. */
  replied?: boolean;
}

/** Main's events plus the controller's own: the first microphone frame, playback end, caption timeout. */
export type VoicePhaseInput = VoiceEvent | { type: "micLive" } | { type: "playbackEnded" } | { type: "captionExpired" };

export const VOICE_IDLE: VoicePhaseState = { phase: "idle" };

/** What the pill shows for each voice event, playback end and caption timeout. */
export function voicePhaseReducer(state: VoicePhaseState, input: VoicePhaseInput): VoicePhaseState {
  if (input.type === "listening") return { phase: "starting" };
  if (input.type === "unavailable") return { phase: "unavailable", reason: input.reason, ...(input.detail ? { detail: input.detail } : {}) };
  if (state.phase === "unavailable") return input.type === "captionExpired" ? VOICE_IDLE : state; // until it has been read
  switch (input.type) {
    case "micLive":
      return state.phase === "starting" ? { phase: "listening" } : state;
    case "status-changed":
      return state;
    case "stopped":
      return state; // keep "listening" until main says transcribing
    case "cancelled":
      return VOICE_IDLE;
    case "transcribing":
      return { phase: "transcribing" };
    case "heard":
      return { phase: "heard", heard: input.text };
    case "thinking":
      return { ...state, phase: "thinking" };
    case "answer":
      return state.phase === "thinking" || state.phase === "speaking" ? { ...state, answer: input.text } : state;
    case "nothing-heard":
      return { phase: "nothing-heard" };
    case "speaking":
      return { ...state, phase: "speaking" }; // one event per sentence; the controller reports the end once
    case "playbackEnded":
      if (state.phase !== "speaking") return state;
      return state.heard || state.answer ? { ...state, phase: "heard", replied: true } : VOICE_IDLE;
    case "captionExpired":
      return state.phase === "heard" || state.phase === "nothing-heard" ? VOICE_IDLE : state;
  }
}

/** How long this state shows before the hook should send captionExpired; null when it stays. */
export function holdMs(state: VoicePhaseState): number | null {
  if (state.phase === "heard") return state.replied ? CAPTION_MS : null; // main always follows heard with speaking or unavailable
  if (state.phase === "nothing-heard") return NOTHING_HEARD_MS;
  if (state.phase === "unavailable") return CAPTION_MS;
  return null;
}
