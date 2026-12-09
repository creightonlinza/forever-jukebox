import { SpectrumStrip } from "@forever-jukebox/shared/ui/SpectrumStrip";
import { getAppContext } from "../../runtime";
import { useAppStore } from "../../store";

function getPlayerContext() {
  try {
    return getAppContext().player.getContext();
  } catch {
    return null;
  }
}

// Spectrum behind the jukebox viz while enabled, on the Listen tab, with the viz shown.
export function AudioVisualizer({ visible }: { visible: boolean }) {
  const enabled = useAppStore(
    (s) => s.audioVisualizerEnabled && s.activeTabId === "play" && s.playMode === "jukebox",
  );
  const theme = useAppStore((s) => s.theme);
  const playing = useAppStore((s) => s.isRunning);
  return (
    <SpectrumStrip
      active={enabled && visible}
      theme={theme}
      playing={playing}
      getAudioContext={getPlayerContext}
    />
  );
}
