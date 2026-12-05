"use client";

import { useState, type CSSProperties } from "react";
import { useAppInfo } from "@/hooks/use-app-info";
import { useIdleLife } from "@/hooks/use-idle-life";
import { useNotch } from "@/hooks/use-notch";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useVoice } from "@/hooks/use-voice";
import { useVoiceStatus } from "@/hooks/use-voice-status";
import { useClosedPillHeight, useWindowSize } from "@/hooks/use-window-size";
import { bridgeStatus } from "@/lib/format";
import { notchPath } from "@/lib/notch-path";
import { formatAccelerator } from "@/lib/shortcut";
import { voiceCaption } from "@/lib/voice-copy";
import { Eyes } from "./eyes";
import styles from "./notch.module.css";
import { TaskPanel } from "./task-panel";

// Keep in step with electron/notch-layout.ts (PILL_WIDTH, OPEN_SIZE, CAPTION_SIZE).
const PILL_WIDTH = 260;
const OPEN_WIDTH = 400;
const OPEN_HEIGHT = 156;
const CAPTION_HEIGHT = 92;
/** Screen-reader words for each voice phase. */
const SPOKEN_PHASE = {
  starting: "Opening the microphone",
  listening: "Listening",
  transcribing: "Working out what you said",
  speaking: "Replying",
} as const;
/** Ear centres, measured from the pill's edges. The eyes and the dot stay in their ears, open or closed. */
const EAR = 22;

/**
 * The notch: a pill with eyes and a status dot that opens into a short task panel on hover. Holding
 * the voice shortcut turns the dot into level bars; what was heard shows as a caption under the pill.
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
  const { width, height } = useWindowSize({ width: PILL_WIDTH, height: 32 });
  const pillHeight = useClosedPillHeight(PILL_WIDTH);
  const [acknowledging, setAcknowledging] = useState(false);

  // While the window is wider than the pill, the pill is centred inside it. The SVG origin moves with
  // the window (viewBox below), so the path only changes when the panel opens or closes: a window
  // resize never animates as a slide.
  const offset = (width - PILL_WIDTH) / 2;
  const d = notch.open
    ? notchPath(OPEN_WIDTH, OPEN_HEIGHT, -offset)
    : notch.caption
      ? notchPath(OPEN_WIDTH, CAPTION_HEIGHT, -offset)
      : notchPath(PILL_WIDTH, pillHeight);
  const ear = { y: pillHeight / 2, left: offset + EAR, right: offset + PILL_WIDTH - EAR };
  const dot = { "--dx": `${ear.right}px`, "--dy": `${ear.y}px` } as CSSProperties;
  const platform = appInfo.status === "ready" ? appInfo.info.platform : "darwin";
  const shortcutLabel = voiceStatus ? formatAccelerator(voiceStatus.accelerator, platform) : null;
  // Bars: tallest in the middle, each never below a resting height.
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
    >
      <svg className={styles.shape} viewBox={`${-offset} 0 ${width} ${height}`} aria-hidden="true">
        <path style={{ d: `path("${d}")` } as CSSProperties} />
      </svg>
      {/* While voice is busy the eyes look toward the right ear, where the bars are. */}
      <Eyes x={ear.left} y={ear.y} glance={bars ? 1 : idle.glance} blinking={idle.blinking || acknowledging} />
      {bars ? (
        /* starting has no class: the bars sit flat until the microphone delivers its first frame */
        <span className={`${styles.bars} ${styles[bars] ?? ""}`} style={{ ...dot, ...level }} aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      ) : (
        /* keyed by tone: a new status remounts the dot, so its arrival animation runs once per change */
        <span key={status.tone} className={`${styles.dot} ${styles[status.tone]}`} style={dot} aria-hidden="true" />
      )}
      <p className={styles.caption} aria-hidden="true">
        {notch.caption ? caption : null}
      </p>
      <p className="sr-only" role="status">
        {bars ? `Playful AI: ${SPOKEN_PHASE[bars]}` : caption ? `Playful AI: ${caption}` : `Playful AI: ${status.label}`}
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
