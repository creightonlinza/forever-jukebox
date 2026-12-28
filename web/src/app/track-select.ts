import { isLikelyJobId } from "./identity";
import { loadTrackById, loadTrackByJobId } from "./playback";
import type { PlaylistTrack } from "./playlist";
import { getAppContext, getPlaybackDeps } from "./runtime";
import { useAppStore } from "./store";

export function selectTrack(
  trackId: string,
  selectedTrack: PlaylistTrack | null,
): void {
  const deps = getPlaybackDeps();
  if (!deps) {
    return;
  }
  const context = getAppContext();
  const options = { preserveUrlTuning: true, selectedTrack };
  useAppStore.setState({ tuningParams: selectedTrack?.tuningParams ?? null });
  useAppStore.getState().navigateToTabWithState("play", { trackId });
  if (isLikelyJobId(trackId)) {
    void loadTrackByJobId(context, deps, trackId, options);
    return;
  }
  void loadTrackById(context, deps, trackId, options);
}
