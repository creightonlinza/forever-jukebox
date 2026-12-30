import type { AppContext } from "../context";
import {
  PENDING_STEP,
  setAnalysisStatus,
  setLoadingStep,
  setTrackStepProgress,
  showToast,
} from "../ui";
import {
  fetchAnalysis,
  fetchAudio,
  fetchJobBySource,
  recordPlay,
  retryJob,
  startYoutubeAnalysis,
  type AnalysisComplete,
  type AnalysisResponse,
} from "../api";
import {
  isAnalysisComplete,
  isAnalysisFailed,
  isAnalysisInProgress,
} from "../analysisStatus";
import {
  readCachedTrack,
  touchCachedTrack,
  updateCachedTrack,
} from "../cache";
import { ANALYSIS_POLL_INTERVAL_MS } from "../constants";
import { getDeleteToken } from "../delete-tokens";
import { formatErrorForDisplay } from "../errorDisplay";
import { favoriteTuningParams } from "../favorites";
import i18n from "../i18n";
import { TRACK_STEP, analysisStep, jobLoadingStep } from "../job-progress";
import {
  activatePlaylistTrack,
  emptyPlaylist,
  isPlaylistActive,
  normalizePlaylistSourceType,
  PLAYLIST_MAX_TRACKS,
  playlistTrackKey,
  replaceActivePlaylistTrack,
  replacedPlaylistTrackTitle,
  savePlaylist,
  type PlaylistTrack,
} from "../playlist";
import { useAppStore } from "../store";
import {
  bumpLoadGeneration,
  getLoadGeneration,
  isStaleLoad,
} from "./load-generation";
import {
  applyTuningParams,
  resetAudioModeToOff,
  syncTuningParamsState,
  writeTuningParamsToUrl,
} from "../tuning";
import {
  closeInfo,
  closeTuning,
  syncVolumeUI,
  updateListenTimeDisplay,
  updateTrackInfo,
  updateVizVisibility,
} from "./status-ui";
import { maybePrepareInstrumentalMode } from "./instrumental";
import { cancelInstrumentalRender } from "@forever-jukebox/shared/audio/instrumentalRenderer";
import { maybePrepareSwingMode } from "./swing";
import {
  maybePrepareWubMachine,
  resetWubMachine,
  setWubMachineAnalysis,
} from "./wubmachine";
import { stopPlayback } from "./transport";
import { discardCustomAnchorEdit } from "./custom-anchor";
import {
  applyAnchorBranch,
  applyDeletedEdges,
  syncDeletedEdgeState,
} from "./tuning-forms";

const GENERIC_LOAD_ERROR_MESSAGE = () => i18n.t("errors.generic");
// Cap retries once server analysis is complete so undecodable or persistently
// missing audio cannot trap the UI in an infinite 100% polling loop.
const MAX_COMPLETE_AUDIO_LOAD_RETRIES = 3;
const MAX_COMPLETE_APPLY_RETRIES = 3;
let pollController: AbortController | null = null;

type AudioLoadResult =
  | { ok: true }
  | { ok: false; fatal: boolean; error: unknown; stale?: boolean };

export type PlaybackDeps = {
  onTrackChange?: (trackId: string | null) => void;
  onAnalysisLoaded?: (response: AnalysisComplete) => void;
  onPlaylistChange?: () => void;
};

export type TrackLoadOptions = {
  preserveUrlTuning?: boolean;
  playlistLoad?: boolean;
  preservePlaylist?: boolean;
  selectedTrack?: PlaylistTrack | null;
  // Called when the API has no such job.
  onJobMissing?: () => void;
};

