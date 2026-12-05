"use client";

import type { CSSProperties } from "react";
import styles from "./notch.module.css";

type EyesProps = {
  /** -1 (left), 0 or 1 (right). */
  glance: number;
  blinking: boolean;
};

/** The companion: two eyes that always sit in the notch's left ear, open or closed (placed in CSS). */
export function Eyes({ glance, blinking }: EyesProps) {
  return (
    <div className={`${styles.eyes} ${blinking ? styles.blinking : ""}`} aria-hidden="true">
      <div className={styles.look} style={{ "--glance": glance } as CSSProperties}>
        <span className={styles.eye} />
        <span className={styles.eye} />
      </div>
    </div>
  );
}
