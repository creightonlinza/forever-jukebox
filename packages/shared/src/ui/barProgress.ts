import type { PlayMode } from "../constants/playback";
import type { QuantumBase } from "../engine/types";
import { DUBSTEP_TEMPO } from "../wubmachine/dubstepArrangement";

const REMIX_BAR_SECONDS = (4 * 60) / DUBSTEP_TEMPO;
// Longer bars, such as a song's last one, count as several equal ones.
const MAX_BAR_SECONDS = 8;

// The Autocanonizer reports beats, not a running clock.
let canonBeatAt = 0;

export function markCanonBeat() {
  canonBeatAt = performance.now();
}

// How far playback is through the current bar, 0 to 1; null without bar data.
// `position` is in seconds, or the last beat's index for the Autocanonizer.
export function barProgressAt(
  playMode: PlayMode,
  position: number | null,
  beats: QuantumBase[],
): number | null {
  if (position === null) {
    return null;
  }
  if (playMode === "wubmachine") {
    return (position / REMIX_BAR_SECONDS) % 1;
  }
  let seconds = position;
  let beat;
  if (playMode === "autocanonizer") {
    beat = beats[position];
    seconds = (beat?.start ?? 0) + (performance.now() - canonBeatAt) / 1000;
  } else {
    beat = beats.find(({ start, duration }) => seconds < start + duration);
  }
  // Beats before the first bar count back from its downbeat.
  const bar = beat?.parent ?? beats.find(({ parent }) => parent)?.parent;
  if (!beat || !bar?.duration) {
    return null;
  }
  const parts = Math.ceil(bar.duration / MAX_BAR_SECONDS);
  const barPosition = ((seconds - bar.start) / bar.duration) * parts;
  return barPosition - Math.floor(barPosition);
}