function maybeUpdateDeleteEligibility(
  response: AnalysisResponse | null,
  jobIdOverride?: string | null,
) {
  if (!response) {
    return;
  }
  const jobId = jobIdOverride ?? ("id" in response ? response.id : undefined);
  if (!jobId || useAppStore.getState().deleteEligibilityJobId === jobId) {
    return;
  }
  let eligible = false;
  const createdAt = "created_at" in response ? response.created_at : undefined;
  if (typeof createdAt === "string") {
    const createdMs = Date.parse(createdAt);
    if (!Number.isNaN(createdMs)) {
      const ageMs = Date.now() - createdMs;
      eligible = ageMs <= 30 * 60 * 1000 && getDeleteToken(jobId) !== null;
    }
  } else {
    useAppStore.setState({ deleteEligible: false });
    useAppStore.setState({ deleteEligibilityJobId: null });
    return;
  }
  useAppStore.setState({ deleteEligibilityJobId: jobId });
  useAppStore.setState({ deleteEligible: eligible });
}

export function resetForNewTrack(
  context: AppContext,
  options?: { clearTuning?: boolean },
) {
  bumpLoadGeneration();
  discardCustomAnchorEdit(context);
  const {
    autocanonizer,
    cowbellOverlay,
    engine,
    jukebox,
    player,
    defaultConfig,
  } = context;
  const shouldClearTuning = options?.clearTuning ?? false;
  const shouldPreserveTuning = options?.clearTuning === false;
  const preservedTuningParams = shouldPreserveTuning
    ? useAppStore.getState().tuningParams
    : null;
  const hadTrackLoaded =
    useAppStore.getState().audioLoaded ||
    useAppStore.getState().analysisLoaded ||
    useAppStore.getState().lastJobId !== null ||
    useAppStore.getState().lastTrackId !== null ||
    useAppStore.getState().trackTitle !== null;
  if (hadTrackLoaded) {
    resetAudioModeToOff(player);
  }
  cowbellOverlay.disable();
  cowbellOverlay.setSectionStartBeatIndices([]);
  cancelInstrumentalRender();
  useAppStore.setState({
    audioModeRenderToken: useAppStore.getState().audioModeRenderToken + (1),
  });
  useAppStore.setState({ audioModePreparing: false });
  cancelPoll();
  useAppStore.setState({ shiftBranching: false });
  engine.setForceBranch(false);
  engine.setFreezeCurrentBeat(false);
  engine.setPlayVelocity(1);
  useAppStore.setState({ bringItHomeMode: false });
  engine.setBringItHomeMode(false);
  useAppStore.setState({ selectedEdge: null });
  jukebox?.setSelectedEdge(null);
  useAppStore.setState({ branchStats: null });
  engine.clearDeletedEdges();
  useAppStore.setState({ deletedEdgeIds: [] });
  useAppStore.setState({ audioLoaded: false });
  useAppStore.setState({ analysisLoaded: false });
  useAppStore.setState({ audioLoadInFlight: false });
  useAppStore.setState({ lastJobId: null });
  useAppStore.setState({ lastTrackId: null });
  useAppStore.setState({ lastSourceProvider: null });
  useAppStore.setState({ lastPlayCountedJobId: null });
  updateVizVisibility();
  useAppStore.setState({ playTimerMs: 0 });
  useAppStore.setState({ lastPlayStamp: null });
  useAppStore.setState({
    lastBeatIndex: null,
    autocanonizerMainSeconds: 0,
    autocanonizerOtherSeconds: 0,
  });
  updateListenTimeDisplay();
  useAppStore.setState({ beatsPlayedText: "0" });
  closeTuning();
  closeInfo();
  if (useAppStore.getState().isRunning || useAppStore.getState().isPaused) {
    stopPlayback(context);
  }
  autocanonizer?.reset();
  resetWubMachine(context);
  if (shouldClearTuning) {
    useAppStore.setState({ tuningParams: null });
  }
  engine.updateConfig({ ...defaultConfig });
  syncVolumeUI(context);
  useAppStore.setState({
    analysisStatusText: () => i18n.t("status.noTrack"),
    loadingStep: null,
  });
  useAppStore.setState({ trackDurationSec: null });
  useAppStore.setState({ trackTitle: null });
  useAppStore.setState({ trackArtist: null });
  useAppStore.setState({ deleteEligible: false });
  useAppStore.setState({ deleteEligibilityJobId: null });
  useAppStore.setState({ vizData: null });
  if (shouldPreserveTuning) {
    useAppStore.setState({ tuningParams: preservedTuningParams });
  } else {
    syncTuningParamsState(context);
  }
  updateTrackInfo(context);
  const emptyVizData = {
    beats: [],
    beatVisits: [],
    beatColors: [],
    edges: [],
    lastBranchPoint: -1,
    anchorEdgeId: null,
    userAnchorEdgeId: null,
    putBackAnchorEdgeId: null,
  };
  jukebox?.setData(emptyVizData);
  jukebox?.reset();
}

