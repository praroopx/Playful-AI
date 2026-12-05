"use client";

import { useState, type CSSProperties } from "react";
import { useAppInfo } from "@/hooks/use-app-info";
import { useIdleLife } from "@/hooks/use-idle-life";
import { useNotch } from "@/hooks/use-notch";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useVoice } from "@/hooks/use-voice";
import { useVoiceStatus } from "@/hooks/use-voice-status";
import { useClosedPillHeight } from "@/hooks/use-window-size";
import { bridgeStatus } from "@/lib/format";
import { notchPath } from "@/lib/notch-path";
import { formatAccelerator } from "@/lib/shortcut";
import { voiceCaption } from "@/lib/voice-copy";
import { Eyes } from "./eyes";
import styles from "./notch.module.css";
import { TaskPanel } from "./task-panel";

// Keep in step with electron/notch-layout.ts (PILL_WIDTH, OPEN_SIZE, CAPTION_SIZE).
const PILL_WIDTH = 260;
const OPEN_WIDTH = 340;
const OPEN_HEIGHT = 106;
/** The caption, and the open panel while it is the bare task box with no line under it. */
const CAPTION_HEIGHT = 84;
/** Screen-reader words for each voice phase. */
const SPOKEN_PHASE = {
  starting: "Opening the microphone",
  listening: "Listening",
  transcribing: "Working out what you said",
  thinking: "Thinking",
  speaking: "Replying",
} as const;
/** Ear centres, measured from the pill's edges. The eyes and the waveform stay in their ears, open or closed. */
const EAR = 22;

/**
 * The notch: a pill with eyes that opens into a short task panel on hover. The right ear is empty at
 * rest; while voice is busy a lavender waveform fades in there, and what was heard shows as a caption.
 */
export function Notch() {
  const voice = useVoice();
  const caption = voiceCaption(voice);
  const notch = useNotch(caption !== null);
  const appInfo = useAppInfo();
  const reduced = useReducedMotion();
  const idle = useIdleLife(!reduced);
  const status = bridgeStatus(appInfo);
  const voiceStatus = useVoiceStatus(notch.open);
  const bars = voice.phase in SPOKEN_PHASE ? (voice.phase as keyof typeof SPOKEN_PHASE) : null;
  const pillHeight = useClosedPillHeight(PILL_WIDTH);
  const [acknowledging, setAcknowledging] = useState(false);

  // Nothing here reads the live window size: React hears about a native resize a frame or more late,
  // and anything placed from that stale size jumps. The window is always centred on the notch, so the
  // outline is drawn in one fixed 340-wide box centred in the window (CSS), and the ears hang off the
  // window's centre line (CSS); only the open/caption state (and the open panel's line) changes the path.
  // The outline's three shapes as CSS variables; notch.module.css picks one by state, and the open
  // panel's tall shape only while its line has something to say (:has), so the box and line grow together
  // inside one window size: no second native resize.
  const shapes = {
    "--d-closed": `path("${notchPath(PILL_WIDTH, pillHeight, (OPEN_WIDTH - PILL_WIDTH) / 2)}")`,
    "--d-short": `path("${notchPath(OPEN_WIDTH, CAPTION_HEIGHT)}")`,
    "--d-tall": `path("${notchPath(OPEN_WIDTH, OPEN_HEIGHT)}")`,
  } as CSSProperties;
  const geometry = {
    "--pill": `${PILL_WIDTH}px`,
    "--ear": `${EAR}px`,
    "--ear-y": `${pillHeight / 2}px`,
    "--box-width": `${OPEN_WIDTH}px`,
    "--box-height": `${OPEN_HEIGHT}px`,
  } as CSSProperties;
  const platform = appInfo.status === "ready" ? appInfo.info.platform : "darwin";
  const shortcutLabel = voiceStatus ? formatAccelerator(voiceStatus.accelerator, platform) : null;
  const level = { "--level": voice.level } as CSSProperties;

  // The eyes blink once to show a task was heard.
  const acknowledge = () => {
    setAcknowledging(true);
    setTimeout(() => setAcknowledging(false), 140);
  };

  return (
    <main
      className={`${styles.stage} ${notch.open ? styles.open : ""} ${notch.caption ? styles.captioned : ""}`}
      onPointerEnter={notch.pointerEnter}
      onPointerLeave={notch.pointerLeave}
      style={{ ...geometry, ...shapes }}
    >
      <svg className={styles.shape} viewBox={`0 0 ${OPEN_WIDTH} ${OPEN_HEIGHT}`} aria-hidden="true">
        <path />
      </svg>
      {/* While voice is busy (thinking too) the eyes look toward the right ear, where the waveform is. */}
      <Eyes glance={bars ? 1 : idle.glance} blinking={idle.blinking || acknowledging} />
      {/* Always mounted so it can fade out; starting has no phase class, so the bars sit flat until the
          microphone delivers its first frame. */}
      <span
        className={`${styles.wave} ${bars ? `${styles.on} ${styles[bars] ?? ""}` : ""}`}
        style={level}
        aria-hidden="true"
      >
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      {/* macOS draws its own dot by the notch while the mic is on, so a healthy link shows nothing; only a broken one leaves a mark. */}
      {status.tone === "fault" && !bars && <span className={styles.fault} aria-hidden="true" />}
      <p className={styles.caption} aria-hidden="true">
        {notch.caption ? caption : null}
      </p>
      <p className="sr-only" role="status">
        {/* Reze's state while busy, its whole answer once spoken (not every few words as it streams); otherwise the app's */}
        {bars ? `Reze: ${SPOKEN_PHASE[bars]}` : caption ? `Reze: ${voice.answer || caption}` : `Playful AI: ${status.label}`}
      </p>
      <TaskPanel
        key={notch.open ? "open" : "closed"}
        open={notch.open}
        shortcutLabel={shortcutLabel}
        line={{ voice, status: voiceStatus, label: shortcutLabel, platform, micDenied: voice.micDenied }}
        focusRequests={notch.focusRequests}
        onAsk={acknowledge}
        onFocus={notch.inputFocused}
        onBlur={notch.inputBlurred}
      />
    </main>
  );
}
