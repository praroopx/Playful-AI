"use client";

import type { KeyboardEvent } from "react";
import type { PausedTask } from "@/lib/automation-state";
import { pausedAnnouncement, reasonSentence, stepRows, untilLabel } from "@/lib/automation-copy";
import styles from "./notch.module.css";

type PausedCardProps = {
  open: boolean;
  task: PausedTask;
  /** A choice was sent; the controls wait for main. */
  sending: boolean;
  onResume: (uncertain?: "happened" | "redo") => void;
  onStop: () => void;
  /** Hides the panel only; the task stays paused. */
  onClose: () => void;
};

const Check = () => (
  <svg className={styles.rowIcon} viewBox="0 0 12 12" fill="none" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6.4 4.8 8.7 9.5 3.6" />
  </svg>
);
const Arrow = () => (
  <svg className={styles.rowIcon} viewBox="0 0 12 12" fill="none" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6h7M6.5 3l3 3-3 3" />
  </svg>
);

/** Return confirms sensitive actions elsewhere in the panel, so here it presses nothing: a click, or Tab then Space. */
const noReturn = (event: KeyboardEvent) => {
  if (event.key === "Enter") event.preventDefault();
};

/**
 * The paused task (Cooperative Control, P4): why it paused, what is done and what is left, the question about an
 * uncertain step, and the person's explicit choices. Nothing here acts on its own: no default button, no initial
 * focus, no timer.
 */
export function PausedCard({ open, task, sending, onResume, onStop, onClose }: PausedCardProps) {
  const rows = stepRows(task.done, task.left, task.question !== undefined);
  const lastNext = rows.next.length - 1;
  return (
    <section className={`${styles.panel} ${styles.card}`} aria-label="Paused task" aria-hidden={!open} inert={!open} onKeyDown={noReturn}>
      <p className="sr-only" role="status">
        {open ? pausedAnnouncement(task) : ""}
      </p>
      <p className={styles.reason} title={reasonSentence(task.reason)}>
        {reasonSentence(task.reason)}
      </p>
      <span className={styles.until}>{untilLabel(task.until)}</span>
      <button type="button" className={styles.close} onClick={onClose} aria-label="Close panel" title="Close panel (the task stays paused)">
        <svg viewBox="0 0 12 12" fill="none" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
          <path d="M3 3l6 6M9 3 3 9" />
        </svg>
      </button>

      <ol className={styles.steps} aria-hidden="true">
        {rows.done.map((step, i) => (
          <li key={`d${i}`} className={styles.doneRow} title={step}>
            <Check />
            <span>{step}</span>
            {i === 0 && rows.earlier > 0 && <em>+{rows.earlier} earlier</em>}
          </li>
        ))}
        {rows.next.map((step, i) => (
          <li key={`n${i}`} className={styles.nextRow} title={step}>
            <Arrow />
            <span>{step}</span>
            {i === lastNext && rows.more > 0 && <em>+{rows.more} more</em>}
          </li>
        ))}
      </ol>
      {/* The whole lists, for screen readers (up to 20 each). */}
      <div className="sr-only">
        <p>Done:</p>
        <ol>{task.done.length ? task.done.map((step, i) => <li key={i}>{step}</li>) : <li>Nothing yet.</li>}</ol>
        <p>Left:</p>
        <ol>{task.left.length ? task.left.map((step, i) => <li key={i}>{step}</li>) : <li>Nothing.</li>}</ol>
      </div>

      {task.question && (
        <p className={styles.question} title={task.question}>
          {task.question}
        </p>
      )}

      <div className={styles.controls} aria-busy={sending}>
        {task.question ? (
          <>
            <button type="button" className={styles.solid} disabled={sending} onClick={() => onResume("happened")}>
              Yes, skip it
            </button>
            <button type="button" className={styles.solid} disabled={sending} onClick={() => onResume("redo")}>
              No, do it again
            </button>
          </>
        ) : (
          <button type="button" className={styles.solid} disabled={sending} onClick={() => onResume()}>
            Continue
          </button>
        )}
        <button type="button" className={`${styles.action} ${styles.stop}`} disabled={sending} onClick={onStop}>
          Stop
        </button>
      </div>
    </section>
  );
}