/**
 * Fetch and decode audio for a job, distinguishing fatal decode errors
 * (such as unsupported codecs) from retryable fetch failures.
 */
async function loadAudioFromJobDetailed(
  context: AppContext,
  jobId: string,
): Promise<AudioLoadResult> {
  const { autocanonizer, player } = context;
  const generation = getLoadGeneration();
  let buffer: ArrayBuffer;
  try {
    buffer = await fetchAudio(jobId, undefined, (fraction) => {
      if (!isStaleLoad(generation)) {
        setTrackStepProgress(fraction);
      }
    });
  } catch (err) {
    const stale = isStaleLoad(generation);
    if (!stale) {
      console.warn(`Audio load failed: ${String(err)}`);
      useAppStore.setState({ audioLoadInFlight: false });
    }
    return { ok: false, fatal: false, error: err, stale };
  }
  // A newer load started while this download was in flight: its audio
  // must not reach the player, the store, or the cache (where it would
  // persist under the newer track's id).
  if (isStaleLoad(generation)) {
    return { ok: false, fatal: false, error: null, stale: true };
  }
  try {
    await player.decode(buffer);
  } catch (err) {
    const stale = isStaleLoad(generation);
    if (!stale) {
      console.warn(`Audio decode failed: ${String(err)}`);
      useAppStore.setState({ audioLoadInFlight: false });
    }
    // Decode errors mean the downloaded bytes cannot be played by this browser;
    // retrying the same file will never succeed.
    return { ok: false, fatal: true, error: err, stale };
  }
  if (isStaleLoad(generation)) {
    return { ok: false, fatal: false, error: null, stale: true };
  }
  autocanonizer?.setAudio(player.getBuffer(), player.getContext());
  useAppStore.setState({ audioLoaded: true });
  useAppStore.setState({ audioLoadInFlight: false });
  updateVizVisibility();
  updateTrackInfo(context);
  maybePrepareSwingMode(context);
  maybePrepareInstrumentalMode(context);
  maybePrepareWubMachine(context);
  const cacheId = useAppStore.getState().lastTrackId ?? useAppStore.getState().lastJobId;
  if (cacheId) {
    updateCachedTrack(cacheId, { audio: buffer, jobId }).catch((err) => {
      console.warn(`Cache save failed: ${String(err)}`);
    });
  }
  return { ok: true };
}

/**
 * Fetch and decode audio for a job, returning true when audio is ready for playback.
 */
export async function loadAudioFromJob(context: AppContext, jobId: string) {
  const result = await loadAudioFromJobDetailed(context, jobId);
  return result.ok;
}

