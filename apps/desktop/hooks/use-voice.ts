"use client";

import { VOICE_SAMPLE_RATE, type VoiceUnavailableReason } from "@desktop-agent/shared";
import { useEffect, useReducer, useState } from "react";
import { getDesktopApi } from "@/lib/desktop-api";
import { ChunkBuffer, downsample, rmsLevel } from "@/lib/pcm";
import { VOICE_IDLE, holdMs, voicePhaseReducer, type VoicePhase } from "@/lib/voice-phase";

/** ~30 fps for the level meter. */
const LEVEL_FRAME_MS = 33;

interface Capture {
  stream: MediaStream;
  context: AudioContext;
  node: AudioWorkletNode;
  buffer: ChunkBuffer;
}

export interface Voice {
  phase: VoicePhase;
  /** Microphone loudness 0-1 while listening. */
  level: number;
  heard?: string;
  reason?: VoiceUnavailableReason;
}

/**
 * Runs the renderer side of hold-to-talk: opens the microphone on "listening", streams 16 kHz chunks to
 * main, plays "speaking" audio, and reports what the pill should show. Audio only goes to main.
 */
export function useVoice(): Voice {
  const [state, dispatch] = useReducer(voicePhaseReducer, VOICE_IDLE);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    const api = getDesktopApi();
    if (!api) return;
    let session = 0; // bumped on every start/stop, so a slow getUserMedia from an old turn is discarded
    let capture: Capture | null = null;
    let playback: { context: AudioContext; source: AudioBufferSourceNode } | null = null;
    let lastLevelAt = 0;

    const releaseStream = (stream: MediaStream) => stream.getTracks().forEach((t) => t.stop());

    /** Closes the microphone; returns the capture so "stopped" can flush it. */
    const stopCapture = (): Capture | null => {
      session++;
      const c = capture;
      capture = null;
      setLevel(0);
      if (!c) return null;
      c.node.port.onmessage = null;
      c.node.disconnect();
      releaseStream(c.stream);
      void c.context.close().catch(() => {});
      return c;
    };

    const stopPlayback = () => {
      const p = playback;
      playback = null;
      if (!p) return;
      p.source.onended = null;
      try {
        p.source.stop();
      } catch {
        // already stopped
      }
      void p.context.close().catch(() => {});
    };

    const startCapture = async () => {
      const mine = ++session;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
        });
      } catch {
        if (mine === session) dispatch({ type: "unavailable", reason: "microphone-denied" });
        return;
      }
      if (mine !== session) return releaseStream(stream);
      // Chromium resamples the microphone into a 16 kHz context, so downsample is normally a copy.
      const context = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
      try {
        await context.audioWorklet.addModule("/pcm-capture.worklet.js");
        if (mine !== session) throw new Error("superseded");
        const node = new AudioWorkletNode(context, "pcm-capture");
        const buffer = new ChunkBuffer();
        node.port.onmessage = (event: MessageEvent<Float32Array>) => {
          for (const chunk of buffer.push(downsample(event.data, context.sampleRate))) api.sendVoiceAudio(chunk);
          const now = performance.now();
          if (now - lastLevelAt >= LEVEL_FRAME_MS) {
            lastLevelAt = now;
            setLevel(rmsLevel(event.data));
          }
        };
        context.createMediaStreamSource(stream).connect(node);
        capture = { stream, context, node, buffer };
      } catch (error) {
        releaseStream(stream);
        void context.close().catch(() => {});
        if (mine === session) {
          dispatch({ type: "unavailable", reason: "engine-error", detail: String(error) });
        }
      }
    };

    const play = (sampleRate: number, samples: Float32Array) => {
      stopPlayback();
      try {
        const context = new AudioContext();
        const audio = context.createBuffer(1, samples.length, sampleRate);
        audio.copyToChannel(new Float32Array(samples), 0);
        const source = context.createBufferSource();
        source.buffer = audio;
        source.connect(context.destination);
        source.onended = () => {
          stopPlayback();
          dispatch({ type: "playbackEnded" });
        };
        playback = { context, source };
        source.start();
      } catch {
        stopPlayback(); // empty or unplayable audio: nothing to wait for
        dispatch({ type: "playbackEnded" });
      }
    };

    const unsubscribe = api.onVoiceEvent((event) => {
      dispatch(event);
      switch (event.type) {
        case "listening":
          stopPlayback(); // talking over the reply interrupts it
          stopCapture();
          void startCapture();
          break;
        case "stopped": {
          const rest = stopCapture()?.buffer.flush();
          if (rest) api.sendVoiceAudio(rest);
          void api.endVoiceAudio().catch(() => {});
          break;
        }
        case "cancelled":
          stopCapture();
          break;
        case "speaking":
          play(event.sampleRate, event.samples);
          break;
        default:
          stopCapture(); // the microphone is only open while listening
      }
    });

    return () => {
      unsubscribe();
      stopCapture();
      stopPlayback();
    };
  }, []);

  useEffect(() => {
    const ms = holdMs(state);
    if (ms === null) return;
    const timer = setTimeout(() => dispatch({ type: "captionExpired" }), ms);
    return () => clearTimeout(timer);
  }, [state]);

  return { phase: state.phase, level, heard: state.heard, reason: state.reason };
}
