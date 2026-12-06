"use client";

import { useEffect, useRef, useState } from "react";
import { confirmKey } from "@/lib/confirm-state";
import styles from "./notch.module.css";

type ConfirmCardProps = {
  /** The window is open-sized, so the card is on screen. */
  open: boolean;
  id: string;
  /** What will happen, from main ("Click “Delete” in Mail"). */
  text: string;
  /** An answer was sent; the controls wait for main's confirm-closed. */
  sending: boolean;
  /** "Return" on macOS, "Enter" elsewhere. */
  keyName: string;
  onAnswer: (id: string, yes: boolean) => void;
};

/** Return counts only once the card has finished fading in (.panel: 140ms delay + 260ms), never a keypress meant for what was there before. */
const ARM_MS = 400;

/**
 * A sensitive step waits for the person (R5). Yes is only a fresh Return pressed while this card is shown in the
 * open panel: there is no yes button, no initial focus and no timer. Cancel and Escape say no.
 */
export function ConfirmCard({ open, id, text, sending, keyName, onAnswer }: ConfirmCardProps) {
  // The person approves only what they can read: when the text does not fit the card whole, Return never says yes.
  const ask = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  useEffect(() => {
    const el = ask.current;
    if (!el) return;
    const measure = new ResizeObserver(() => setCut(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1));
    measure.observe(el);
    return () => measure.disconnect();
  }, [text]);

  useEffect(() => {
    if (!open || sending) return;
    const onKey = (event: KeyboardEvent) => {
      const onControl = event.target instanceof Element && event.target.closest("button, input, textarea, select, a, [contenteditable]") !== null;
      const el = ask.current;
      const hidden = !el || el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1; // checked again at the key
      const yes = confirmKey(event, onControl);
      if (yes === null || (yes && hidden)) return;
      event.preventDefault();
      onAnswer(id, yes);
    };
    const arm = setTimeout(() => window.addEventListener("keydown", onKey), ARM_MS);
    return () => {
      clearTimeout(arm);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, sending, id, onAnswer]);

  return (
    <section className={`${styles.panel} ${styles.confirm}`} aria-label="Confirm step" aria-hidden={!open} inert={!open}>
      <p className="sr-only" role="status">
        {open ? `Reze wants to: ${text}. Click this card, then press ${keyName} to go ahead, or Escape to cancel.` : ""}
      </p>
      <p ref={ask} className={styles.ask} title={text}>
        {text}
      </p>
      <p className={styles.go} aria-busy={sending}>
        {cut ? (
          <span>Too long to show here, so I won’t do it.</span>
        ) : (
          <>
            <span>Click here, then</span>
            <kbd className={styles.key}>{keyName}</kbd>
            <span>to go ahead</span>
          </>
        )}
        <button type="button" className={`${styles.action} ${styles.stop}`} disabled={sending} onClick={() => onAnswer(id, false)} title="Cancel (Esc)">
          Cancel
        </button>
      </p>
    </section>
  );
}
