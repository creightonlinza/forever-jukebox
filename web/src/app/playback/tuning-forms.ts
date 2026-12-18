import type { AppContext } from "../context";
import type { JukeboxAudioMode } from "@forever-jukebox/shared/audio/BufferedAudioPlayer";
import {
  storeAnchorHighlight,
  storeUpcomingJumpHighlight,
} from "../anchorHighlight";
import { storeBranchStatsEnabled, storeCustomAnchorEnabled } from "../extrasMode";
import { discardCustomAnchorEdit, exitCustomAnchorEdit } from "./custom-anchor";
import { useAppStore } from "../store";
import {
  appendAudioModeParams,
  getAnchorParam,
  getDeletedEdgeIds,
  resetAudioModeToOff,
  syncTuningParamsState,
  writeTuningParamsToUrl,
} from "../tuning";
import { clearModeLoadingStep, showToast } from "../ui";
import {
  DEFAULT_MIN_LONG_BRANCH_PERCENT,
  hasNonDefaultTuning as engineHasNonDefaultTuning,
} from "@forever-jukebox/shared";
import {
  audioModeChangeAffectsPlayback,
  audioModeSupportsIntensity,
  clampAudioModeIntensity,
} from "@forever-jukebox/shared/audio/audioModes";
import { trackEvent, trackModeEnabled } from "../analytics";
import {
  closeTuning,
  updatePlayButton,
  updateTrackInfo,
} from "./status-ui";
import {
  canPrepareInstrumentalMode,
  prepareInstrumentalMode,
} from "./instrumental";
import { cancelInstrumentalRender } from "@forever-jukebox/shared/audio/instrumentalRenderer";
import { canPrepareSwingMode, prepareSwingMode } from "./swing";
import i18n from "../i18n";
import { MAX_RANDOM_BRANCH_DELTA } from "@forever-jukebox/shared/constants/playback";

const RANDOM_BRANCH_DELTA_PERCENT_SCALE = 100 / MAX_RANDOM_BRANCH_DELTA;

function getDeletedEdgeIdsFromGraph(
  graph: ReturnType<AppContext["engine"]["getGraphState"]>,
) {
  if (!graph) {
    return [];
  }
  return graph.allEdges.filter((edge) => edge.deleted).map((edge) => edge.id);
}

function applyDeletedEdgesById(context: AppContext, ids: number[]): boolean {
  if (ids.length === 0) {
    return false;
  }
  const graph = context.engine.getGraphState();
  if (!graph) {
    return false;
  }
  const edgeById = new Map(graph.allEdges.map((edge) => [edge.id, edge]));
  let changed = false;
  for (const id of ids) {
    const edge = edgeById.get(id);
    if (edge && !edge.deleted) {
      context.engine.deleteEdge(edge);
      changed = true;
    }
  }
  if (changed) {
    context.engine.rebuildGraph();
  }
  return changed;
}

export function applyDeletedEdges(context: AppContext, params: URLSearchParams) {
  const paramIds = getDeletedEdgeIds(params);
  const fallbackIds = useAppStore.getState().deletedEdgeIds;
  const ids = paramIds.length > 0 ? paramIds : fallbackIds;
  if (applyDeletedEdgesById(context, ids)) {
    const vizData = context.engine.getVisualizationData();
    useAppStore.setState({ vizData });
    if (vizData) {
      context.jukebox?.setData(vizData);
    }
  }
}

export function applyAnchorBranch(context: AppContext, params: URLSearchParams) {
  context.engine.applyAnchorParam(getAnchorParam(params));
}

export function syncDeletedEdgeState(context: AppContext) {
  const { engine } = context;
  useAppStore.setState({ deletedEdgeIds: getDeletedEdgeIdsFromGraph(engine.getGraphState()) });
  syncTuningParamsState(context);
}

// Only the slider-backed modes carry intensity, so the metric averages real
// adjustments instead of a constant default.
function trackAudioModeChange(mode: JukeboxAudioMode, intensity: number): void {
  trackEvent(
    "audio_mode",
    audioModeSupportsIntensity(mode)
      ? { audio_mode: mode, audio_intensity: intensity }
      : { audio_mode: mode },
  );
}

export type ExtrasApplyResult = {
  branchStatsChanged: boolean;
  audioModeChanged: boolean;
};

export type ExtrasFormValues = {
  bringItHomeMode: boolean;
  branchStatsEnabled: boolean;
  customAnchorEnabled: boolean;
  audioMode: JukeboxAudioMode;
  audioIntensity: number;
};

