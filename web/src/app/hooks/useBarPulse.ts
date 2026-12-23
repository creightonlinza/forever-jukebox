import { useLayoutEffect, type RefObject } from "react";
import { getBarProgress } from "../playback/bar-progress";

// Drives the element's CSS pulse from playback: two bars per pulse, muted on one
// downbeat and accented on the next. The CSS timing runs while there is no bar data.
export function useBarPulse(ref: RefObject<HTMLElement>, pulsing: boolean) {
  // Layout effect: a write after the browser drops the animation would revive it.
  useLayoutEffect(() => {
    if (!pulsing) {
      return;
    }
    let pulse: Animation | undefined;
    let start: number | null = null;
    let last = 0;
    let bars = 0;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      pulse ??= ref.current?.getAnimations?.()[0];
      const progress = pulse ? getBarProgress() : null;
      if (!pulse || progress === null) {
        return;
      }
      if (start === null) {
        start = last = progress;
      }
      // Steps over half a bar cross a downbeat, forward or back.
      if (Math.abs(progress - last) > 0.5) {
        bars = Math.max(0, bars + (progress < last ? 1 : -1));
      }
      last = progress;
      const position = bars + progress;
      // The first fade-in stretches to reach the accent on the second downbeat.
      const cycles =
        position < 2
          ? Math.max(0, position - start) / (2 - start) / 2
          : (position - 1) / 2;
      pulse.currentTime = (cycles % 1) * Number(pulse.effect?.getTiming().duration);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref, pulsing]);
}