export function applyAnalysisResult(
  context: AppContext,
  response: AnalysisComplete,
  onAnalysisLoaded?: (response: AnalysisComplete) => void,
): boolean {
  if (response?.status !== "complete" || !response.result) {
    return false;
  }
  maybeUpdateDeleteEligibility(response, response.id);
  const { autocanonizer, cowbellOverlay, engine, jukebox } = context;
  if (!autocanonizer || !jukebox) {
    return false;
  }
  // The store holds the loading track's tuning; the URL may belong to another tab.
  const tuning = new URLSearchParams(useAppStore.getState().tuningParams ?? "");
  applyTuningParams(context, tuning);
  engine.loadAnalysis(response.result);
  cowbellOverlay.setSectionStartBeatIndices(engine.getSectionStartBeatIndices());
  applyDeletedEdges(context, tuning);
  applyAnchorBranch(context, tuning);
  autocanonizer.setAnalysis(response.result, response.result.track?.duration);
  setWubMachineAnalysis(response.result);
  useAppStore.setState({ vizData: engine.getVisualizationData() });
  const data = useAppStore.getState().vizData;
  if (data) {
    jukebox.setData(data);
  }
  useAppStore.setState({ selectedEdge: null });
  jukebox.setSelectedEdge(null);
  useAppStore.setState({ branchStats: null });
  syncDeletedEdgeState(context);
  useAppStore.setState({ analysisLoaded: true });
  updateVizVisibility();
  maybePrepareSwingMode(context);
  maybePrepareInstrumentalMode(context);
  maybePrepareWubMachine(context);
  const resultTrack = response.result.track ?? null;
  const track = resultTrack ?? response.track;
  const title = track?.title;
  const artist = track?.artist;
  useAppStore.setState({ trackTitle: typeof title === "string" ? title : null });
  useAppStore.setState({ trackArtist: typeof artist === "string" ? artist : null });
  useAppStore.setState({
    trackDurationSec:
      typeof track?.duration === "number" && Number.isFinite(track.duration)
        ? track.duration
        : null,
  });
  updateTrackInfo(context);
  syncActivePlaylistTrackFromLoaded();
  savePlaylist(useAppStore.getState().playlist);
  onAnalysisLoaded?.(response);
  writeTuningParamsToUrl(useAppStore.getState().tuningParams, true);
  const jobId = response.id || useAppStore.getState().lastJobId;
  if (jobId) {
    recordPlayOnce(jobId).catch((err) => {
      console.warn(`Failed to record play: ${String(err)}`);
    });
  }
  return true;
}

async function recordPlayOnce(jobId: string) {
  if (useAppStore.getState().lastPlayCountedJobId === jobId) {
    return;
  }
  useAppStore.setState({ lastPlayCountedJobId: jobId });
  try {
    await recordPlay(jobId);
  } catch (err) {
    // Only clear our own guard; a newer track may own the field by now.
    if (useAppStore.getState().lastPlayCountedJobId === jobId) {
      useAppStore.setState({ lastPlayCountedJobId: null });
    }
    throw err;
  }
}

