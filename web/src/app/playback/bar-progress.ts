import { DUBSTEP_TEMPO } from "@forever-jukebox/shared/wubmachine/dubstepArrangement";
import { getAppContext } from "../runtime";
import { useAppStore } from "../store";

const REMIX_BAR_SECONDS = (4 * 60) / DUBSTEP_TEMPO;
// Longer bars, where the analysis missed downbeats, count as several equal ones.
const MAX_BAR_SECONDS = 4;

// The Autocanonizer reports beats, not a running clock.
let canonBeatAt = 0;

export function markCanonBeat() {
  canonBeatAt = performance.now();
}

// How far playback is through the current bar, 0 to 1; null without bar data.
export function getBarProgress(): number | null {
  const { playMode, vizData, lastBeatIndex } = useAppStore.getState();
  const { player, wubmachine } = getAppContext();
  if (playMode === "wubmachine") {
    return ((wubmachine?.getPosition() ?? 0) / REMIX_BAR_SECONDS) % 1;
  }
  const beats = vizData?.beats ?? [];
  let seconds: number;
  let beat;
  if (playMode === "autocanonizer") {
    beat = beats[lastBeatIndex ?? -1];
    seconds = (beat?.start ?? 0) + (performance.now() - canonBeatAt) / 1000;
  } else {
    seconds = player.getCurrentTime();
    beat = beats.find(({ start, duration }) => seconds < start + duration);
  }
  // Beats before the first bar count back from its downbeat.
  const bar = beat?.parent ?? beats.find(({ parent }) => parent)?.parent;
  if (!beat || !bar?.duration) {
    return null;
  }
  const parts = Math.ceil(bar.duration / MAX_BAR_SECONDS);
  const position = ((seconds - bar.start) / bar.duration) * parts;
  return position - Math.floor(position);
}
