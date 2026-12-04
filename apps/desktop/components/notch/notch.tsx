"use client";

import { useAppInfo } from "@/hooks/use-app-info";
import { useIdleLife } from "@/hooks/use-idle-life";
import { useReducedMotion } from "@/hooks/use-reduced-motion";
import { useWindowSize } from "@/hooks/use-window-size";
import { bridgeStatus } from "@/lib/format";
import { notchPath } from "@/lib/notch-path";
import { Eyes } from "./eyes";
import styles from "./notch.module.css";

/** The notch pill: eyes on the left of the notch, a status dot on the right. */
export function Notch() {
  const appInfo = useAppInfo();
  const reduced = useReducedMotion();
  const idle = useIdleLife(!reduced);
  const status = bridgeStatus(appInfo);
  // The window is exactly the pill, so the window size is the shape's size.
  const { width, height } = useWindowSize({ width: 260, height: 32 });

  return (
    <main className={styles.pill}>
      <svg className={styles.shape} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <path d={notchPath(width, height)} />
      </svg>
      <Eyes glance={idle.glance} blinking={idle.blinking} />
      {/* keyed by tone: a new status remounts the dot, so its arrival animation runs once per change */}
      <span key={status.tone} className={`${styles.dot} ${styles[status.tone]}`} aria-hidden="true" />
      <p className="sr-only" role="status">
        Playful AI: {status.label}
      </p>
    </main>
  );
}
