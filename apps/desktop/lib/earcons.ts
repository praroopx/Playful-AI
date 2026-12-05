/** The little sounds voice makes: the microphone opening and closing, and something going wrong. */
export type Earcon = "listen-start" | "listen-stop" | "error";

/** Notes in Hz, played back to back; each note's length; the loudest the envelope gets (0-1). */
export const EARCONS: Record<Earcon, { notes: number[]; noteMs: number; peak: number; wave: OscillatorType }> = {
  "listen-start": { notes: [659.25, 880], noteMs: 60, peak: 0.1, wave: "sine" }, // E5 up to A5
  "listen-stop": { notes: [880, 659.25], noteMs: 50, peak: 0.08, wave: "sine" }, // A5 down to E5
  error: { notes: [220], noteMs: 150, peak: 0.1, wave: "triangle" }, // A3: low, with enough overtones for laptop speakers
};

/** Attack of each note. The envelope never jumps, so there is no click. */
const ATTACK_S = 0.008;
/** Exponential ramps cannot reach 0: this is silent enough. */
const SILENT = 0.0001;

/** How long after a sound ends the context is suspended. A running context keeps the audio device awake. */
const SLEEP_AFTER_MS = 100;

/** Synthesises the earcons with Web Audio (no files) in one context, opened on first use, suspended between sounds and closed on dispose. */
export class Earcons {
  private context: AudioContext | null = null;
  private disposed = false;
  private sleep: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly createContext: () => AudioContext) {}

  play(sound: Earcon): void {
    if (this.disposed) return;
    try {
      const context = (this.context ??= this.createContext());
      clearTimeout(this.sleep);
      if (context.state === "suspended") void context.resume().catch(() => {});
      const { notes, noteMs, peak, wave } = EARCONS[sound];
      const length = noteMs / 1000;
      let at = context.currentTime;
      for (const frequency of notes) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = wave;
        oscillator.frequency.setValueAtTime(frequency, at);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(peak, at + ATTACK_S);
        gain.gain.exponentialRampToValueAtTime(SILENT, at + length);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + length);
        at += length;
      }
      this.sleep = setTimeout(() => void context.suspend().catch(() => {}), (at - context.currentTime) * 1000 + SLEEP_AFTER_MS);
    } catch {
      // no audio device: the sounds are decoration, voice works without them
    }
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.sleep);
    void this.context?.close().catch(() => {});
    this.context = null;
  }
}
