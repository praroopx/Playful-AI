"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import styles from "./notch.module.css";

type TaskPanelProps = {
  open: boolean;
  /** The voice shortcut as the OS writes it ("⌥ Space"); null until the main process answers. */
  shortcutLabel: string | null;
  shortcutRegistered: boolean;
  /** Changes each time the shortcut asks for the task box to take focus. */
  focusRequests: number;
  onAsk: () => void;
  onFocus: () => void;
  onBlur: () => void;
};

/** The agent cannot act yet, so asking gets an honest answer instead of a pretend one. */
export const NOT_YET_REPLY = "I can’t do tasks yet. My hands arrive in a later build.";

function MicIcon() {
  return (
    <svg viewBox="0 0 12 12" fill="none" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
      <rect x="4" y="1" width="4" height="6.5" rx="2" />
      <path d="M2.5 6a3.5 3.5 0 0 0 7 0M6 9.5V11" />
    </svg>
  );
}

/** The open panel: greeting, voice shortcut, task box, and one line under it. */
export function TaskPanel({ open, shortcutLabel, shortcutRegistered, focusRequests, onAsk, onFocus, onBlur }: TaskPanelProps) {
  const input = useRef<HTMLInputElement>(null);
  const [task, setTask] = useState("");
  const [replied, setReplied] = useState(false);

  useEffect(() => {
    if (open && focusRequests > 0) input.current?.focus();
  }, [open, focusRequests]);

  const ask = (event: FormEvent) => {
    event.preventDefault();
    if (!task.trim()) return;
    setTask("");
    setReplied(true);
    onAsk();
  };

  const hint = !shortcutLabel
    ? "Type a task and press Return."
    : shortcutRegistered
      ? `Press ${shortcutLabel} anywhere to open me. Voice is coming soon.`
      : `${shortcutLabel} is taken by another app, so it can’t open me yet.`;

  return (
    <section className={styles.panel} aria-label="Playful AI" aria-hidden={!open} inert={!open}>
      <h1 className={styles.greeting}>Hi, I’m Playful.</h1>
      {shortcutLabel && (
        <span className={styles.chip} title="Voice control shortcut">
          <MicIcon />
          {shortcutLabel}
        </span>
      )}
      <form className={styles.task} onSubmit={ask}>
        <input
          ref={input}
          className={styles.input}
          value={task}
          onChange={(event) => setTask(event.target.value)}
          onFocus={onFocus}
          onBlur={onBlur}
          placeholder="Ask for a task…"
          aria-label="Ask for a task"
          enterKeyHint="send"
          autoComplete="off"
          spellCheck={false}
        />
      </form>
      <p className={`${styles.hint} ${replied ? styles.reply : ""}`} role="status">
        {replied ? NOT_YET_REPLY : hint}
      </p>
    </section>
  );
}
