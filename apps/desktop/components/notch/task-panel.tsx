"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useBrainStatus } from "@/hooks/use-brain-status";
import { getDesktopApi } from "@/lib/desktop-api";
import { brainPrivacy, panelLine, type PanelAction, type PanelLineInput, keyErrorLine, voiceHint } from "@/lib/voice-copy";
import styles from "./notch.module.css";

type TaskPanelProps = {
  open: boolean;
  /** The voice shortcut as the OS writes it ("⌥ Space"); null until the main process answers. */
  shortcutLabel: string | null;
  /** What the line under the task box is made from (lib/voice-copy.ts panelLine); the panel adds its own state. */
  line: Omit<PanelLineInput, "reply" | "brain" | "keyEntry">;
  /** Changes each time the Dock asks for the task box to take focus. */
  focusRequests: number;
  onAsk: () => void;
  onFocus: () => void;
  onBlur: () => void;
};

function MicIcon() {
  return (
    <svg viewBox="0 0 12 12" fill="none" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
      <rect x="4" y="1" width="4" height="6.5" rx="2" />
      <path d="M2.5 6a3.5 3.5 0 0 0 7 0M6 9.5V11" />
    </svg>
  );
}

function EnterIcon() {
  return (
    <svg className={styles.enter} viewBox="0 0 12 12" fill="none" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 2.5v3.5a1.5 1.5 0 0 1-1.5 1.5H2.5M4.75 5.25 2.5 7.5l2.25 2.25" />
    </svg>
  );
}

/**
 * The open panel: one task box (or the key field, Groq or GLM, in its place) with the voice shortcut as a keycap at its
 * end, and one line under it (with at most one text button) only when there is something to say.
 */
export function TaskPanel({ open, shortcutLabel, line, focusRequests, onAsk, onFocus, onBlur }: TaskPanelProps) {
  const input = useRef<HTMLInputElement>(null);
  const keyField = useRef<HTMLInputElement>(null);
  const asked = useRef(0);
  const [task, setTask] = useState("");
  const [reply, setReply] = useState<PanelLineInput["reply"]>(null);
  const [brain, setBrain] = useBrainStatus();
  const [keyEntry, setKeyEntry] = useState<PanelLineInput["keyEntry"]>(null);
  const [keyError, setKeyError] = useState<string | undefined>(undefined);
  const editing = keyEntry !== null;
  const wasEditing = useRef(false);

  useEffect(() => {
    if (open && focusRequests > 0) input.current?.focus();
  }, [open, focusRequests]);

  // Swapping one field for the other moves focus with it, so the panel stays pinned open while typing.
  useEffect(() => {
    if (editing) keyField.current?.focus();
    else if (wasEditing.current) input.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  const ask = (event: FormEvent) => {
    event.preventDefault();
    if (!task.trim()) return;
    setTask("");
    onAsk();
    const api = getDesktopApi();
    // Outside the desktop app there is no brain. Inside it, main answers even without a key
    // ("I need a Groq key to answer…"), so typed and spoken tasks say the same thing.
    if (!api) return setReply("not-yet");
    const turn = ++asked.current; // a newer task replaces an older answer still on its way
    setReply("thinking");
    void api
      .ask(task)
      .catch(() => ({ ok: false as const, message: "Answers hit a snag. Try again." }))
      .then((result) => turn === asked.current && setReply(result));
  };

  const saveKey = (event: FormEvent) => {
    event.preventDefault();
    const field = keyField.current;
    if (!field) return;
    // The key lives only in the field until Return, then goes straight to main; it is never React state.
    const key = field.value;
    field.value = "";
    if (!key.trim()) return;
    void getDesktopApi()
      ?.setBrainKey(key)
      .then(
        (status) => {
          setBrain(status);
          setKeyEntry(null);
        },
        (error: unknown) => {
          setKeyError(keyErrorLine(error));
          setKeyEntry("invalid");
        },
      );
  };

  const cancelKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation(); // back to the task box; the panel stays open
    setKeyEntry(null);
  };

  const act = (request: PanelAction) => {
    const api = getDesktopApi();
    if (request === "add-key") return setKeyEntry("editing");
    if (request === "remove-key") return void api?.clearBrainKey().then(setBrain, () => {});
    void api?.requestVoiceAccess(request).catch(() => {});
  };

  const said = panelLine({ ...line, reply, brain, keyEntry, keyError });
  // What is sent to Groq: no longer a line of its own, but the box's tooltip (and accessible description).
  const privacy = brain?.configured || editing ? brainPrivacy(brain) : undefined;
  const action = said?.action;
  const ready = task.trim() !== "";

  return (
    <section className={styles.panel} aria-label="Playful AI" aria-hidden={!open} inert={!open}>
      {editing ? (
        <form className={styles.task} onSubmit={saveKey}>
          <input
            ref={keyField}
            className={styles.input}
            type="password"
            onKeyDown={cancelKey}
            onFocus={onFocus}
            onBlur={onBlur}
            placeholder="gsk_… or GLM key"
            title={privacy}
            aria-label="API key"
            aria-invalid={keyEntry === "invalid"}
            enterKeyHint="done"
            autoComplete="off"
            spellCheck={false}
          />
        </form>
      ) : (
        <form className={`${styles.task} ${shortcutLabel ? styles.capped : ""} ${ready ? styles.ready : ""}`} onSubmit={ask}>
          <input
            ref={input}
            className={styles.input}
            value={task}
            onChange={(event) => setTask(event.target.value)}
            onFocus={onFocus}
            onBlur={onBlur}
            placeholder="Ask Reze anything…"
            title={privacy}
            aria-label="Ask for a task"
            enterKeyHint="send"
            autoComplete="off"
            spellCheck={false}
          />
          {/* How to talk sits where Return will send: the keycap while empty, the Return glyph once typed. */}
          {shortcutLabel && (
            <span className={styles.keycap} title={voiceHint(line.status, shortcutLabel)}>
              <MicIcon />
              <kbd>{shortcutLabel}</kbd>
            </span>
          )}
          <EnterIcon />
        </form>
      )}
      {/* Always mounted, so the status region is in place before it has words to announce. */}
      <div className={`${styles.hint} ${said ? styles.said : ""} ${said?.strong ? styles.reply : ""}`}>
        {/* title: an answer longer than the line can be read in full on hover */}
        <span role="status" title={said?.text}>
          {said?.text}
        </span>
        {action && (
          <button type="button" className={styles.action} onClick={() => act(action.request)}>
            {action.label}
          </button>
        )}
      </div>
    </section>
  );
}
