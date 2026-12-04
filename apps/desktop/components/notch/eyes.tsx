"use client";

import type { CSSProperties } from "react";
import styles from "./notch.module.css";

type EyesProps = {
  /** Centre of the pair, in window pixels, and its scale. */
  x: number;
  y: number;
  scale: number;
  /** -1 (left), 0 or 1 (right). */
  glance: number;
  blinking: boolean;
};

/** The companion: two eyes that sit in the notch's left ear and travel into the open panel. */
export function Eyes({ x, y, scale, glance, blinking }: EyesProps) {
  const place = { "--ex": `${x}px`, "--ey": `${y}px`, "--es": scale } as CSSProperties;
  return (
    <div className={`${styles.eyes} ${blinking ? styles.blinking : ""}`} style={place} aria-hidden="true">
      <div className={styles.look} style={{ "--glance": glance } as CSSProperties}>
        <span className={styles.eye} />
        <span className={styles.eye} />
      </div>
    </div>
  );
}
