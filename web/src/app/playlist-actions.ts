import type { AppState } from "./context";
import type { FavoriteTrack } from "./favorites";
import { trackEvent } from "./analytics";
import { isLikelyJobId } from "./identity";
import { loadTrackById, loadTrackByJobId, togglePlayback } from "./playback";
import { showReplacedToast } from "./playback/track-load";
import { setPlayMode } from "./playback-ui";
import {
  activatePlaylistTrack,
  addPlaylistTrack,
  canMovePlaylistNext,
  canMovePlaylistPrevious,
  emptyPlaylist,
  isPlaylistActive,
  movePlaylistTrack,
  playlistTrackKey,
  removePlaylistTrack,
  replaceActivePlaylistTrack,
  replacedPlaylistTrackTitle,
  savePlaylist,
  type PlaylistTrack,
} from "./playlist";
import { getAppContext, getPlaybackDeps } from "./runtime";
import { hasFailedTrackLoad, useAppStore } from "./store";
import {
  savedTuningParamsEquivalent,
  syncTuningParamsState,
  writeTuningParamsToUrl,
} from "./tuning";
import { showToast } from "./ui";
import i18n from "./i18n";

let playlistLoadInFlight = false;

export function playlistPrevious(): void {
  handlePlaylistPrevious();
}

export function playlistNext(): void {
  handlePlaylistNext();
}

export function selectPlaylistIndex(index: number): void {
  selectPlaylistIndexInternal(index);
}

export function removePlaylistIndex(index: number): void {
  removePlaylistIndexInternal(index);
}

export function movePlaylistIndex(from: number, to: number): void {
  updatePlaylist(movePlaylistTrack(useAppStore.getState().playlist, from, to));
}

export function clearPlaylist(): void {
  handleClearPlaylist();
}

export function addToPlaylist(track: PlaylistTrack, source: string): boolean {
  return handleAddToPlaylist(track, source);
}

export function resetPlaylistActionsForTest(): void {
  playlistLoadInFlight = false;
}

  function getCurrentPlaylistTrack(): PlaylistTrack | null {
    const id = getCurrentPlaylistTrackId();
    if (!id) {
      return null;
    }
    const sourceType = getCurrentPlaylistSourceType();
    const tuningParams = getCurrentTuningParams();
    return {
      id,
      sourceType,
      title: useAppStore.getState().trackTitle || i18n.t("common.untitled"),
      artist: useAppStore.getState().trackArtist || "",
      duration: useAppStore.getState().trackDurationSec,
      tuningParams,
      playMode: useAppStore.getState().playMode,
    };
  }

  function getCurrentPlaylistTrackId() {
    const rawId = useAppStore.getState().lastTrackId ?? useAppStore.getState().lastJobId;
    if (!rawId) {
      return null;
    }
    const { lastSourceProvider: provider, lastTrackId } =
      useAppStore.getState();
    if ((provider === "soundcloud" || provider === "bandcamp") && lastTrackId) {
      const prefix = `${provider}:`;
      return lastTrackId.startsWith(prefix)
        ? lastTrackId.slice(prefix.length)
        : lastTrackId;
    }
    if (provider === "upload") {
      return useAppStore.getState().lastJobId ?? rawId;
    }
    return rawId;
  }

  function getCurrentPlaylistSourceType(): PlaylistTrack["sourceType"] {
    const provider = useAppStore.getState().lastSourceProvider;
    if (
      provider === "youtube" ||
      provider === "soundcloud" ||
      provider === "bandcamp" ||
      provider === "upload"
    ) {
      return provider;
    }
    return "youtube";
  }

