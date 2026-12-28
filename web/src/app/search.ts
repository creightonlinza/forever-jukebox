import type { AppContext, TabId } from "./context";
import { trackEvent } from "./analytics";
import { getLoadGeneration, isStaleLoad, tryLoadCachedAudio } from "./playback";
import {
  fetchJobByTrack,
  searchSpotify,
  searchYoutube,
  startYoutubeAnalysis,
  type AnalysisComplete,
} from "./api";
import { PENDING_STEP, type ToastOptions } from "./ui";
import { normalizePlaylistSourceType, type PlaylistTrack } from "./playlist";
import { addToPlaylist } from "./playlist-actions";
import {
  isAnalysisComplete,
  isAnalysisFailed,
  isAnalysisInProgress,
} from "./analysisStatus";
import { formatErrorForDisplay } from "./errorDisplay";
import { favoriteTuningParams } from "./favorites";
import {
  DEFAULT_SEARCH_HINT,
  DEFAULT_SEARCH_RESULTS,
  useAppStore,
  type LoadingState,
  type LocalizedText,
  type SearchResultsState,
} from "./store";
import i18n from "./i18n";
import { TRACK_STEP, jobLoadingStep } from "./job-progress";

export type SearchDeps = {
  setActiveTab: (tabId: TabId) => void;
  navigateToTab: (
    tabId: TabId,
    options?: { replace?: boolean; trackId?: string | null }
  ) => void;
  updateTrackUrl: (trackId: string, replace?: boolean) => void;
  setAnalysisStatus: (message: LocalizedText) => void;
  showToast: (message: string, options?: ToastOptions) => void;
  setLoadingStep: (step: LoadingState) => void;
  pollAnalysis: (jobId: string) => Promise<void>;
  applyAnalysisResult: (response: AnalysisComplete) => boolean;
  loadAudioFromJob: (jobId: string) => Promise<boolean>;
  resetForNewTrack: (options?: { clearTuning?: boolean }) => void;
  updateVizVisibility: () => void;
  onTrackChange?: (trackId: string | null) => void;
  onNormalTrackSelected?: (track: PlaylistTrack) => void;
};

function formatMinutes(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  if (Number.isInteger(rounded)) {
    return String(Math.trunc(rounded));
  }
  return String(rounded);
}

