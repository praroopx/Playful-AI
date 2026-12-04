"use client";

import type { CSSProperties } from "react";
import styles from "./notch.module.css";

/** The companion: two eyes in the notch's left ear. `glance` is -1 (left), 0 or 1 (right). */
export function Eyes({ glance, blinking }: { glance: number; blinking: boolean }) {
  return (
    <div
      className={`${styles.eyes} ${blinking ? styles.blinking : ""}`}
      style={{ "--glance": glance } as CSSProperties}
      aria-hidden="true"
    >
      <span className={styles.eye} />
      <span className={styles.eye} />
    </div>
  );
}