export function handleNormalTrackSelected(track: PlaylistTrack) {
    const playlist = useAppStore.getState().playlist;
    if (isPlaylistActive(playlist)) {
      showReplacedToast(replacedPlaylistTrackTitle(playlist, track));
      updatePlaylist(replaceActivePlaylistTrack(playlist, track));
      return;
    }
    updatePlaylist({ tracks: [track], currentIndex: 0 });
  }

  function handleAddToPlaylist(track: PlaylistTrack, source: string): boolean {
    const result = addPlaylistTrack(
      useAppStore.getState().playlist,
      getCurrentPlaylistTrack(),
      track,
    );
    if (result.status === "duplicate") {
      showToast(i18n.t("playlist.alreadyAdded"));
      return false;
    }
    if (result.status === "full") {
      showToast(i18n.t("playlist.full"));
      return false;
    }
    if (result.status === "invalid") {
      showToast(i18n.t("playlist.cannotAdd"));
      return false;
    }
    updatePlaylist(result.playlist);
    trackEvent("playlist_add", {
      ui_source: source,
      track_id: track.id,
      size: result.playlist.tracks.length,
    });
    showToast(i18n.t("playlist.added"), { icon: "playlist_add_check" });
    return true;
  }

  function handleClosePlaylist() {
    useAppStore.setState({ playlistModalOpen: false });
  }

  // Clearing keeps the playing track as the sole entry so it can be resumed.
  function handleClearPlaylist() {
    const playlist = useAppStore.getState().playlist;
    const current = isPlaylistActive(playlist)
      ? playlist.tracks[playlist.currentIndex]
      : null;
    updatePlaylist(current ? { tracks: [current], currentIndex: 0 } : emptyPlaylist());
    handleClosePlaylist();
  }

  function handlePlaylistPrevious() {
    if (!canMovePlaylistPrevious(useAppStore.getState().playlist) || isPlaylistLoadBlocked()) {
      return;
    }
    trackEvent("playlist_navigate", { method: "prev" });
    void loadPlaylistIndex(useAppStore.getState().playlist.currentIndex - 1, {
      playAfterLoad: useAppStore.getState().isRunning,
    });
  }

  function handlePlaylistNext() {
    if (!canMovePlaylistNext(useAppStore.getState().playlist) || isPlaylistLoadBlocked()) {
      return;
    }
    trackEvent("playlist_navigate", { method: "next" });
    void loadPlaylistIndex(useAppStore.getState().playlist.currentIndex + 1, {
      playAfterLoad: useAppStore.getState().isRunning,
    });
  }

export async function advanceAutocanonizerOnEnded() {
    if (!canMovePlaylistNext(useAppStore.getState().playlist) || isPlaylistLoadBlocked()) {
      return false;
    }
    return await loadPlaylistIndex(useAppStore.getState().playlist.currentIndex + 1, {
      playAfterLoad: true,
    });
  }