export async function pollAnalysis(
  context: AppContext,
  deps: PlaybackDeps,
  jobId: string,
) {
  const controller = new AbortController();
  const generation = getLoadGeneration();
  pollController?.abort();
  pollController = controller;
  useAppStore.setState({ analysisPollInFlight: true });
  let completeAudioFailures = 0;
  let completeApplyFailures = 0;
  try {
    while (true) {
      if (controller.signal.aborted || isStaleLoad(generation)) {
        return;
      }
      let response: Awaited<ReturnType<typeof fetchAnalysis>>;
      try {
        response = await fetchAnalysis(jobId, controller.signal);
      } catch (err) {
        // A newer load cancelled this poll while the request was in flight;
        // exit silently instead of surfacing the abort as a load error.
        if (controller.signal.aborted) {
          return;
        }
        throw err;
      }
      if (!response) {
        setAnalysisStatus(context, GENERIC_LOAD_ERROR_MESSAGE);
        return;
      }
      normalizeTrackIdentityFromResponse(deps, response);
      if (!useAppStore.getState().audioLoaded) {
        await tryLoadCachedAudio(context, jobId);
      }
      if (isStaleLoad(generation)) {
        return;
      }
      maybeUpdateDeleteEligibility(response, jobId);
      if (isAnalysisInProgress(response)) {
        const progress =
          typeof response.progress === "number" ? response.progress : null;
        setLoadingStep(context, jobLoadingStep(response.status, progress, response.message));
        if (
          response.status !== "downloading" &&
          !useAppStore.getState().audioLoaded &&
          !useAppStore.getState().audioLoadInFlight
        ) {
          useAppStore.setState({ audioLoadInFlight: true });
          await loadAudioFromJob(context, jobId);
          if (isStaleLoad(generation)) {
            return;
          }
        }
      } else if (isAnalysisFailed(response)) {
        setAnalysisStatus(
          context,
          () =>
            formatErrorForDisplay(response.error, {
              sourceProvider: response.source_provider,
              errorCode: response.error_code,
              fallback: i18n.t("status.loadingFailed"),
            }),
        );
        return;
      } else if (isAnalysisComplete(response)) {
        if (useAppStore.getState().loadingStep?.task === "serverAnalysis") {
          setLoadingStep(context, analysisStep("track"));
        }
        if (!useAppStore.getState().audioLoaded) {
          const audioResult = await loadAudioFromJobDetailed(context, jobId);
          if (isStaleLoad(generation)) {
            return;
          }
          if (!audioResult.ok) {
            completeAudioFailures += 1;
            // Bail out immediately on fatal decode errors or after bounded transient retries.
            if (
              audioResult.fatal ||
              completeAudioFailures >= MAX_COMPLETE_AUDIO_LOAD_RETRIES
            ) {
              setAnalysisStatus(
                context,
                () =>
                  i18n.t("status.loadFailed", {
                    error: formatErrorForDisplay(audioResult.error),
                  }),
              );
              return;
            }
            await delay(ANALYSIS_POLL_INTERVAL_MS, controller.signal);
            continue;
          }
        }
        if (applyAnalysisResult(context, response, deps.onAnalysisLoaded)) {
          return;
        }
        completeApplyFailures += 1;
        if (completeApplyFailures >= MAX_COMPLETE_APPLY_RETRIES) {
          setAnalysisStatus(context, GENERIC_LOAD_ERROR_MESSAGE);
          return;
        }
      }
      await delay(ANALYSIS_POLL_INTERVAL_MS, controller.signal);
      if (controller.signal.aborted || isStaleLoad(generation)) {
        return;
      }
    }
  } finally {
    if (pollController === controller) {
      pollController = null;
      useAppStore.setState({ analysisPollInFlight: false });
    }
  }
}

// Stores the job id in the queued entry that is still active.
function adoptQueuedPlaylistJob(
  deps: PlaybackDeps,
  track: PlaylistTrack,
  response: AnalysisResponse | null,
) {
  const jobId = response?.id;
  const playlist = useAppStore.getState().playlist;
  const active = isPlaylistActive(playlist) ? playlist.tracks[playlist.currentIndex] : null;
  if (!jobId || !active || playlistTrackKey(active) !== playlistTrackKey(track)) {
    return;
  }
  const adopted = {
    ...withoutQueued(active),
    id: jobId,
    sourceType: normalizePlaylistSourceType(response.source_provider),
  };
  // An entry for the same job is merged into this one: keep its stored tuning and mode.
  const existing = playlist.tracks.find(
    (candidate) => playlistTrackKey(candidate) === playlistTrackKey(adopted),
  );
  const tuningParams = existing
    ? (existing.tuningParams ?? null)
    : favoriteTuningParams(useAppStore.getState().favorites, jobId);
  useAppStore.setState({
    playlist: replaceActivePlaylistTrack(playlist, {
      ...adopted,
      tuningParams,
      playMode: (existing ?? adopted).playMode,
    }),
    // The job URL and the analysis read this tuning, which is then synced back into the entry.
    tuningParams,
  });
  savePlaylist(useAppStore.getState().playlist);
  deps.onPlaylistChange?.();
}

function withoutQueued(track: PlaylistTrack): PlaylistTrack {
  const { queued: _queued, ...rest } = track;
  return rest;
}

