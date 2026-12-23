import { describe, expect, it } from "vitest";
import { downsampleToInt16 } from "./audio";

describe("downsampleToInt16", () => {
  it("passes through when the output rate is not lower", () => {
    const input = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const out = downsampleToInt16(input, 16000, 16000);
    expect(Array.from(out)).toEqual([0, 16383, -16384, 32767, -32768]);
  });

  it("divides the sample count by the rate ratio", () => {
    const input = new Float32Array(4800).fill(0.25);
    const out = downsampleToInt16(input, 48000, 16000);
    expect(out).toHaveLength(1600);
    expect(out[0]).toBe(Math.trunc(0.25 * 32767));
  });

  it("averages samples in each window", () => {
    // 4 samples at 4 Hz -> 1 sample at 1 Hz: average of [1, 0, -1, 0] = 0
    const input = new Float32Array([1, 0, -1, 0]);
    const out = downsampleToInt16(input, 4, 1);
    expect(Array.from(out)).toEqual([0]);
  });

  it("clamps values outside [-1, 1]", () => {
    const input = new Float32Array([5, -5]);
    const out = downsampleToInt16(input, 8000, 8000);
    expect(out[0]).toBe(32767);
    expect(out[1]).toBe(-32768);
  });

  it("returns an empty array for empty input", () => {
    expect(downsampleToInt16(new Float32Array(0), 48000, 16000)).toHaveLength(0);
  });
});
