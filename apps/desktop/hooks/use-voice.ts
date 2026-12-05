"use client";

import { useEffect, useReducer, useState } from "react";
import { getDesktopApi } from "@/lib/desktop-api";
import { Earcons } from "@/lib/earcons";
import { VoiceController } from "@/lib/voice-controller";
import { VOICE_IDLE, holdMs, voicePhaseReducer, type VoicePhaseInput, type VoicePhaseState } from "@/lib/voice-phase";

/** The phase with its transcript, answer and reason, plus what the hook tracks beside it. */
export interface Voice extends VoicePhaseState {
  /** Microphone loudness 0-1 while listening. */
  level: number;
  /** The microphone was refused and has not worked since. */
  micDenied: boolean;
}

/** Runs hold-to-talk (lib/voice-controller.ts) and reports what the pill should show. */
export function useVoice(): Voice {
  const [state, dispatch] = useReducer(voicePhaseReducer, VOICE_IDLE);
  const [level, setLevel] = useState(0);
  const [micDenied, setMicDenied] = useState(false);

  useEffect(() => {
    const api = getDesktopApi();
    if (!api) return;
    const input = (next: VoicePhaseInput) => {
      dispatch(next);
      if (next.type === "unavailable" && next.reason === "microphone-denied") setMicDenied(true);
      if (next.type === "micLive") setMicDenied(false);
    };
    const controller = new VoiceController({
      api,
      getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
      createAudioContext: (options) => new AudioContext(options),
      createWorkletNode: (context, name) => new AudioWorkletNode(context, name),
      now: () => performance.now(),
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => window.clearTimeout(id as number),
      onLevel: setLevel,
      onPhase: input,
      earcons: new Earcons(() => new AudioContext()),
    });
    const unsubscribe = api.onVoiceEvent((event) => {
      input(event);
      controller.handle(event);
    });
    return () => {
      unsubscribe();
      controller.dispose();
    };
  }, []);

  useEffect(() => {
    const ms = holdMs(state);
    if (ms === null) return;
    const timer = setTimeout(() => dispatch({ type: "captionExpired" }), ms);
    return () => clearTimeout(timer);
  }, [state]);

  return { ...state, level, micDenied };
}
