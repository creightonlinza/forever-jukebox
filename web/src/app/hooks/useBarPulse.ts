import { useEffect, type RefObject } from "react";
import { getBarProgress } from "../playback/bar-progress";

// Drives the element's CSS pulse from playback, one pulse per bar with the
// accent on the downbeat. Without bar data the CSS timing runs unchanged.
export function useBarPulse(ref: RefObject<HTMLElement>, pulsing: boolean) {
  useEffect(() => {
    const pulse = pulsing ? ref.current?.getAnimations?.()[0] : undefined;
    const duration = Number(pulse?.effect?.getTiming().duration);
    if (!pulse || !duration || getBarProgress() === null) {
      return;
    }
    pulse.pause();
    pulse.currentTime = 0;
    // Stays muted until a pulse starts, so joining mid-bar does not flash.
    let joined = false;
    let last = 1;
    let frame = 0;
    const tick = () => {
      const bar = getBarProgress();
      if (bar !== null) {
        const progress = (bar + 0.5) % 1;
        joined ||= progress < last && last < 1;
        last = progress;
        pulse.currentTime = joined ? progress * duration : 0;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ref, pulsing]);
}
