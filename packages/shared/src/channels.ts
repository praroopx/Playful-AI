/**
 * Every IPC channel name lives here so main, preload and renderer can't drift apart.
 * Kept free of zod so the sandboxed preload can import it without bundling a validator.
 */
export const IPC_CHANNELS = {
  getAppInfo: "app:get-info",
  /** renderer → main: the voice shortcut, hold or toggle mode, and whether the models are installed. */
  getVoiceStatus: "voice:get-status",
  /** renderer → main: size the notch window for the closed pill, the voice caption or the open panel. */
  setNotchMode: "notch:set-mode",
  /** main → renderer: the Dock asked the panel to open with the task box focused. */
  notchOpenRequested: "notch:open-requested",
  /** main → renderer: one VoiceEvent (listening, stopped, heard, speaking, …). */
  voiceEvent: "voice:event",
  /** renderer → main (fire and forget): one chunk of 16 kHz microphone audio. */
  voiceAudio: "voice:audio",
  /** renderer → main: the microphone is stopped and every chunk was sent; transcribe now. */
  voiceAudioEnd: "voice:audio-end",
  /** renderer → main: the microphone failed during a turn; end it. */
  voiceCancel: "voice:cancel",
  /** renderer → main: open the Accessibility prompt or the microphone privacy settings. */
  voiceRequestAccess: "voice:request-access",
  /** renderer → main: whether a Groq key is set (never the key). */
  getBrainStatus: "brain:get-status",
  /** renderer → main: save (encrypted) a Groq key, or delete the saved key. */
  setBrainKey: "brain:set-key",
  clearBrainKey: "brain:clear-key",
  /** renderer → main: a typed task for the AI brain; returns the answer text. */
  brainAsk: "brain:ask",
  /** main → renderer: Cooperative Control: a task paused because the user took over, resumed, or ended. */
  automationEvent: "automation:event",
  /** renderer → main: Continue a paused task (its id, and the answer about an uncertain step). Main decides. */
  automationResume: "automation:resume",
  /** renderer → main: Stop a paused task for good. */
  automationStop: "automation:stop",
  automationConfirm: "automation:confirm",
} as const;