export function getExtrasFormValues(): ExtrasFormValues {
  const {
    playMode,
    bringItHomeMode,
    branchStatsEnabled,
    jukeboxAudioMode,
    audioIntensity,
    customAnchorEnabled,
  } = useAppStore.getState();
  const inJukeboxMode = playMode === "jukebox";
  return {
    bringItHomeMode: inJukeboxMode && bringItHomeMode,
    branchStatsEnabled: inJukeboxMode && branchStatsEnabled,
    customAnchorEnabled,
    audioMode: jukeboxAudioMode,
    audioIntensity,
  };
}

export function applyExtrasChanges(
  context: AppContext,
  values: ExtrasFormValues,
): ExtrasApplyResult {
  const { cowbellOverlay, engine, player } = context;
  const previousBranchStatsEnabled = useAppStore.getState().branchStatsEnabled;
  const previousAudioMode = useAppStore.getState().jukeboxAudioMode;
  const previousAudioIntensity = useAppStore.getState().audioIntensity;
  const previousBringItHomeMode = useAppStore.getState().bringItHomeMode;
  useAppStore.setState({
    bringItHomeMode:
      useAppStore.getState().playMode === "jukebox" && values.bringItHomeMode,
  });
  trackModeEnabled("bring_it_home_mode", previousBringItHomeMode, useAppStore.getState().bringItHomeMode, {
    ui_source: "extras",
  });
  if (useAppStore.getState().bringItHomeMode && useAppStore.getState().shiftBranching) {
    useAppStore.setState({ shiftBranching: false });
    engine.setForceBranch(false);
  }
  engine.setBringItHomeMode(useAppStore.getState().bringItHomeMode);
  trackModeEnabled(
    "custom_anchor_mode",
    useAppStore.getState().customAnchorEnabled,
    values.customAnchorEnabled,
  );
  // The toggle only shows the editor button; an anchor already set keeps playing.
  useAppStore.setState({ customAnchorEnabled: values.customAnchorEnabled });
  storeCustomAnchorEnabled(values.customAnchorEnabled);
  if (!values.customAnchorEnabled) {
    exitCustomAnchorEdit(context);
  }
  useAppStore.setState({
    branchStatsEnabled:
      useAppStore.getState().playMode === "jukebox" && values.branchStatsEnabled,
  });
  trackModeEnabled("branch_stats_mode", previousBranchStatsEnabled, useAppStore.getState().branchStatsEnabled);
  if (!useAppStore.getState().branchStatsEnabled) {
    useAppStore.setState({ branchStats: null });
  }
  storeBranchStatsEnabled(useAppStore.getState().branchStatsEnabled);
  const nextAudioMode = values.audioMode;
  const nextAudioIntensity = clampAudioModeIntensity(values.audioIntensity);
  useAppStore.setState({
    jukeboxAudioMode: nextAudioMode,
    audioIntensity: nextAudioIntensity,
  });
  if (nextAudioMode === "cowbell") {
    cowbellOverlay.enable();
  } else {
    cowbellOverlay.disable();
  }
  if (nextAudioMode !== "instrumental") {
    cancelInstrumentalRender();
  }
  if (nextAudioMode === "swing") {
    player.setJukeboxAudioModeIntensity(nextAudioIntensity);
    if (canPrepareSwingMode(context)) {
      prepareSwingMode(context);
    } else {
      showToast(i18n.t("playback.swingWhenLoaded"), {
        icon: "hourglass_top",
      });
    }
  } else if (nextAudioMode === "instrumental") {
    player.setJukeboxAudioModeIntensity(nextAudioIntensity);
    if (canPrepareInstrumentalMode(context)) {
      prepareInstrumentalMode(context);
    } else {
      showToast(i18n.t("playback.instrumentalWhenLoaded"), {
        icon: "hourglass_top",
      });
    }
  } else {
    useAppStore.setState({
      audioModeRenderToken: useAppStore.getState().audioModeRenderToken + (1),
    });
    useAppStore.setState({ audioModePreparing: false });
    clearModeLoadingStep();
    player.setJukeboxAudioMode(nextAudioMode, nextAudioIntensity);
    if (
      audioModeChangeAffectsPlayback(
        previousAudioMode,
        nextAudioMode,
        previousAudioIntensity,
        nextAudioIntensity,
      ) &&
      useAppStore.getState().playMode === "jukebox" &&
      (useAppStore.getState().isRunning || useAppStore.getState().isPaused)
    ) {
      engine.syncToPlaybackPosition();
    }
    updatePlayButton();
  }
  if (
    previousAudioMode !== nextAudioMode ||
    previousAudioIntensity !== nextAudioIntensity
  ) {
    trackAudioModeChange(nextAudioMode, nextAudioIntensity);
  }
  syncTuningParamsState(context);
  writeTuningParamsToUrl(useAppStore.getState().tuningParams, true);
  return {
    branchStatsChanged:
      previousBranchStatsEnabled !== useAppStore.getState().branchStatsEnabled,
    audioModeChanged: previousAudioMode !== useAppStore.getState().jukeboxAudioMode,
  };
}

