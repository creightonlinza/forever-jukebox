import type { PlayMode } from "../constants/playback";
import "./PlayModeSelect.css";

// Labeled play-mode select for the app header.
export function PlayModeSelect({
  value,
  onChange,
  labels,
  disabled = false,
}: {
  value: PlayMode;
  onChange: (mode: PlayMode) => void;
  labels: { mode: string; autocanonizer: string; jukebox: string; wubMachine: string };
  // Set while a track loads or an audio mode renders, which a mode switch would cut short.
  disabled?: boolean;
}) {
  return (
    <label className="play-mode-select" htmlFor="play-mode-select">
      <span>{labels.mode}:</span>
      <span className="viz-select-wrap">
        <select
          id="play-mode-select"
          className="viz-select"
          disabled={disabled}
          value={value}
          onChange={(event) => onChange(event.target.value as PlayMode)}
        >
          <option value="autocanonizer">{labels.autocanonizer}</option>
          <option value="jukebox">{labels.jukebox}</option>
          <option value="wubmachine">{labels.wubMachine}</option>
        </select>
        <span
          className="material-symbols-outlined viz-select-arrow"
          aria-hidden="true"
        >
          arrow_drop_down
        </span>
      </span>
    </label>
  );
}
