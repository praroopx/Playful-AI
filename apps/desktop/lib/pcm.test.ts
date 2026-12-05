import { describe, expect, test } from "bun:test";
import { MAX_CHUNK_SAMPLES, MAX_UTTERANCE_SAMPLES } from "@desktop-agent/shared";
import { ChunkBuffer, downsample, rmsLevel } from "./pcm";

describe("downsample", () => {
  test("48 kHz to 16 kHz keeps a third of the samples, averaging each group", () => {
    const out = downsample(new Float32Array([0.3, 0.3, 0.3, -0.6, 0, 0]), 48_000);
    expect(out.length).toBe(2);
    expect(out[0]).toBeCloseTo(0.3);
    expect(out[1]).toBeCloseTo(-0.2);
  });

  test("a 128-sample worklet frame at 44.1 kHz becomes 46 samples", () => {
    expect(downsample(new Float32Array(128), 44_100).length).toBe(46);
  });

  test("returns a copy when the rates match", () => {
    const input = new Float32Array([0.1, -0.2]);
    const out = downsample(input, 16_000);
    expect(out).toEqual(input);
    expect(out).not.toBe(input);
  });

  test("clamps to [-1, 1] and zeroes non-finite samples", () => {
    expect(Array.from(downsample(new Float32Array([2, -3, NaN]), 16_000))).toEqual([1, -1, 0]);
  });

  test("an empty frame stays empty", () => {
    expect(downsample(new Float32Array(0), 48_000).length).toBe(0);
  });
});

describe("rmsLevel", () => {
  test("silence is 0, full scale is 1", () => {
    expect(rmsLevel(new Float32Array(128))).toBe(0);
    expect(rmsLevel(new Float32Array(0))).toBe(0);
    expect(rmsLevel(new Float32Array(128).fill(1))).toBe(1);
  });

  test("normal speech (RMS ~0.05) shows clearly, room noise (~0.001) barely", () => {
    expect(rmsLevel(new Float32Array(128).fill(0.05))).toBeGreaterThan(0.5);
    expect(rmsLevel(new Float32Array(128).fill(0.001))).toBeLessThan(0.1);
  });
});

describe("ChunkBuffer", () => {
  test("emits full chunks of MAX_CHUNK_SAMPLES and flushes the remainder", () => {
    const buffer = new ChunkBuffer();
    expect(buffer.push(new Float32Array(MAX_CHUNK_SAMPLES - 1))).toEqual([]);
    const chunks = buffer.push(new Float32Array(MAX_CHUNK_SAMPLES + 3).fill(0.5));
    expect(chunks.map((c) => c.length)).toEqual([MAX_CHUNK_SAMPLES, MAX_CHUNK_SAMPLES]);
    expect(chunks[0][MAX_CHUNK_SAMPLES - 1]).toBe(0.5);
    expect(buffer.flush()?.length).toBe(2);
    expect(buffer.flush()).toBeNull();
  });

  test("emitted chunks do not share memory with the buffer", () => {
    const buffer = new ChunkBuffer();
    const [first] = buffer.push(new Float32Array(MAX_CHUNK_SAMPLES).fill(0.25));
    buffer.push(new Float32Array(MAX_CHUNK_SAMPLES).fill(-0.25));
    expect(first[0]).toBe(0.25);
  });

  test("never passes MAX_UTTERANCE_SAMPLES in total and reports the cap", () => {
    const buffer = new ChunkBuffer();
    let total = 0;
    for (let i = 0; i < MAX_UTTERANCE_SAMPLES / 1000 + 50; i++) {
      for (const chunk of buffer.push(new Float32Array(1000))) total += chunk.length;
    }
    total += buffer.flush()?.length ?? 0;
    expect(total).toBe(MAX_UTTERANCE_SAMPLES);
    expect(buffer.capped).toBe(true);
  });

  test("is not capped under the limit", () => {
    const buffer = new ChunkBuffer();
    buffer.push(new Float32Array(10));
    expect(buffer.capped).toBe(false);
  });
});