export function resetExtrasDefaults(context: AppContext) {
  const { cowbellOverlay, engine, player } = context;
  const previousAudioMode = useAppStore.getState().jukeboxAudioMode;
  useAppStore.setState({ bringItHomeMode: false });
  engine.setBringItHomeMode(false);
  cowbellOverlay.disable();
  cancelInstrumentalRender();
  useAppStore.setState({
    audioModeRenderToken: useAppStore.getState().audioModeRenderToken + (1),
  });
  useAppStore.setState({ audioModePreparing: false });
  clearModeLoadingStep();
  resetAudioModeToOff(player);
  if (previousAudioMode !== "off") {
    trackAudioModeChange("off", useAppStore.getState().audioIntensity);
  }
  updatePlayButton();
  if (
    previousAudioMode !== "off" &&
    useAppStore.getState().playMode === "jukebox" &&
    (useAppStore.getState().isRunning || useAppStore.getState().isPaused)
  ) {
    engine.syncToPlaybackPosition();
  }
  syncTuningParamsState(context);
  writeTuningParamsToUrl(useAppStore.getState().tuningParams, true);
}

export type TuningFormValues = {
  threshold: number;
  computedThreshold: number | null;
  minProbPct: number;
  maxProbPct: number;
  rampPct: number;
  justBackwards: boolean;
  minLongBranchPercent: number;
  removeSequentialBranches: boolean;
  highlightAnchorBranch: boolean;
  highlightUpcomingJump: boolean;
};

// Snapshot the engine config for the React tuning form (the read half of
// the old syncTuningUI).

// Snapshot the engine config for the React tuning form (the read half of
// the old syncTuningUI).
export function getTuningFormValues(context: AppContext): TuningFormValues {
  const { engine } = context;
  const config = engine.getConfig();
  const graph = engine.getGraphState();
  const thresholdValue =
    config.currentThreshold === 0 && graph
      ? Math.round(graph.currentThreshold)
      : config.currentThreshold;
  // The engine's own default for this track, which is not the threshold in use
  // whenever the user has pinned one.
  const computedValue = graph ? Math.round(graph.computedThreshold) : null;
  return {
    threshold: thresholdValue,
    computedThreshold: computedValue,
    minProbPct: Math.round(config.minRandomBranchChance * 100),
    maxProbPct: Math.round(config.maxRandomBranchChance * 100),
    rampPct:
      Math.round(
        config.randomBranchChanceDelta * RANDOM_BRANCH_DELTA_PERCENT_SCALE * 10,
      ) / 10,
    justBackwards: config.justBackwards,
    minLongBranchPercent: config.justLongBranches
      ? (config.minLongBranchPercent ?? DEFAULT_MIN_LONG_BRANCH_PERCENT)
      : 0,
    removeSequentialBranches: config.removeSequentialBranches,
    highlightAnchorBranch: useAppStore.getState().highlightAnchorBranch,
    highlightUpcomingJump: useAppStore.getState().highlightUpcomingJump,
  };
}

// Reports which controls the user touched, never the values they chose: the
// values are high-cardinality and unreadable as GA dimensions.
export function changedTuningControls(
  previous: TuningFormValues,
  next: TuningFormValues,
): string[] {
  const controls: string[] = [];
  if (previous.threshold !== next.threshold) {
    controls.push("threshold");
  }
  if (
    previous.minProbPct !== next.minProbPct ||
    previous.maxProbPct !== next.maxProbPct ||
    previous.rampPct !== next.rampPct
  ) {
    controls.push("branch_probability");
  }
  if (previous.minLongBranchPercent !== next.minLongBranchPercent) {
    controls.push("min_branch_length");
  }
  if (previous.justBackwards !== next.justBackwards) {
    controls.push("just_backwards");
  }
  if (previous.removeSequentialBranches !== next.removeSequentialBranches) {
    controls.push("sequential");
  }
  if (previous.highlightAnchorBranch !== next.highlightAnchorBranch) {
    controls.push("anchor_highlight");
  }
  if (previous.highlightUpcomingJump !== next.highlightUpcomingJump) {
    controls.push("upcoming_jump_highlight");
  }
  return controls;
}

