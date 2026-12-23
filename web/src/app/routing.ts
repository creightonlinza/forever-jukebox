import type { AppContext } from "./context";
import { isLikelyJobId } from "./identity";
import { getCurrentTrackId, hasFailedTrackLoad, useAppStore } from "./store";
import type { PlaybackDeps } from "./playback";
import { loadTrackById, prepareCarriedAudioMode } from "./playback";
import { getTuningParamsStringFromUrl } from "./tuning";

// Tuning kept for a track on this device; its playlist entry is the newest copy.
function savedTuningParams(trackId: string): string | null {
  const { favorites, playlist } = useAppStore.getState();
  const saved =
    playlist.tracks.find((track) => track.id === trackId) ??
    favorites.find((favorite) => favorite.uniqueSongId === trackId);
  return saved?.tuningParams ?? null;
}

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
        prepareCarriedAudioMode(context);
        return;
      }
      // Only jukebox URLs carry tuning; no tuning there means the defaults.
      const tuningParams =
        getTuningParamsStringFromUrl() ??
        (state.playMode === "jukebox" ? null : savedTuningParams(trackId));
      useAppStore.setState({ tuningParams });
      state.navigateToTabWithState("play", { replace: true, trackId });
      await loadTrackById(context, deps, trackId, {
        preserveUrlTuning: tuningParams !== null,
        preservePlaylist: true,
      });
      return;
    }
    // A bare /listen belongs to the track in context while it has no job id yet.
    if (!rawTrackId && getCurrentTrackId()) {
      useAppStore.getState().navigateToTabWithState("play", { replace: true });
      prepareCarriedAudioMode(context);
      return;
    }
    useAppStore.getState().navigateToTabWithState("top", { replace: true });
    return;
  }
  useAppStore.getState().navigateToTabWithState("top", { replace: true });
}