export async function loadPlaylistIndex(
    index: number,
    options?: { playAfterLoad?: boolean; closeModal?: boolean },
  ): Promise<boolean> {
    const track = useAppStore.getState().playlist.tracks[index];
    if (isLoadedPlaylistIndex(index) || !track || isPlaylistLoadBlocked()) {
      return false;
    }
    const deps = getPlaybackDeps();
    if (!deps) {
      return false;
    }
    const context = getAppContext();
    if (options?.closeModal) {
      handleClosePlaylist();
    }
    const previousPlaylist = syncActivePlaylistTrackTuning();
    playlistLoadInFlight = true;
    useAppStore.setState({ playlistLoadBusy: true });
    updatePlaylist(activatePlaylistTrack(useAppStore.getState().playlist, index));
    // Switch mode first so applyTrackTuning sees the right mode and the URL
    // navigation below serializes it. Tracks without a stored mode default to
    // jukebox.
    setPlayMode(track.playMode ?? "jukebox");
    applyTrackTuning(track);
    useAppStore
      .getState()
      .navigateToTabWithState("play", { trackId: getPlaylistListenId(track) });
    let loadStarted = false;
    try {
      const result =
        track.sourceType === "upload" || isLikelyJobId(track.id)
          ? await loadTrackByJobId(context, deps, track.id, {
              preserveUrlTuning: true,
              playlistLoad: true,
              selectedTrack: track,
            })
          : await loadTrackById(context, deps, getPlaylistLoadId(track), {
              preserveUrlTuning: true,
              playlistLoad: true,
              selectedTrack: track,
            });
      loadStarted = result !== false;
    } catch {
      loadStarted = false;
    } finally {
      playlistLoadInFlight = false;
      useAppStore.setState({ playlistLoadBusy: false });
    }
    if (!loadStarted) {
      rollBackPlaylistActivation(track, previousPlaylist);
      return false;
    }
    if (options?.playAfterLoad && !useAppStore.getState().isRunning) {
      togglePlayback(context);
    }
    return true;
  }



  // Re-activates the previous track by key, so edits made during the load are kept.
  // Skipped when the failed track is no longer current (a newer load replaced it).
  function rollBackPlaylistActivation(
    failedTrack: PlaylistTrack,
    previousPlaylist: AppState["playlist"],
  ) {
    const playlist = useAppStore.getState().playlist;
    const current = isPlaylistActive(playlist)
      ? playlist.tracks[playlist.currentIndex]
      : null;
    if (!current || playlistTrackKey(current) !== playlistTrackKey(failedTrack)) {
      return;
    }
    const previousTrack = isPlaylistActive(previousPlaylist)
      ? previousPlaylist.tracks[previousPlaylist.currentIndex]
      : null;
    const currentIndex = previousTrack
      ? playlist.tracks.findIndex(
          (candidate) =>
            playlistTrackKey(candidate) === playlistTrackKey(previousTrack),
        )
      : -1;
    updatePlaylist({ ...playlist, currentIndex });
  }

  function updatePlaylist(nextPlaylist: AppState["playlist"]) {
    useAppStore.setState({ playlist: nextPlaylist });
    savePlaylist(nextPlaylist);
  }

  function syncActivePlaylistTrackTuning(): AppState["playlist"] {
    const playlist = useAppStore.getState().playlist ?? emptyPlaylist();
    useAppStore.setState({ playlist });
    if (!isPlaylistActive(playlist)) {
      return playlist;
    }
    const track = playlist.tracks[playlist.currentIndex];
    // A failed load leaves no loaded tuning to copy into the entry.
    if (!track || hasFailedTrackLoad(useAppStore.getState())) {
      return playlist;
    }
    const playMode = useAppStore.getState().playMode;
    const tuningParams = playMode === "jukebox" ? getCurrentTuningParams() : null;
    const favorite = findFavoriteForPlaylistTrack(track);
    if (favorite) {
      const favoritePlayMode = favorite.playMode ?? "jukebox";
      const favoriteTuningParams =
        favoritePlayMode === "jukebox"
          ? normalizeStoredTuningParams(favorite.tuningParams)
          : null;
      if (
        playMode !== favoritePlayMode ||
        !savedTuningParamsEquivalent(
          tuningParams,
          favoriteTuningParams,
          getAppContext().defaultConfig,
        )
      ) {
        updatePlaylist(
          replaceActivePlaylistTrack(playlist, {
            ...track,
            tuningParams: favoriteTuningParams,
            playMode: favorite.playMode,
          }),
        );
        return useAppStore.getState().playlist;
      }
    }
    updatePlaylist(
      replaceActivePlaylistTrack(playlist, {
        ...track,
        tuningParams,
        playMode,
      }),
    );
    return useAppStore.getState().playlist;
  }

  function findFavoriteForPlaylistTrack(track: PlaylistTrack): FavoriteTrack | null {
    return (
      useAppStore
        .getState()
        .favorites.find(
          (favorite) =>
            favorite.uniqueSongId === track.id &&
            favorite.sourceType === track.sourceType,
        ) ?? null
    );
  }

  function normalizeStoredTuningParams(tuningParams: string | null | undefined) {
    return typeof tuningParams === "string" && tuningParams.trim()
      ? tuningParams
      : null;
  }





  // The active entry may be picked again only when its load failed.
  function isLoadedPlaylistIndex(index: number) {
    const state = useAppStore.getState();
    return index === state.playlist.currentIndex && !hasFailedTrackLoad(state);
  }

  function isPlaylistLoadBlocked() {
    return (
      useAppStore.getState().audioLoadInFlight ||
      useAppStore.getState().analysisPollInFlight ||
      playlistLoadInFlight ||
      useAppStore.getState().audioModePreparing
    );
  }

  function applyTrackTuning(track: PlaylistTrack) {
    useAppStore.setState({
      tuningParams: useAppStore.getState().playMode === "jukebox"
      ? (track.tuningParams ?? null)
      : null
    });
    writeTuningParamsToUrl(useAppStore.getState().tuningParams, true);
  }

  function getCurrentTuningParams() {
    if (useAppStore.getState().playMode !== "jukebox") {
      return null;
    }
    const context = getAppContext();
    if (!context.engine || !context.defaultConfig) {
      return useAppStore.getState().tuningParams;
    }
    return syncTuningParamsState(context);
  }

  function getPlaylistListenId(track: PlaylistTrack) {
    if (isLikelyJobId(track.id)) {
      return track.id;
    }
    if (track.sourceType === "youtube" || track.sourceType === "upload") {
      return track.id;
    }
    return `${track.sourceType}:${track.id}`;
  }

  function getPlaylistLoadId(track: PlaylistTrack) {
    if (isLikelyJobId(track.id)) {
      return track.id;
    }
    if (track.sourceType === "youtube") {
      return track.id;
    }
    return `${track.sourceType}:${track.id}`;
  }

  function removePlaylistIndexInternal(index: number) {
    if (!Number.isInteger(index)) {
      return;
    }
    const next = removePlaylistTrack(useAppStore.getState().playlist, index);
    updatePlaylist(next);
    // The open button hides below two tracks, so the modal closes with it.
    if (next.tracks.length < 2) {
      handleClosePlaylist();
    }
  }

  function selectPlaylistIndexInternal(index: number) {
    if (!Number.isInteger(index)) {
      return;
    }
    if (
      isLoadedPlaylistIndex(index) ||
      !useAppStore.getState().playlist.tracks[index] ||
      isPlaylistLoadBlocked()
    ) {
      return;
    }
    trackEvent("playlist_navigate", { method: "pick" });
    void loadPlaylistIndex(index, { closeModal: true });
  }