function getMaxTrackLengthMinutes(): number | null {
  const value = useAppStore.getState().appConfig?.max_track_length;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

function isTrackLengthAllowed(deps: SearchDeps, duration: number): boolean {
  const maxTrackLengthMinutes = getMaxTrackLengthMinutes();
  if (
    maxTrackLengthMinutes !== null &&
    Number.isFinite(duration) &&
    duration > maxTrackLengthMinutes * 60
  ) {
    deps.showToast(
      i18n.t("search.maxTrackLength", {
        minutes: formatMinutes(maxTrackLengthMinutes),
      }),
      { icon: "error", tone: "error" },
    );
    return false;
  }
  return true;
}

// The search panel renders these store values.
function setSearchResults(results: SearchResultsState) {
  useAppStore.setState({ searchResults: results });
}

function setSearchMessage(text: LocalizedText) {
  setSearchResults({ kind: "message", text });
}

function setSearchHint(text: LocalizedText) {
  useAppStore.setState({ searchHint: text });
}

export async function startYoutubeAnalysisFlow(
  context: AppContext,
  deps: SearchDeps,
  youtubeId: string,
  title: string,
  artist: string
) {
  deps.resetForNewTrack({ clearTuning: true });
  const generation = getLoadGeneration();
  resetSearchUI(context);
  useAppStore.setState({ audioLoaded: false });
  useAppStore.setState({ analysisLoaded: false });
  deps.updateVizVisibility();
  deps.setActiveTab("play");
  deps.setLoadingStep(PENDING_STEP);
  useAppStore.setState({ lastTrackId: youtubeId });
  useAppStore.setState({ lastSourceId: youtubeId });
  useAppStore.setState({ lastSourceProvider: "youtube" });
  deps.onTrackChange?.(youtubeId);
  deps.navigateToTab("play");
  await tryLoadCachedAudio(context, youtubeId);
  if (isStaleLoad(generation)) {
    return;
  }
  const payload = { youtube_id: youtubeId, title, artist };
  const response = await startYoutubeAnalysis(payload);
  if (isStaleLoad(generation)) {
    return;
  }
  if (!response?.id) {
    throw new Error("Invalid job response");
  }
  const jobId = response.id;
  const tuningParams = favoriteTuningParams(useAppStore.getState().favorites, response);
  useAppStore.setState({ tuningParams });
  deps.onNormalTrackSelected?.({
    id: jobId,
    sourceType: "youtube",
    title,
    artist,
    duration: null,
    tuningParams,
  });
  useAppStore.setState({ lastTrackId: jobId });
  useAppStore.setState({ lastJobId: jobId });
  useAppStore.setState({
    lastSourceId:
      typeof response.source_id === "string" ? response.source_id : youtubeId,
  });
  useAppStore.setState({ lastSourceProvider: response.source_provider ?? "youtube" });
  deps.onTrackChange?.(jobId);
  // A user who left Listen stays where they are; returning to Listen shows the job URL.
  if (useAppStore.getState().activeTabId === "play") {
    deps.updateTrackUrl(jobId, true);
  }
  await tryLoadCachedAudio(context, jobId);
  if (isStaleLoad(generation)) {
    return;
  }
  if (isAnalysisInProgress(response)) {
    const progress =
      typeof response.progress === "number" ? response.progress : null;
    deps.setLoadingStep(jobLoadingStep(response.status, progress, response.message));
  } else if (isAnalysisComplete(response)) {
    deps.setLoadingStep(TRACK_STEP);
  }
  await deps.pollAnalysis(jobId);
}

export async function showYoutubeMatches(
  _context: AppContext,
  deps: SearchDeps,
  name: string,
  artist: string,
  duration: number
) {
  const query = artist ? `${artist} - ${name}` : name;
  deps.navigateToTab("search", { replace: true });
  setSearchMessage(() => i18n.t("search.youtubeSearching"));
  setSearchHint(() => i18n.t("search.hintStep2"));
  try {
    const ytItems = await searchYoutube(query, duration);
    if (ytItems.length === 0) {
      setSearchMessage(() => i18n.t("search.youtubeNone"));
      setSearchHint(DEFAULT_SEARCH_HINT);
      return;
    }
    setSearchResults({
      kind: "youtube",
      items: ytItems.map((item) => ({ item, name, artist })),
    });
  } catch (err) {
    setSearchMessage(() =>
      i18n.t("search.youtubeSearchFailed", {
        error: formatErrorForDisplay(err),
      }),
    );
    setSearchHint(DEFAULT_SEARCH_HINT);
  }
}

export async function tryLoadExistingTrackByName(
  context: AppContext,
  deps: SearchDeps,
  title: string,
  artist: string
) {
  if (!artist) {
    return false;
  }
  setSearchMessage(() => i18n.t("search.checkingExisting"));
  setSearchHint(() => i18n.t("search.hintStep2"));
  const entryGeneration = getLoadGeneration();
  try {
    const response = await fetchJobByTrack(title, artist);
    // The user loaded another track while the lookup ran.
    if (isStaleLoad(entryGeneration)) {
      return true;
    }
    if (!response?.id) {
      return false;
    }
    const jobId = response.id;
    if (typeof response.source_provider === "string") {
      useAppStore.setState({ lastSourceProvider: response.source_provider });
    }
    useAppStore.setState({
      lastSourceId:
        typeof response.source_id === "string" ? response.source_id : null,
    });
    const sourceType =
      response.source_provider === "soundcloud" ||
      response.source_provider === "bandcamp" ||
      response.source_provider === "upload"
        ? response.source_provider
        : "youtube";
    const tuningParams = favoriteTuningParams(useAppStore.getState().favorites, response);
    deps.onNormalTrackSelected?.({
      id: jobId,
      sourceType,
      title,
      artist,
      duration: null,
      tuningParams,
    });
    deps.resetForNewTrack({ clearTuning: true });
    useAppStore.setState({ tuningParams });
    const generation = getLoadGeneration();
    resetSearchUI(context);
    useAppStore.setState({ audioLoaded: false });
    useAppStore.setState({ analysisLoaded: false });
    deps.updateVizVisibility();
    deps.setActiveTab("play");
    deps.setLoadingStep(TRACK_STEP);
    useAppStore.setState({ lastTrackId: jobId });
    deps.onTrackChange?.(jobId);
    deps.updateTrackUrl(jobId);
    useAppStore.setState({ lastJobId: jobId });
    if (isAnalysisInProgress(response)) {
      await deps.pollAnalysis(jobId);
      return true;
    }
    if (isAnalysisFailed(response)) {
      deps.setAnalysisStatus(
        () =>
          formatErrorForDisplay(response.error, {
            sourceProvider: response.source_provider,
            errorCode: response.error_code,
            fallback: i18n.t("status.loadingFailed"),
          }),
      );
      return true;
    }
    if (isAnalysisComplete(response)) {
      if (!useAppStore.getState().audioLoaded) {
        const audioLoaded = await deps.loadAudioFromJob(jobId);
        if (isStaleLoad(generation)) {
          return true;
        }
        if (!audioLoaded) {
          await deps.pollAnalysis(jobId);
          return true;
        }
      }
      deps.applyAnalysisResult(response);
      return true;
    }
    await deps.pollAnalysis(jobId);
    return true;
  } catch (err) {
    setSearchMessage(() =>
      i18n.t("search.lookupFailed", { error: formatErrorForDisplay(err) }),
    );
    return false;
  }
}

async function runSearch(_context: AppContext, _deps: SearchDeps) {
  const query = useAppStore.getState().searchQuery.trim().slice(0, 100);
  if (useAppStore.getState().searchQuery !== query) {
    useAppStore.setState({ searchQuery: query });
  }
  if (!query) {
    setSearchMessage(() => i18n.t("search.enterQuery"));
    return;
  }
  trackEvent("search", { search_term: query });
  setSearchMessage(() => i18n.t("search.spotifySearching"));
  setSearchHint(DEFAULT_SEARCH_HINT);
  try {
    const items = await searchSpotify(query);
    if (items.length === 0) {
      setSearchMessage(() => i18n.t("search.spotifyNone"));
      return;
    }
    setSearchResults({ kind: "spotify", items });
  } catch (err) {
    setSearchMessage(() =>
      i18n.t("search.searchFailed", { error: formatErrorForDisplay(err) }),
    );
  }
}

function resetSearchUI(_context: AppContext) {
  useAppStore.setState({
    searchQuery: "",
    searchResults: DEFAULT_SEARCH_RESULTS,
    searchHint: DEFAULT_SEARCH_HINT,
  });
}

// Result selection — the React panel passes item data instead of DOM events.
function selectYoutubeMatch(
  context: AppContext,
  deps: SearchDeps,
  selection: {
    youtubeId: string | null | undefined;
    name: string;
    artist: string;
    duration: number;
  },
) {
  const { youtubeId, name, artist, duration } = selection;
  if (!youtubeId) {
    deps.setAnalysisStatus(() => i18n.t("search.noYoutubeId"));
    return;
  }
  if (!isTrackLengthAllowed(deps, duration)) {
    return;
  }
  trackEvent("select_track", {
    ui_source: "search",
    track_id: youtubeId,
    track_title: artist ? `${name} — ${artist}` : name,
  });
  startYoutubeAnalysisFlow(context, deps, youtubeId, name, artist).catch((err) => {
    deps.setAnalysisStatus(
      () =>
        i18n.t("search.youtubeAnalysisFailed", {
          error: formatErrorForDisplay(err, { sourceProvider: "youtube" }),
        }),
    );
  });
}

function selectSpotifyMatch(
  context: AppContext,
  deps: SearchDeps,
  selection: { name: string; artist: string; duration: number },
) {
  const { name, artist, duration } = selection;
  if (!name) {
    return;
  }
  if (!isTrackLengthAllowed(deps, duration)) {
    return;
  }
  tryLoadExistingTrackByName(context, deps, name, artist).then((loaded) => {
    if (loaded) {
      trackEvent("select_track", {
        ui_source: "search",
        track_title: artist ? `${name} — ${artist}` : name,
      });
      return;
    }
    if (!Number.isFinite(duration)) {
      deps.setAnalysisStatus(() => i18n.t("search.noDuration"));
      return;
    }
    showYoutubeMatches(context, deps, name, artist, duration).catch((err) => {
      setSearchMessage(() =>
        i18n.t("search.youtubeSearchFailed", {
          error: formatErrorForDisplay(err),
        }),
      );
      setSearchHint(DEFAULT_SEARCH_HINT);
    });
  }).catch((err) => {
    setSearchMessage(() =>
      i18n.t("search.lookupFailed", { error: formatErrorForDisplay(err) }),
    );
  });
}

// Adds a Spotify result: by its job when one exists, else via the YouTube matches.
function addSpotifyMatch(
  context: AppContext,
  deps: SearchDeps,
  selection: {
    name: string;
    artist: string;
    duration: number;
    jobId: string | null;
    sourceProvider: string | null;
  },
) {
  const { name, artist, duration, jobId, sourceProvider } = selection;
  if (!name || !isTrackLengthAllowed(deps, duration)) {
    return;
  }
  if (jobId) {
    addToPlaylist(
      {
        id: jobId,
        sourceType: normalizePlaylistSourceType(sourceProvider),
        title: name,
        artist,
        duration: Number.isFinite(duration) ? duration : null,
        tuningParams: favoriteTuningParams(useAppStore.getState().favorites, {
          id: jobId,
          source_provider: sourceProvider,
        }),
      },
      "search",
    );
    return;
  }
  if (!Number.isFinite(duration)) {
    deps.showToast(i18n.t("search.noDuration"), { icon: "error", tone: "error" });
    return;
  }
  showYoutubeMatches(context, deps, name, artist, duration).catch((err) => {
    setSearchMessage(() =>
      i18n.t("search.youtubeSearchFailed", { error: formatErrorForDisplay(err) }),
    );
    setSearchHint(DEFAULT_SEARCH_HINT);
  });
}

// Queues a YouTube match without analyzing it; the playlist load starts the job.
// The Spotify name and artist are kept so the job later matches Spotify results.
function addYoutubeMatch(
  context: AppContext,
  deps: SearchDeps,
  selection: { youtubeId: string; name: string; artist: string; duration: number },
) {
  const { youtubeId, name, artist, duration } = selection;
  if (!youtubeId || !isTrackLengthAllowed(deps, duration)) {
    return;
  }
  const added = addToPlaylist(
    {
      id: youtubeId,
      sourceType: "youtube",
      title: name,
      artist,
      duration: Number.isFinite(duration) ? duration : null,
      queued: true,
    },
    "search",
  );
  if (added) {
    resetSearchUI(context);
  }
}

// Module singleton: init registers the search flow's runtime (context +
// deps) so SearchPanel calls these without the bridge prop. (Phase 4)
let searchContext: AppContext | null = null;
let searchDeps: SearchDeps | null = null;

export function setSearchRuntime(context: AppContext, deps: SearchDeps): void {
  searchContext = context;
  searchDeps = deps;
}

export function submitSearch(): Promise<void> {
  if (!searchContext || !searchDeps) {
    return Promise.resolve();
  }
  return runSearch(searchContext, searchDeps);
}

export function selectSpotify(selection: {
  name: string;
  artist: string;
  duration: number;
}): void {
  if (!searchContext || !searchDeps) {
    return;
  }
  selectSpotifyMatch(searchContext, searchDeps, selection);
}

export function selectYoutube(selection: {
  youtubeId: string | null | undefined;
  name: string;
  artist: string;
  duration: number;
}): void {
  if (!searchContext || !searchDeps) {
    return;
  }
  selectYoutubeMatch(searchContext, searchDeps, selection);
}

export function addSpotify(selection: {
  name: string;
  artist: string;
  duration: number;
  jobId: string | null;
  sourceProvider: string | null;
}): void {
  if (!searchContext || !searchDeps) {
    return;
  }
  addSpotifyMatch(searchContext, searchDeps, selection);
}

export function addYoutube(selection: {
  youtubeId: string;
  name: string;
  artist: string;
  duration: number;
}): void {
  if (!searchContext || !searchDeps) {
    return;
  }
  addYoutubeMatch(searchContext, searchDeps, selection);
}
