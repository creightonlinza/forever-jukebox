import { barProgressAt } from "@forever-jukebox/shared/ui/barProgress";
import { getAppContext } from "../runtime";
import { useAppStore } from "../store";

// The active play mode's progress through its current bar.
export function getBarProgress(): number | null {
  const { playMode, vizData, lastBeatIndex } = useAppStore.getState();
  const { player, wubmachine } = getAppContext();
  let position: number | null;
  if (playMode === "wubmachine") {
    position = wubmachine?.getPosition() ?? 0;
  } else if (playMode === "autocanonizer") {
    position = lastBeatIndex;
  } else {
    position = player.getCurrentTime();
  }
  return barProgressAt(playMode, position, vizData?.beats ?? []);
}