async function continueTrackLoadWithResponse(
  context: AppContext,
  deps: PlaybackDeps,
  response: AnalysisResponse | null,
): Promise<boolean> {
  const generation = getLoadGeneration();
  if (!response?.id) {
    setAnalysisStatus(context, GENERIC_LOAD_ERROR_MESSAGE);
    return false;
  }
  normalizeTrackIdentityFromResponse(deps, response);
  if (!useAppStore.getState().audioLoaded) {
    await tryLoadCachedAudio(context, response.id);
  }
  if (isStaleLoad(generation)) {
    return false;
  }
  maybeUpdateDeleteEligibility(response, response.id);
  if (isAnalysisInProgress(response)) {
    await pollAnalysis(context, deps, response.id);
    return !isStaleLoad(generation);
  }
  if (isAnalysisFailed(response)) {
    setAnalysisStatus(
      context,
      () =>
        formatErrorForDisplay(response.error, {
          sourceProvider: response.source_provider,
          errorCode: response.error_code,
          fallback: i18n.t("status.loadingFailed"),
        }),
    );
    return false;
  }
  if (isAnalysisComplete(response)) {
    if (!useAppStore.getState().audioLoaded) {
      const audioResult = await loadAudioFromJobDetailed(context, response.id);
      if (isStaleLoad(generation)) {
        return false;
      }
      if (!audioResult.ok) {
        if (audioResult.fatal) {
          setAnalysisStatus(
            context,
            () =>
              i18n.t("status.loadFailed", {
                error: formatErrorForDisplay(audioResult.error),
              }),
          );
          return false;
        }
        await pollAnalysis(context, deps, response.id);
        return !isStaleLoad(generation);
      }
    }
    if (!applyAnalysisResult(context, response, deps.onAnalysisLoaded)) {
      return false;
    }
    return true;
  }
  return false;
}

function normalizeTrackIdentityFromResponse(
  deps: PlaybackDeps,
  response: AnalysisResponse,
) {
  if (!response.id) {
    return;
  }
  const previousTrackId = useAppStore.getState().lastTrackId;
  useAppStore.setState({ lastJobId: response.id });
  useAppStore.setState({ lastTrackId: response.id });
  if (typeof response.source_provider === "string") {
    useAppStore.setState({ lastSourceProvider: response.source_provider });
  }
  if (previousTrackId !== response.id) {
    deps.onTrackChange?.(response.id);
    const { navigateToTrackWithState, tuningParams, playMode } = useAppStore.getState();
    // A user who left Listen stays where they are; returning to Listen shows the job URL.
    if (useAppStore.getState().activeTabId === "play") {
      navigateToTrackWithState(response.id, { replace: true, tuningParams, playMode });
    }
  }
}

// A track queued from search has no job id until its job is found or created.
type LoadSource = { type: "job"; id: string } | { type: "queued"; track: PlaylistTrack };

async function loadTrack(
  context: AppContext,
  deps: PlaybackDeps,
  source: LoadSource,
  options?: TrackLoadOptions,
): Promise<boolean> {
  const queuedTrack = source.type === "queued" ? source.track : null;
  const trackId = source.type === "queued" ? source.track.id : source.id;
  resetForNewTrack(context, { clearTuning: !options?.preserveUrlTuning });
  useAppStore.getState().setActiveTab("play");
  // With a job id the track is assumed analyzed until the server says otherwise; without one, the load is pending.
  setLoadingStep(context, queuedTrack ? PENDING_STEP : TRACK_STEP);
  useAppStore.setState({
    lastJobId: queuedTrack ? null : trackId,
    lastTrackId: trackId,
    lastSourceProvider: options?.selectedTrack?.sourceType ?? null,
  });
  deps.onTrackChange?.(trackId);
  const generation = getLoadGeneration();
  if (!queuedTrack) {
    await tryLoadCachedAudio(context, trackId);
    if (isStaleLoad(generation)) {
      return false;
    }
  }
  try {
    let response = queuedTrack
      ? await fetchJobBySource("youtube", trackId)
      : await fetchAnalysis(trackId);
    // A newer load superseded this one while its initial request was in
    // flight; its response must not rewrite identity, URL, or status.
    if (isStaleLoad(generation)) {
      return false;
    }
    if (queuedTrack) {
      // Create the job with the entry's Spotify title/artist.
      response ??= await startYoutubeAnalysis({
        youtube_id: trackId,
        title: queuedTrack.title,
        artist: queuedTrack.artist,
      });
      if (isStaleLoad(generation)) {
        return false;
      }
      // A failed job keeps the entry queued, so the playlist rolls back to the previous entry.
      if (!isAnalysisFailed(response)) {
        adoptQueuedPlaylistJob(deps, queuedTrack, response);
      }
      if (isAnalysisComplete(response)) {
        setLoadingStep(context, TRACK_STEP);
      }
    } else {
      if (response === null) {
        options?.onJobMissing?.();
      }
      if (isAnalysisFailed(response)) {
        response = await retryJob(trackId);
        if (isStaleLoad(generation)) {
          return false;
        }
      }
    }
    return await continueTrackLoadWithResponse(context, deps, response);
  } catch (err) {
    if (!isStaleLoad(generation)) {
      setAnalysisStatus(
        context,
        () => i18n.t("status.loadFailed", { error: formatErrorForDisplay(err) }),
      );
    }
    return false;
  }
}

