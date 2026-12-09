import { describe, expect, it } from "vitest";
import { barCountForWidth, buildBarBinRanges } from "./SpectrumStrip";

describe("buildBarBinRanges", () => {
  it("returns one non-overlapping, ascending range per bar within bounds", () => {
    const ranges = buildBarBinRanges(40, 1024, 48000);
    expect(ranges).toHaveLength(40);
    for (let i = 0; i < ranges.length; i += 1) {
      const [start, end] = ranges[i];
      expect(start).toBeLessThanOrEqual(end);
      expect(end).toBeLessThan(1024);
      if (i > 0) {
        expect(start).toBeGreaterThan(ranges[i - 1][1]);
      }
    }
  });

  it("gives higher bars wider bin spans on the log scale", () => {
    const ranges = buildBarBinRanges(40, 1024, 48000);
    const lowSpan = ranges[1][1] - ranges[1][0];
    const highSpan = ranges[38][1] - ranges[38][0];
    expect(highSpan).toBeGreaterThan(lowSpan);
  });
});

describe("barCountForWidth", () => {
  it("gives one bar per 16 px within 24 to 64 bars", () => {
    expect(barCountForWidth(375)).toBe(24);
    expect(barCountForWidth(800)).toBe(50);
    expect(barCountForWidth(1920)).toBe(64);
  });
});
