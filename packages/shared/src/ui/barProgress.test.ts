import { afterEach, expect, it, vi } from "vitest";
import type { QuantumBase } from "../engine/types";
import { barProgressAt, markCanonBeat } from "./barProgress";

// A 2 s bar of four beats, then one 10 s bar the analysis never split.
const short = { start: 0, duration: 2 };
const long = { start: 2, duration: 10 };
const beats = [
  ...[0, 0.5, 1, 1.5].map((start) => ({ start, duration: 0.5, parent: short })),
  { start: 2, duration: 10, parent: long },
] as QuantumBase[];

afterEach(() => {
  vi.useRealTimers();
});

it("reads the jukebox bar from the track position", () => {
  expect(barProgressAt("jukebox", 1.5, beats)).toBe(0.75);
});

it("counts beats before the first bar back from its downbeat", () => {
  const bar = { start: 0.5, duration: 2 };
  const pickup = [{ start: 0, duration: 0.5 }, { ...bar, parent: bar }] as QuantumBase[];
  expect(barProgressAt("jukebox", 0.25, pickup)).toBe(0.875);
});

it("splits a bar over 8 s into equal shorter ones", () => {
  expect(barProgressAt("jukebox", 2 + 10 / 4, beats)).toBeCloseTo(0.5);
});

it("reads the Autocanonizer bar from the time since its last beat", () => {
  vi.useFakeTimers({ toFake: ["performance"] });
  vi.advanceTimersByTime(3000);
  markCanonBeat();
  vi.advanceTimersByTime(250);
  expect(barProgressAt("autocanonizer", 2, beats)).toBeCloseTo(0.625);
});

it("reads the remix bar at 140 BPM", () => {
  expect(barProgressAt("wubmachine", (240 / 140) * 1.25, [])).toBeCloseTo(0.25);
});

it("has no progress without a position or bar data", () => {
  expect(barProgressAt("autocanonizer", null, beats)).toBeNull();
  expect(barProgressAt("jukebox", 1.5, [])).toBeNull();
});
