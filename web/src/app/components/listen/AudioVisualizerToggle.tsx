import { useTranslation } from "react-i18next";
import { SpectrumToggle } from "@forever-jukebox/shared/ui/SpectrumStrip";
import { storeAudioVisualizerEnabled } from "../../audio-visualizer-settings";
import { useAppStore } from "../../store";

// Spectrum on/off beside the layout select; hidden outside jukebox mode.
export function AudioVisualizerToggle({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation();
  const enabled = useAppStore((s) => s.audioVisualizerEnabled);
  const playMode = useAppStore((s) => s.playMode);
  if (playMode !== "jukebox") {
    return null;
  }
  return (
    <SpectrumToggle
      pressed={enabled}
      label={t("audioVisualizer.bars")}
      disabled={disabled}
      onToggle={() => {
        storeAudioVisualizerEnabled(!enabled);
        useAppStore.setState({ audioVisualizerEnabled: !enabled });
      }}
    />
  );
}