export function applyTuningChanges(
  context: AppContext,
  form: TuningFormValues,
): TuningFormValues {
  const { engine, jukebox } = context;
  const previousForm = getTuningFormValues(context);
  const threshold = form.threshold;
  const computed = form.computedThreshold;
  // The slider has no way to show "auto" — it displays the number the track resolved to — so
  // setting it to that number is the same as never having moved it, and both build the same
  // graph. Landing there returns the threshold to auto whatever it was before.
  const useAutoThreshold =
    computed !== null &&
    Number.isFinite(computed) &&
    threshold === computed;
  let minProb = form.minProbPct / 100;
  let maxProb = form.maxProbPct / 100;
  const ramp = form.rampPct / RANDOM_BRANCH_DELTA_PERCENT_SCALE;
  if (minProb > maxProb) {
    [minProb, maxProb] = [maxProb, minProb];
  }
  engine.updateConfig({
    currentThreshold: useAutoThreshold ? 0 : threshold,
    minRandomBranchChance: minProb,
    maxRandomBranchChance: maxProb,
    randomBranchChanceDelta: ramp,
    justBackwards: form.justBackwards,
    justLongBranches: form.minLongBranchPercent > 0,
    minLongBranchPercent:
      form.minLongBranchPercent > 0
        ? form.minLongBranchPercent
        : DEFAULT_MIN_LONG_BRANCH_PERCENT,
    removeSequentialBranches: form.removeSequentialBranches,
  });
  useAppStore.setState({ highlightAnchorBranch: form.highlightAnchorBranch });
  storeAnchorHighlight(useAppStore.getState().highlightAnchorBranch);
  jukebox?.setAnchorHighlightEnabled(useAppStore.getState().highlightAnchorBranch);
  useAppStore.setState({ highlightUpcomingJump: form.highlightUpcomingJump });
  storeUpcomingJumpHighlight(form.highlightUpcomingJump);
  // When on, the next engine update lights the arc.
  if (!form.highlightUpcomingJump) {
    jukebox?.setUpcomingJump(null, null);
  }
  engine.rebuildGraph();
  useAppStore.setState({ vizData: engine.getVisualizationData() });
  const data = useAppStore.getState().vizData;
  if (data) {
    jukebox?.setData(data);
  }
  const graph = engine.getGraphState();
  updateTrackInfo(context);
  let nextThreshold = threshold;
  let nextComputed: number | null;
  if (graph) {
    if (useAutoThreshold) {
      nextThreshold = Math.max(0, Math.round(graph.currentThreshold));
    }
    nextComputed = Math.round(graph.computedThreshold);
  } else {
    nextComputed = form.computedThreshold;
  }
  for (const control of changedTuningControls(previousForm, form)) {
    trackEvent("tune", { control });
  }
  syncTuningParamsState(context);
  writeTuningParamsToUrl(useAppStore.getState().tuningParams, true);
  closeTuning();
  return {
    ...form,
    threshold: nextThreshold,
    computedThreshold: nextComputed,
    minProbPct: Math.round(minProb * 100),
    maxProbPct: Math.round(maxProb * 100),
  };
}

export function hasNonDefaultTuning(context: AppContext): boolean {
  return engineHasNonDefaultTuning(context.engine, context.defaultConfig);
}

export function resetTuningDefaults(context: AppContext) {
  const { engine, jukebox } = context;
  discardCustomAnchorEdit(context);
  engine.clearDeletedEdges();
  engine.updateConfig(context.defaultConfig);
  engine.rebuildGraph();
  useAppStore.setState({ vizData: engine.getVisualizationData() });
  const data = useAppStore.getState().vizData;
  if (data) {
    jukebox?.setData(data);
  }
  syncDeletedEdgeState(context);
  // Serialize am/ai only in jukebox mode — autocanonizer URLs carry no tuning.
  const { jukeboxAudioMode, audioIntensity, playMode } = useAppStore.getState();
  const audioModeParams = new URLSearchParams();
  if (playMode === "jukebox") {
    appendAudioModeParams(audioModeParams, jukeboxAudioMode, audioIntensity);
  }
  const serialized = audioModeParams.toString();
  useAppStore.setState({
    tuningParams: serialized.length > 0 ? serialized : null,
  });
  writeTuningParamsToUrl(useAppStore.getState().tuningParams, true);
  updateTrackInfo(context);
}