export async function loadTrackByJobId(
  context: AppContext,
  deps: PlaybackDeps,
  jobId: string,
  options?: TrackLoadOptions,
) {
  handlePlaylistForNormalTrackLoad(deps, jobId, options);
  return await loadTrack(context, deps, { type: "job", id: jobId }, options);
}

// Loads the active playlist entry when it was queued from search.
export async function loadQueuedTrack(
  context: AppContext,
  deps: PlaybackDeps,
  track: PlaylistTrack,
) {
  return await loadTrack(context, deps, { type: "queued", track }, {
    preserveUrlTuning: true,
    selectedTrack: track,
  });
}

function handlePlaylistForNormalTrackLoad(
  deps: PlaybackDeps,
  jobId: string,
  options?: TrackLoadOptions,
) {
  if (options?.playlistLoad) {
    return;
  }
  if (options?.preservePlaylist) {
    reconcilePreservedPlaylistTrack(deps, jobId);
    return;
  }
  const playlist = useAppStore.getState().playlist ?? emptyPlaylist();
  useAppStore.setState({ playlist: playlist });
  const track =
    options?.selectedTrack ?? playlistTrackFromJobId(jobId, useAppStore.getState().tuningParams);
  if (isPlaylistActive(playlist)) {
    showReplacedToast(replacedPlaylistTrackTitle(playlist, track));
    useAppStore.setState({ playlist: replaceActivePlaylistTrack(playlist, track) });
    savePlaylist(useAppStore.getState().playlist);
    deps.onPlaylistChange?.();
    return;
  }
  setSingleTrackPlaylist(deps, track);
}

export function showReplacedToast(title: string | null) {
  if (title !== null) {
    showToast(i18n.t("playlist.replaced", { title }), { icon: "swap_horiz" });
  }
}

// A normal load outside an active playlist makes the loaded track the sole
// playlist entry, replacing any inactive saved playlist.
function setSingleTrackPlaylist(deps: PlaybackDeps, track: PlaylistTrack) {
  useAppStore.setState({ playlist: { tracks: [track], currentIndex: 0 } });
  savePlaylist(useAppStore.getState().playlist);
  deps.onPlaylistChange?.();
}

function reconcilePreservedPlaylistTrack(
  deps: PlaybackDeps,
  jobId: string,
) {
  const playlist = useAppStore.getState().playlist ?? emptyPlaylist();
  useAppStore.setState({ playlist: playlist });
  if (playlist.tracks.length < 2) {
    setSingleTrackPlaylist(
      deps,
      playlistTrackFromJobId(jobId, useAppStore.getState().tuningParams),
    );
    return;
  }
  // Job ids are unique; a deep link does not know its source type.
  const matchingIndex = playlist.tracks.findIndex((track) => track.id === jobId);
  if (matchingIndex >= 0) {
    if (playlist.currentIndex === matchingIndex) {
      return;
    }
    useAppStore.setState({ playlist: activatePlaylistTrack(playlist, matchingIndex) });
    deps.onPlaylistChange?.();
    return;
  }

  const nextTracks = playlist.tracks.slice(0, PLAYLIST_MAX_TRACKS);
  const nextTrack = playlistTrackFromJobId(jobId, useAppStore.getState().tuningParams);
  let nextCurrentIndex = nextTracks.length;
  if (nextTracks.length >= PLAYLIST_MAX_TRACKS) {
    nextCurrentIndex = PLAYLIST_MAX_TRACKS - 1;
    nextTracks[nextCurrentIndex] = nextTrack;
  } else {
    nextTracks.push(nextTrack);
  }
  useAppStore.setState({
    playlist: {
    tracks: nextTracks,
    currentIndex: nextCurrentIndex,
  }
  });
  savePlaylist(useAppStore.getState().playlist);
  deps.onPlaylistChange?.();
}

