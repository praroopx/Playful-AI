"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useAppInfo } from "@/hooks/use-app-info";
import { useAutomation } from "@/hooks/use-automation";
import { useConfirm } from "@/hooks/use-confirm";
import { useIdleLife } from "@/hooks/use-idle-life";
import { useNotch } from "@/hooks/use-notch";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useVoice } from "@/hooks/use-voice";
import { useVoiceStatus } from "@/hooks/use-voice-status";
import { useClosedPillHeight } from "@/hooks/use-window-size";
import { pausedAnnouncement, pausedCaption } from "@/lib/automation-copy";
import { bridgeStatus } from "@/lib/format";
import { notchPath } from "@/lib/notch-path";
import { formatAccelerator } from "@/lib/shortcut";
import { voiceCaption } from "@/lib/voice-copy";
import { ConfirmCard } from "./confirm-card";
import { Eyes } from "./eyes";
import styles from "./notch.module.css";
import { PausedCard } from "./paused-card";
import { TaskPanel } from "./task-panel";

// Keep in step with electron/notch-layout.ts (PILL_WIDTH, OPEN_SIZE, CAPTION_SIZE).
const PILL_WIDTH = 260;
const OPEN_WIDTH = 340;
const OPEN_HEIGHT = 106;
/** The caption, and the open panel while it is the bare task box with no line under it. */
const CAPTION_HEIGHT = 84;
/** The paused-task card (P4); keep in step with PAUSED_SIZE. */
const PAUSED_HEIGHT = 196;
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
  const [acknowledging, setAcknowledging] = useState(false);
  const [carryingOn, setCarryingOn] = useState(false);
  // The eyes blink once to show a task was heard, or that a task paused.
  const acknowledge = () => {
    setAcknowledging(true);
    setTimeout(() => setAcknowledging(false), 140);
  };
  // Carrying on after Continue: the eyes glance once toward the right ear, where the pause mark was.
  const automation = useAutomation({
    paused: acknowledge,
    resumed: () => {
      setCarryingOn(true);
      setTimeout(() => setCarryingOn(false), 700);
    },
  });
  const paused = automation.view.kind === "paused" ? automation.view : null;
  const voiceCap = voiceCaption(voice);
  // Voice wins the caption; otherwise the 4 s "Paused. You clicked." when a task pauses.
  const caption = voiceCap ?? (automation.justPaused ? pausedCaption(automation.justPaused) : null);
  const confirm = useConfirm();
  const asking = confirm.asking;
  const notch = useNotch(caption !== null, paused !== null, asking !== null);
  // In the open panel a confirmation (R5) comes first, then the paused card, then the task box.
  const card = paused !== null && notch.pausedCard && !asking;
  const appInfo = useAppInfo();
  const reduced = useReducedMotion();
  const idle = useIdleLife(!reduced);
  const status = bridgeStatus(appInfo);
  const voiceStatus = useVoiceStatus(notch.open);
  const bars = voice.phase in SPOKEN_PHASE ? (voice.phase as keyof typeof SPOKEN_PHASE) : null;
  const pillHeight = useClosedPillHeight(PILL_WIDTH);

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
    "--d-paused": `path("${notchPath(OPEN_WIDTH, PAUSED_HEIGHT)}")`,
  } as CSSProperties;
  const geometry = {
    "--pill": `${PILL_WIDTH}px`,
    "--ear": `${EAR}px`,
    "--ear-y": `${pillHeight / 2}px`,
    "--box-width": `${OPEN_WIDTH}px`,
    "--box-height": `${PAUSED_HEIGHT}px`,
  } as CSSProperties;
  const platform = appInfo.status === "ready" ? appInfo.info.platform : "darwin";
  const shortcutLabel = voiceStatus ? formatAccelerator(voiceStatus.accelerator, platform) : null;
  const level = { "--level": voice.level } as CSSProperties;

  // A task's last words stay in the line until a panel that showed them closes.
  const said = automation.view.kind === "said";
  const shownSaid = useRef(false);
  const { seen } = automation;
  useEffect(() => {
    if (said && notch.open) shownSaid.current = true;
    else if (said && shownSaid.current) {
      shownSaid.current = false;
      seen();
    }
  }, [said, notch.open, seen]);
  const taskLine =
    automation.view.kind === "running"
      ? { text: "Carrying on. Esc stops.", strong: false }
      : automation.view.kind === "said"
        ? { text: automation.view.text, strong: true }
        : null;

  return (
    <main
      className={`${styles.stage} ${notch.open ? styles.open : ""} ${notch.caption ? styles.captioned : ""} ${card ? styles.carded : ""} ${asking ? styles.confirming : ""}`}
      onPointerEnter={notch.pointerEnter}
      onPointerLeave={notch.pointerLeave}
      style={{ ...geometry, ...shapes }}
    >
      <svg className={styles.shape} viewBox={`0 0 ${OPEN_WIDTH} ${PAUSED_HEIGHT}`} aria-hidden="true">
        <path />
      </svg>
      {/* While voice is busy (thinking too) the eyes look toward the right ear, where the waveform is. */}
      <Eyes glance={bars || carryingOn ? 1 : idle.glance} blinking={idle.blinking || acknowledging} />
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
      {/* A paused task: a still pause mark in the right ear (voice's waveform comes first, then this, then the fault ring). */}
      <span className={`${styles.pauseMark} ${paused && !bars && !notch.caption ? styles.on : ""}`} aria-hidden="true">
        <i />
        <i />
      </span>
      {status.tone === "fault" && !bars && !paused && <span className={styles.fault} aria-hidden="true" />}
      <p className={styles.caption} aria-hidden="true">
        {notch.caption ? caption : null}
      </p>
      <p className="sr-only" role="status">
        {/* Reze's state while busy, its whole answer once spoken (not every few words as it streams); otherwise the app's */}
        {bars
          ? `Reze: ${SPOKEN_PHASE[bars]}`
          : voiceCap
            ? `Reze: ${voice.answer || voiceCap}`
            : paused && !card && !asking
              ? pausedAnnouncement(paused.task)
              : `Playful AI: ${status.label}`}
      </p>
      {paused && (
        <PausedCard
          open={card}
          task={paused.task}
          sending={paused.sending}
          onResume={(uncertain) => automation.resume(paused.task.id, uncertain)}
          onStop={() => automation.stop(paused.task.id)}
          onClose={notch.close}
        />
      )}
      {asking && (
        <ConfirmCard
          open={notch.open}
          id={asking.id}
          text={asking.text}
          sending={asking.sending}
          keyName={platform === "darwin" ? "Return" : "Enter"}
          onAnswer={confirm.answer}
        />
      )}
      {/* A card takes the task box's place while it shows. */}
      {!card && !asking && (
        <TaskPanel
          key={notch.open ? "open" : "closed"}
          open={notch.open}
          shortcutLabel={shortcutLabel}
          line={{ voice, status: voiceStatus, label: shortcutLabel, platform, micDenied: voice.micDenied, task: taskLine }}
          focusRequests={notch.focusRequests}
          onAsk={acknowledge}
          onFocus={notch.inputFocused}
          onBlur={notch.inputBlurred}
        />
      )}
    </main>
  );
}
