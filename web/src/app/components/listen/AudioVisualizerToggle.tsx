import { useTranslation } from "react-i18next";
import { storeAudioVisualizerEnabled } from "../../audio-visualizer-settings";
import { useAppStore } from "../../store";
import { useReducedMotion } from "./AudioVisualizer";

// Spectrum on/off beside the layout select; hidden outside jukebox mode and under reduced motion.
export function AudioVisualizerToggle({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const enabled = useAppStore((s) => s.audioVisualizerEnabled);
  const playMode = useAppStore((s) => s.playMode);
  const reducedMotion = useReducedMotion();
  if (playMode !== "jukebox" || reducedMotion) {
    return null;
  }
  return (
    <button
      type="button"
      id="audio-visualizer-toggle"
      className="spectrum-toggle"
      aria-label={t("audioVisualizer.bars")}
      title={t("audioVisualizer.bars")}
      aria-pressed={enabled}
      disabled={disabled}
      onClick={() => {
        storeAudioVisualizerEnabled(!enabled);
        useAppStore.setState({ audioVisualizerEnabled: !enabled });
      }}
    >
      <span className="material-symbols-outlined spectrum-icon" aria-hidden="true">
        equalizer
      </span>
    </button>
  );
}