function playlistTrackFromJobId(
  jobId: string,
  tuningParams: string | null,
): PlaylistTrack {
  return {
    id: jobId,
    sourceType: "upload",
    title: i18n.t("common.untitled"),
    artist: "",
    duration: null,
    tuningParams,
  };
}

function syncActivePlaylistTrackFromLoaded() {
  const playlist = useAppStore.getState().playlist ?? emptyPlaylist();
  useAppStore.setState({ playlist: playlist });
  if (!isPlaylistActive(playlist)) {
    return;
  }
  const track = playlist.tracks[playlist.currentIndex];
  if (!track) {
    return;
  }
  const {
    lastTrackId,
    lastSourceProvider,
    trackTitle,
    trackArtist,
    trackDurationSec,
    tuningParams,
  } = useAppStore.getState();
  useAppStore.setState({
    playlist: replaceActivePlaylistTrack(useAppStore.getState().playlist, {
      ...track,
      id: lastTrackId ?? track.id,
      sourceType: normalizePlaylistSourceType(
        lastSourceProvider ?? track.sourceType,
      ),
      title: trackTitle || track.title || i18n.t("common.untitled"),
      artist: trackArtist || track.artist || "",
      duration: trackDurationSec,
      tuningParams,
    }),
  });
}

// Swing and Instrumental reach the player only after a jukebox render, so a switch
// to jukebox on the loaded track starts it.
export function prepareCarriedAudioMode(context: AppContext) {
  const { audioModePreparing, jukeboxAudioMode } = useAppStore.getState();
  if (
    audioModePreparing ||
    context.player.getJukeboxAudioMode() === jukeboxAudioMode
  ) {
    return;
  }
  maybePrepareSwingMode(context);
  maybePrepareInstrumentalMode(context);
}

export function cancelPoll() {
  if (!pollController) {
    return;
  }
  pollController.abort();
  pollController = null;
  useAppStore.setState({ analysisPollInFlight: false });
}

export function delay(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, ms);
    if (!signal) {
      return;
    }
    signal.addEventListener(
      "abort",
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

export async function tryLoadCachedAudio(
  context: AppContext,
  trackId: string,
) {
  const { autocanonizer, player } = context;
  const generation = getLoadGeneration();
  try {
    const cached = await readCachedTrack(trackId);
    if (!cached?.audio || isStaleLoad(generation)) {
      return false;
    }
    await player.decode(cached.audio);
    // Publish identity only after the decode survives supersession checks,
    // so a stale cached load can't overwrite a newer track's job id.
    if (isStaleLoad(generation)) {
      return false;
    }
    useAppStore.setState({ lastJobId: cached.jobId ?? null });
    touchCachedTrack(trackId, cached.audio.byteLength).catch((err) => {
      console.warn(`Cache touch failed: ${String(err)}`);
    });
    autocanonizer?.setAudio(player.getBuffer(), player.getContext());
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ audioLoadInFlight: false });
    updateVizVisibility();
    updateTrackInfo(context);
    maybePrepareSwingMode(context);
    maybePrepareInstrumentalMode(context);
    maybePrepareWubMachine(context);
    return true;
  } catch (err) {
    console.warn(`Cache lookup failed: ${String(err)}`);
    return false;
  }
}
