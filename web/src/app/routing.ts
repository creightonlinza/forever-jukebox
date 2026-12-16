import type { AppContext } from "./context";
import { isLikelyJobId } from "./identity";
import { getCurrentTrackId, hasFailedTrackLoad, useAppStore } from "./store";
import type { PlaybackDeps } from "./playback";
import { loadTrackById } from "./playback";
import { getTuningParamsStringFromUrl } from "./tuning";

export async function handleRouteChange(
  context: AppContext,
  deps: PlaybackDeps,
  pathname: string
) {
  if (pathname.startsWith("/search")) {
    useAppStore.getState().navigateToTabWithState("search", { replace: true });
    return;
  }
  if (pathname.startsWith("/faq") || pathname.startsWith("/whats-new")) {
    useAppStore.getState().setActiveTab("faq");
    return;
  }
  if (pathname.startsWith("/listen")) {
    const parts = pathname.split("/").filter(Boolean);
    const rawTrackId = parts.length >= 2 ? parts[1] : null;
    let trackId: string | null = rawTrackId;
    if (rawTrackId) {
      try {
        trackId = decodeURIComponent(rawTrackId);
      } catch {
        trackId = rawTrackId;
      }
    }
    // Listen links carry job ids only.
    if (isLikelyJobId(trackId)) {
      const state = useAppStore.getState();
      // The track is loaded or still loading.
      if (trackId === state.lastTrackId && !hasFailedTrackLoad(state)) {
        state.navigateToTabWithState("play", { replace: true, trackId });
        return;
      }
      const urlTuning = getTuningParamsStringFromUrl();
      useAppStore.setState({ tuningParams: urlTuning });
      state.navigateToTabWithState("play", { replace: true, trackId });
      await loadTrackById(context, deps, trackId, {
        preserveUrlTuning: urlTuning !== null,
        preservePlaylist: true,
      });
      return;
    }
    // A bare /listen belongs to the track in context while it has no job id yet.
    if (!rawTrackId && getCurrentTrackId()) {
      useAppStore.getState().navigateToTabWithState("play", { replace: true });
      return;
    }
    useAppStore.getState().navigateToTabWithState("top", { replace: true });
    return;
  }
  useAppStore.getState().navigateToTabWithState("top", { replace: true });
}
