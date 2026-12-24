// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBarPulse } from "./useBarPulse";

const DURATION = 1000;
const getBarProgress = vi.fn<() => number | null>();
const pulse = { currentTime: -1, effect: { getTiming: () => ({ duration: DURATION }) } };
const ref = { current: { getAnimations: () => [pulse] } as unknown as HTMLElement };
let frame: FrameRequestCallback = () => undefined;

// One animation frame per reading; returns the pulse position after each, 0 to 1.
const play = (...readings: (number | null)[]) =>
  readings.map((progress) => {
    getBarProgress.mockReturnValue(progress);
    frame(0);
    return Math.round(pulse.currentTime) / DURATION;
  });

beforeEach(() => {
  pulse.currentTime = -DURATION;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

afterEach(() => vi.unstubAllGlobals());

it("fades in from muted to the second downbeat, then takes two bars per pulse", () => {
  renderHook(() => useBarPulse(ref, getBarProgress));
  expect(play(0.5, 0.9, 0.2, 0.6, 0, 0.5, 0.9, 0, 0.5, 0.9, 0)).toEqual([
    0, 0.133, 0.233, 0.367, 0.5, 0.75, 0.95, 0, 0.25, 0.45, 0.5,
  ]);
});

it("does not count a small jump back as a new bar", () => {
  renderHook(() => useBarPulse(ref, getBarProgress));
  expect(play(0.5, 0.4, 0.8)).toEqual([0, 0, 0.1]);
});

it("keeps the first accent on time after a long jump ahead", () => {
  renderHook(() => useBarPulse(ref, getBarProgress));
  expect(play(0.05, 0.24, 0.76)).toEqual([0, 0.049, 0.182]);
});

it("syncs when bar data arrives after the pulse starts", () => {
  renderHook(() => useBarPulse(ref, getBarProgress));
  expect(play(null, null, 0.5)).toEqual([-1, -1, 0]);
});

it("keeps the beat count when a reading slips back over the downbeat", () => {
  renderHook(() => useBarPulse(ref, getBarProgress));
  expect(play(0.5, 0.9, 0.3, 0.7, 0, 0.99, 0)).toEqual([
    0, 0.133, 0.267, 0.4, 0.5, 0.497, 0.5,
  ]);
});

it("stops before passive effects run, while the animation is still live", () => {
  const order: string[] = [];
  vi.stubGlobal("cancelAnimationFrame", () => order.push("stopped"));
  const { rerender } = renderHook(
    ({ pulsing }) => {
      useEffect(() => () => void order.push("passive"), [pulsing]);
      useBarPulse(ref, pulsing ? getBarProgress : null);
    },
    { initialProps: { pulsing: true } },
  );
  rerender({ pulsing: false });
  expect(order).toEqual(["stopped", "passive"]);
});
