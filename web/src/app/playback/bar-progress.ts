import { DUBSTEP_TEMPO } from "@forever-jukebox/shared/wubmachine/dubstepArrangement";
import { getAppContext } from "../runtime";
import { useAppStore } from "../store";

const REMIX_BAR_SECONDS = (4 * 60) / DUBSTEP_TEMPO;

// The Autocanonizer reports beats, not a running clock.
let canonBeat = { index: -1, at: 0 };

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
    const now = performance.now();
    if (canonBeat.index !== lastBeatIndex) {
      canonBeat = { index: lastBeatIndex ?? -1, at: now };
    }
    beat = beats[canonBeat.index];
    seconds = (beat?.start ?? 0) + (now - canonBeat.at) / 1000;
  } else {
    seconds = player.getCurrentTime();
    beat = beats.find(({ start, duration }) => seconds < start + duration);
  }
  const bar = beat?.parent;
  return bar?.duration
    ? Math.min(1, Math.max(0, (seconds - bar.start) / bar.duration))
    : null;
}
