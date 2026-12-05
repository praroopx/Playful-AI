"use client";

import type { CSSProperties } from "react";
import styles from "./notch.module.css";

type EyesProps = {
  /** Centre of the pair, in window pixels. */
  x: number;
  y: number;
  /** -1 (left), 0 or 1 (right). */
  glance: number;
  blinking: boolean;
};

/** The companion: two eyes that always sit in the notch's left ear, open or closed. */
export function Eyes({ x, y, glance, blinking }: EyesProps) {
  const place = { "--ex": `${x}px`, "--ey": `${y}px` } as CSSProperties;
  return (
    <div className={`${styles.eyes} ${blinking ? styles.blinking : ""}`} style={place} aria-hidden="true">
      <div className={styles.look} style={{ "--glance": glance } as CSSProperties}>
        <span className={styles.eye} />
        <span className={styles.eye} />
      </div>
    </div>
  );
}
