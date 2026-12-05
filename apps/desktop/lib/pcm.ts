import { MAX_CHUNK_SAMPLES, MAX_UTTERANCE_SAMPLES, VOICE_SAMPLE_RATE } from "@desktop-agent/shared";

const clamp = (s: number) => (Number.isFinite(s) ? Math.min(1, Math.max(-1, s)) : 0);

/**
 * Resamples one frame by averaging each output sample's source span (a cheap low-pass), then clamps to
 * [-1, 1] so every sample passes main's chunk validation.
 * shortcut: stateless per frame, so a rate that does not divide the frame drifts under 1%; the hook
 * asks for a 16 kHz AudioContext so this is normally a copy. Carry the remainder if pitch ever matters.
 */
export function downsample(input: Float32Array, fromRate: number, toRate = VOICE_SAMPLE_RATE): Float32Array {
  if (fromRate === toRate) return input.map(clamp);
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.round(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.min(Math.floor(i * ratio), input.length - 1);
    const end = Math.max(start + 1, Math.min(input.length, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = clamp(sum / (end - start));
  }
  return out;
}

/** Loudness 0-1 on a -60..-10 dBFS scale, so speech (around -26 dBFS) fills most of the meter. */
export function rmsLevel(frame: Float32Array): number {
  if (frame.length === 0) return 0;
  let sum = 0;
  for (const s of frame) sum += s * s;
  const rms = Math.sqrt(sum / frame.length);
  if (rms === 0) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 50));
}

/** Collects 16 kHz samples into chunks main accepts; stops taking samples at MAX_UTTERANCE_SAMPLES. */
export class ChunkBuffer {
  private pending = new Float32Array(MAX_CHUNK_SAMPLES);
  private filled = 0;
  private total = 0;

  /** True once the utterance limit was reached; later samples are dropped. */
  get capped(): boolean {
    return this.total >= MAX_UTTERANCE_SAMPLES;
  }

  /** Adds samples; returns any chunks that are now full (each MAX_CHUNK_SAMPLES long). */
  push(samples: Float32Array): Float32Array[] {
    const chunks: Float32Array[] = [];
    let taken = 0;
    const room = Math.min(samples.length, MAX_UTTERANCE_SAMPLES - this.total);
    while (taken < room) {
      const n = Math.min(room - taken, MAX_CHUNK_SAMPLES - this.filled);
      this.pending.set(samples.subarray(taken, taken + n), this.filled);
      this.filled += n;
      taken += n;
      if (this.filled === MAX_CHUNK_SAMPLES) {
        chunks.push(this.pending.slice());
        this.filled = 0;
      }
    }
    this.total += room;
    return chunks;
  }

  /** The partial chunk still held, or null when empty. */
  flush(): Float32Array | null {
    if (this.filled === 0) return null;
    const rest = this.pending.slice(0, this.filled);
    this.filled = 0;
    return rest;
  }
}
