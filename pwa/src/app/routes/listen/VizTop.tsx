import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SymbolIcon } from "@/ui/components/SymbolIcon";
import { getVisualizationSelectEntries } from "./labels";
import type { PlayMode } from "@forever-jukebox/shared/constants/playback";

export function VizTop({
  playMode,
  activeVizIndex,
  vizCount,
  onActiveVizChange,
  finishOutSong,
  onFinishOutSongChange,
  loopTrack,
  onLoopTrackChange,
  action,
  vizAction,
}: {
  playMode: PlayMode;
  activeVizIndex: number;
  vizCount: number;
  onActiveVizChange: (index: number) => void;
  finishOutSong: boolean;
  onFinishOutSongChange: (checked: boolean) => void;
  loopTrack: boolean;
  onLoopTrackChange: (checked: boolean) => void;
  // Shown at the start of the bar, such as the custom anchor button.
  action?: ReactNode;
  // Shown after the visualization select, such as the spectrum toggle.
  vizAction?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="viz-top">
      <div className="viz-actions">
        {action}
      </div>
      <div className="viz-controls">
        <label className="viz-select-group" htmlFor="viz-select">
          <span className="viz-select-wrap">
            <select
              id="viz-select"
              className="viz-select"
              aria-label={t("listen.visualization")}
              value={String(activeVizIndex)}
              onChange={(event) => onActiveVizChange(Number(event.target.value))}
              disabled={playMode !== "jukebox"}
            >
              {getVisualizationSelectEntries(vizCount, t).map((entry) => (
                <option key={entry.index} value={String(entry.index)}>
                  {entry.label}
                </option>
              ))}
            </select>
            <SymbolIcon className="viz-select-arrow" name="arrow_drop_down" />
          </span>
        </label>
        {vizAction}
      </div>
      <label className="canonizer-finish">
        <input
          id="canonizer-finish"
          type="checkbox"
          checked={finishOutSong}
          onChange={(event) => onFinishOutSongChange(event.target.checked)}
        />
        <span>{t("listen.finishTrack")}</span>
      </label>
      <label className="wubmachine-loop">
        <input
          id="wubmachine-loop"
          type="checkbox"
          checked={loopTrack}
          onChange={(event) => onLoopTrackChange(event.target.checked)}
        />
        <span>{t("listen.loopTrack")}</span>
      </label>
    </div>
  );
}
