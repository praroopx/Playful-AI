"use client";

import { useState, type CSSProperties } from "react";
import { useAppInfo } from "@/hooks/use-app-info";
import { useIdleLife } from "@/hooks/use-idle-life";
import { useNotch } from "@/hooks/use-notch";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useVoiceShortcut } from "@/hooks/use-voice-shortcut";
import { useClosedPillHeight, useWindowSize } from "@/hooks/use-window-size";
import { bridgeStatus } from "@/lib/format";
import { notchPath } from "@/lib/notch-path";
import { formatAccelerator } from "@/lib/shortcut";
import { Eyes } from "./eyes";
import styles from "./notch.module.css";
import { TaskPanel } from "./task-panel";

// Keep in step with electron/notch-layout.ts (PILL_WIDTH, OPEN_SIZE).
const PILL_WIDTH = 260;
const OPEN_WIDTH = 400;
const OPEN_HEIGHT = 156;
/** Ear centres, measured from the pill's edges. */
const EAR = 22;
/** Where the eyes sit in the open panel, beside the greeting. */
const OPEN_EYES = { x: 38, y: 58, scale: 1.6 };

/** The notch: a pill with eyes and a status dot that opens into a short task panel on hover. */
export function Notch() {
  const notch = useNotch();
  const appInfo = useAppInfo();
  const reduced = useReducedMotion();
  const idle = useIdleLife(!reduced);
  const status = bridgeStatus(appInfo);
  const shortcut = useVoiceShortcut();
  const { width, height } = useWindowSize({ width: PILL_WIDTH, height: 32 });
  const pillHeight = useClosedPillHeight(PILL_WIDTH);
  const [acknowledging, setAcknowledging] = useState(false);

  // While the window is wider than the pill, the closed pill is drawn centred inside it.
  const offset = (width - PILL_WIDTH) / 2;
  const d = notch.open ? notchPath(OPEN_WIDTH, OPEN_HEIGHT) : notchPath(PILL_WIDTH, pillHeight, offset);
  const eyes = notch.open ? OPEN_EYES : { x: offset + EAR, y: pillHeight / 2, scale: 1 };
  const dot = { "--dx": `${offset + PILL_WIDTH - EAR}px`, "--dy": `${pillHeight / 2}px` } as CSSProperties;
  const platform = appInfo.status === "ready" ? appInfo.info.platform : "darwin";

  // The eyes blink once to show a task was heard.
  const acknowledge = () => {
    setAcknowledging(true);
    setTimeout(() => setAcknowledging(false), 140);
  };

  return (
    <main
      className={`${styles.stage} ${notch.open ? styles.open : ""}`}
      onPointerEnter={notch.pointerEnter}
      onPointerLeave={notch.pointerLeave}
    >
      <svg className={styles.shape} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <path style={{ d: `path("${d}")` } as CSSProperties} />
      </svg>
      <Eyes {...eyes} glance={idle.glance} blinking={idle.blinking || acknowledging} />
      {/* keyed by tone: a new status remounts the dot, so its arrival animation runs once per change */}
      <span key={status.tone} className={`${styles.dot} ${styles[status.tone]}`} style={dot} aria-hidden="true" />
      <p className="sr-only" role="status">
        Playful AI: {status.label}
      </p>
      <TaskPanel
        key={notch.open ? "open" : "closed"}
        open={notch.open}
        shortcutLabel={shortcut ? formatAccelerator(shortcut.accelerator, platform) : null}
        shortcutRegistered={shortcut?.registered ?? false}
        focusRequests={notch.focusRequests}
        onAsk={acknowledge}
        onFocus={notch.inputFocused}
        onBlur={notch.inputBlurred}
      />
    </main>
  );
}
