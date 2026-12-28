import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext, AppState } from "./context";
import type { AnchorParam } from "@forever-jukebox/shared";
import type { AnalysisComplete } from "./api";
import {
  applyExtrasChanges,
  applyAnalysisResult,
  getExtrasFormValues,
  getTuningFormValues,
  hasNonDefaultTuning,
  resetExtrasDefaults,
  resetTuningDefaults,
  applyTuningChanges,
  cancelPoll,
  changedTuningControls,
  loadAudioFromJob,
  loadTrackById,
  openExtras,
  pollAnalysis,
  resetForNewTrack,
  setSleepTimer,
  startJukeboxFromBeat,
  stopPlayback,
  syncDeletedEdgeState,
  togglePlayback,
  updateVizVisibility,
  updateListenTimeDisplay,
  type TuningFormValues,
} from "./playback";
import {
  DEFAULT_VISUALIZATION_INDEX,
  VISUALIZATION_LABELS,
} from "./constants";
import { setAppRuntime } from "./runtime";
import { PLAYLIST_MAX_TRACKS } from "./playlist";
import { useAppStore } from "./store";
import { setAnalysisStatus, setLoadingStep, showToast } from "./ui";
import { handleRouteChange } from "./routing";
import {
  applyExtrasAndSync,
  applyModeFromUrl,
  handleEdgeSelect,
  handleKeydown,
  handleKeyup,
  handleWindowBlur,
  initializePlayback,
  resetPlaybackUiForTest,
  selectPlayMode,
  setPlayMode,
} from "./playback-ui";
import { setWindowUrl } from "./__tests__/test-utils";

vi.mock("./ui", async (importActual) => {
  const actual = await importActual<typeof import("./ui")>();
  return {
    ...actual,
    showToast: vi.fn(),
    setAnalysisStatus: vi.fn(actual.setAnalysisStatus),
    setLoadingStep: vi.fn(actual.setLoadingStep),
  };
});
// The real isEditableTarget references HTMLElement, undefined in this
// DOM-less test env; the keyboard handlers only need a falsy result.
vi.mock("@forever-jukebox/shared/ui/editableTarget", () => ({
  isEditableTarget: vi.fn(() => false),
}));
vi.mock("./playback", async (importActual) => ({
  ...(await importActual<typeof import("./playback")>()),
  syncDeletedEdgeState: vi.fn(),
  updateTrackInfo: vi.fn(),
}));
import { getOrCreateSwingBuffer } from "@forever-jukebox/shared/audio/swingBufferCache";
import { renderSwingBuffer } from "@forever-jukebox/shared/audio/swingRenderer";
import {
  cancelInstrumentalRender,
  renderInstrumentalBuffer,
} from "@forever-jukebox/shared/audio/instrumentalRenderer";
import { ADMIN_KEY_STORAGE_KEY } from "./admin";
import { saveDeleteToken } from "./delete-tokens";

vi.mock("@forever-jukebox/shared/audio/swingBufferCache", () => ({
  getOrCreateSwingBuffer: vi.fn(
    (
      _sourceBuffer: AudioBuffer,
      _sourceIdentity: string | null,
      render: () => Promise<AudioBuffer>,
    ) => render(),
  ),
}));

vi.mock("@forever-jukebox/shared/audio/swingRenderer", () => ({
  renderSwingBuffer: vi.fn(async () => ({ duration: 120 }) as AudioBuffer),
}));

vi.mock("@forever-jukebox/shared/audio/instrumentalRenderer", async (importActual) => ({
  ...(await importActual<typeof import("@forever-jukebox/shared/audio/instrumentalRenderer")>()),
  renderInstrumentalBuffer: vi.fn(() => new Promise<AudioBuffer>(() => {})),
  cancelInstrumentalRender: vi.fn(),
}));

vi.mock("./cache", () => ({
  readCachedTrack: vi.fn(async () => null),
  updateCachedTrack: vi.fn(async () => undefined),
  deleteCachedTrack: vi.fn(async () => undefined),
  moveCachedTrack: vi.fn(async () => false),
  touchCachedTrack: vi.fn(async () => undefined),
}));



function setLocalStorage() {
  const store = new Map<string, string>();
  globalThis.localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  } as Storage;
  return store;
}

// Status setters receive LocalizedText thunks; evaluate them so assertions
// can compare the resulting strings.
function localizedCalls(mock: unknown): unknown[][] {
  return (mock as ReturnType<typeof vi.fn>).mock.calls.map((call) =>
    call.map((arg) =>
      typeof arg === "function" ? (arg as () => unknown)() : arg,
    ),
  );
}

function lastLocalizedCall(mock: unknown): unknown[] | undefined {
  const calls = localizedCalls(mock);
  return calls[calls.length - 1];
}

const initialStoreState = useAppStore.getState();

beforeEach(() => {
  useAppStore.setState(initialStoreState, true);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true }) as Response),
  );
  setLocalStorage();
  vi.mocked(getOrCreateSwingBuffer).mockImplementation(
    (
      _sourceBuffer: AudioBuffer,
      _sourceIdentity: string | null,
      render: () => Promise<AudioBuffer>,
    ) => render(),
  );
  vi.mocked(renderSwingBuffer).mockResolvedValue({ duration: 120 } as AudioBuffer);
  vi.mocked(renderInstrumentalBuffer).mockImplementation(
    () => new Promise<AudioBuffer>(() => {}),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});


async function flushMicrotasks(count = 5) {
  for (let index = 0; index < count; index += 1) {
    await Promise.resolve();
  }
}



type TestAppContext = AppContext & {
  autocanonizer: NonNullable<AppContext["autocanonizer"]>;
  jukebox: NonNullable<AppContext["jukebox"]>;
};

// Engine mocks pin branches by id; these mirror JukeboxEngine's `ab` mapping on top of them.
function addAnchorParamMethods(engine: AppContext["engine"]) {
  const mock = engine as unknown as {
    getAnchorParam?: () => AnchorParam | null;
    applyAnchorParam?: (param: AnchorParam | null) => boolean;
  };
  mock.getAnchorParam ??= () => {
    const edgeId = engine.getUserAnchorEdgeId?.() ?? null;
    return edgeId === null ? null : { edgeId };
  };
  mock.applyAnchorParam ??= (param) => {
    if (!param || !("edgeId" in param)) {
      return false;
    }
    const edge = engine
      .getGraphState?.()
      ?.allEdges.find((candidate) => candidate.id === param.edgeId);
    if (!edge || edge.deleted || edge.dest.which >= edge.src.which) {
      return false;
    }
    engine.setUserAnchorEdge(edge);
    return true;
  };
}

function createContext(overrides?: Partial<AppContext>): TestAppContext {
  // the old plain-object harness defaulted the active tab to "play"
  useAppStore.setState({ activeTabId: "play" });
  const engineConfig = {
    maxBranches: 4,
    maxBranchThreshold: 80,
    currentThreshold: 0,
    minRandomBranchChance: 0.18,
    maxRandomBranchChance: 0.5,
    randomBranchChanceDelta: 0.02,
    justBackwards: false,
    justLongBranches: false,
    removeSequentialBranches: false,
    minLongBranch: 0,
    minLongBranchPercent: 20,
  };
  let userAnchorEdgeId: number | null = null;
  let playVelocity = 1;
  const engine = {
    getConfig: vi.fn(() => ({ ...engineConfig })),
    updateConfig: vi.fn((partial: Record<string, unknown>) => {
      Object.assign(engineConfig, partial);
    }),
    rebuildGraph: vi.fn(),
    loadAnalysis: vi.fn(),
    getGraphState: vi.fn(() => ({ currentThreshold: 45, computedThreshold: 30, allEdges: [], totalBeats: 0 })),
    getVisualizationData: vi.fn(() => ({ beats: [], edges: [] })),
    pauseJukebox: vi.fn(),
    syncToPlaybackPosition: vi.fn(),
    startJukebox: vi.fn(),
    play: vi.fn(),
    stopJukebox: vi.fn(),
    resetStats: vi.fn(),
    clearDeletedEdges: vi.fn(() => {
      userAnchorEdgeId = null;
    }),
    deleteEdge: vi.fn(),
    seekToBeat: vi.fn(),
    setForceBranch: vi.fn(),
    setBringItHomeMode: vi.fn(),
    getLastJumpWasBranch: vi.fn(() => true),
    getPlayVelocity: vi.fn(() => playVelocity),
    setPlayVelocity: vi.fn((velocity: number) => {
      playVelocity = Math.max(-16, Math.min(16, Math.trunc(velocity)));
    }),
    setFreezeCurrentBeat: vi.fn(),
    setUserAnchorEdge: vi.fn((edge: { id: number } | null) => {
      userAnchorEdgeId = edge ? edge.id : null;
    }),
    getUserAnchorEdgeId: vi.fn(() => userAnchorEdgeId),
    getSectionStartBeatIndices: vi.fn(() => []),
    onUpdate: vi.fn(),
  };
  const player = {
    getVolume: vi.fn(() => 0.5),
    getDuration: vi.fn(() => null),
    setVolume: vi.fn(),
    setOnEnded: vi.fn(),
    play: vi.fn(),
    isPlaying: vi.fn(() => true),
    pause: vi.fn(),
    stop: vi.fn(),
    seek: vi.fn(),
    setJukeboxAudioMode: vi.fn(),
    getJukeboxAudioMode: vi.fn(() => "off"),
    setJukeboxAudioModeIntensity: vi.fn(),
    getSourceBuffer: vi.fn(() => null),
    setRenderedJukeboxAudioBuffer: vi.fn(),
  };
  const autocanonizer = {
    setAnalysis: vi.fn(),
    setAudio: vi.fn(),
    setVolume: vi.fn(),
    setFinishOutSong: vi.fn(),
    reset: vi.fn(),
    stop: vi.fn(),
    start: vi.fn(),
    isReady: vi.fn(() => false),
    setOnBeat: vi.fn(),
    setOnEnded: vi.fn(),
    setOnSelect: vi.fn(),
    startAtIndex: vi.fn(),
    resetVisualization: vi.fn(),
    setVisible: vi.fn(),
    resizeNow: vi.fn(),
  };
  const wubmachine = {
    setVolume: vi.fn(),
    setLoop: vi.fn(),
    setRemix: vi.fn(),
    setOnTick: vi.fn(),
    setOnEnded: vi.fn(),
    setOnSelect: vi.fn(),
    setVisible: vi.fn(),
    resizeNow: vi.fn(),
    isReady: vi.fn(() => false),
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
  };
  const jukebox = {
    setData: vi.fn(),
    setAnchorHighlightEnabled: vi.fn(),
    setSelectedEdge: vi.fn(),
    setSelectedEdgeActive: vi.fn(),
    resizeActive: vi.fn(),
    refresh: vi.fn(),
    reset: vi.fn(),
    update: vi.fn(),
    setUpcomingJump: vi.fn(),
    setVisible: vi.fn(),
  };
  const cowbellOverlay = {
    enable: vi.fn(),
    disable: vi.fn(),
    isEnabled: vi.fn(() => false),
    handleBeatEnter: vi.fn(),
    cancelScheduledHits: vi.fn(),
    setSectionStartBeatIndices: vi.fn(),
    setVolume: vi.fn(),
    dispose: vi.fn(),
  };
  const context = {
    engine: engine as unknown as AppContext["engine"],
    player: player as unknown as AppContext["player"],
    autocanonizer: autocanonizer as unknown as AppContext["autocanonizer"],
    wubmachine: wubmachine as unknown as AppContext["wubmachine"],
    jukebox: jukebox as unknown as AppContext["jukebox"],
    cowbellOverlay: cowbellOverlay as unknown as AppContext["cowbellOverlay"],
    defaultConfig: engineConfig as unknown as AppContext["defaultConfig"],
    ...overrides,
  } as TestAppContext;
  addAnchorParamMethods(context.engine);
  // Flows that read the runtime singleton (e.g. setSleepTimer) resolve to this
  // test's context.
  setAppRuntime(context);
  return context;
}

function formValues(
  context: AppContext,
  overrides?: Partial<TuningFormValues>,
): TuningFormValues {
  return { ...getTuningFormValues(context), ...overrides };
}

describe("changedTuningControls", () => {
  const base: TuningFormValues = {
    threshold: 45,
    computedThreshold: 45,
    minProbPct: 18,
    maxProbPct: 50,
    rampPct: 10,
    justBackwards: false,
    minLongBranchPercent: 0,
    removeSequentialBranches: false,
    highlightAnchorBranch: false,
    highlightUpcomingJump: true,
  };

  it("reports nothing when the form is unchanged", () => {
    expect(changedTuningControls(base, { ...base })).toEqual([]);
  });

  it("ignores the derived computed threshold", () => {
    expect(changedTuningControls(base, { ...base, computedThreshold: 60 })).toEqual(
      [],
    );
  });

  it("groups the three probability sliders under one control", () => {
    expect(
      changedTuningControls(base, { ...base, minProbPct: 20, rampPct: 12 }),
    ).toEqual(["branch_probability"]);
  });

  it("names each changed control", () => {
    expect(
      changedTuningControls(base, {
        ...base,
        threshold: 50,
        minLongBranchPercent: 30,
        justBackwards: true,
        removeSequentialBranches: true,
        highlightAnchorBranch: true,
        highlightUpcomingJump: false,
      }),
    ).toEqual([
      "threshold",
      "min_branch_length",
      "just_backwards",
      "sequential",
      "anchor_highlight",
      "upcoming_jump_highlight",
    ]);
  });
});

describe("playback tuning", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setWindowUrl("http://localhost/listen/abc");
  });

  it("reads tuning form values from config and graph", () => {
    const context = createContext();
    useAppStore.setState({
      highlightAnchorBranch: true,
      highlightUpcomingJump: false,
    });
    const form = getTuningFormValues(context);
    expect(form.threshold).toBe(45);
    // The graph fake resolves to 45 while computing 30, so this fails if the
    // hint ever goes back to reporting the threshold in use.
    expect(form.computedThreshold).toBe(30);
    expect(form.minProbPct).toBe(18);
    expect(form.maxProbPct).toBe(50);
    expect(form.minLongBranchPercent).toBe(0);
    expect(form.highlightAnchorBranch).toBe(true);
    expect(form.highlightUpcomingJump).toBe(false);
  });

  it("preserves selected tuning while resetting for a new track", () => {
    // The URL still belongs to the previous track until the navigation lands.
    setWindowUrl("http://localhost/listen/old-track?thresh=55");
    const context = createContext();
    useAppStore.setState({ lastTrackId: "old-track" });
    useAppStore.setState({ tuningParams: "jb=1&d=2,8" });

    resetForNewTrack(context, { clearTuning: false });

    expect(useAppStore.getState().tuningParams).toBe("jb=1&d=2,8");
    expect(window.location.search).toBe("?thresh=55");
  });

  it("applies tuning changes and normalizes min/max", () => {
    const context = createContext();
    const result = applyTuningChanges(
      context,
      formValues(context, {
        minProbPct: 80,
        maxProbPct: 10,
        rampPct: 10,
        threshold: 50,
        computedThreshold: 50,
      }),
    );
    expect(result.minProbPct).toBe(10);
    expect(result.maxProbPct).toBe(80);
    expect(context.engine.updateConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        currentThreshold: 0,
        minRandomBranchChance: 0.1,
        maxRandomBranchChance: 0.8,
      }),
    );
    expect(result.threshold).toBe(45);
  });

  it("returns the threshold to auto when it is set back to the computed value", () => {
    const context = createContext();
    applyTuningChanges(
      context,
      formValues(context, { threshold: 45, computedThreshold: 30 }),
    );
    expect(context.engine.updateConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ currentThreshold: 45 }),
    );

    // Landing on the computed value un-pins whatever the threshold was before, so the same
    // gesture always means the same thing.
    applyTuningChanges(
      context,
      formValues(context, { threshold: 30, computedThreshold: 30 }),
    );
    expect(context.engine.updateConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({ currentThreshold: 0 }),
    );
  });

  it("applies minimum jump distance while preserving the Any baseline", () => {
    const context = createContext();
    applyTuningChanges(
      context,
      formValues(context, { minLongBranchPercent: 30 }),
    );
    expect(context.engine.updateConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        justLongBranches: true,
        minLongBranchPercent: 30,
      }),
    );

    applyTuningChanges(
      context,
      formValues(context, { minLongBranchPercent: 0 }),
    );
    expect(context.engine.updateConfig).toHaveBeenLastCalledWith(
      expect.objectContaining({
        justLongBranches: false,
        minLongBranchPercent: 20,
      }),
    );
  });

  it("updates visualization data when tuning changes apply", () => {
    const context = createContext({
      engine: {
        getConfig: vi.fn(() => ({
          currentThreshold: 0,
          minRandomBranchChance: 0.18,
          maxRandomBranchChance: 0.5,
          randomBranchChanceDelta: 0.02,
          justBackwards: false,
          justLongBranches: false,
          removeSequentialBranches: false,
        })),
        updateConfig: vi.fn(),
        rebuildGraph: vi.fn(),
        getGraphState: vi.fn(() => ({ currentThreshold: 45, computedThreshold: 30, allEdges: [], totalBeats: 0 })),
        getVisualizationData: vi.fn(() => ({ beats: [1], edges: [1] })),
      } as unknown as AppContext["engine"],
      jukebox: {
        setData: vi.fn(),
        setAnchorHighlightEnabled: vi.fn(),
        setSelectedEdge: vi.fn(),
        resizeActive: vi.fn(),
        reset: vi.fn(),
        update: vi.fn(),
        setUpcomingJump: vi.fn(),
      } as unknown as AppContext["jukebox"],
    });
    applyTuningChanges(
      context,
      formValues(context, { threshold: 40, computedThreshold: 45 }),
    );
    expect(useAppStore.getState().vizData).toEqual({ beats: [1], edges: [1] });
    expect(context.jukebox.setData).toHaveBeenCalledWith({ beats: [1], edges: [1] });
  });

  it("persists forced-branch highlight preference in localStorage", () => {
    const context = createContext();

    applyTuningChanges(
      context,
      formValues(context, { highlightAnchorBranch: true }),
    );

    expect(useAppStore.getState().highlightAnchorBranch).toBe(true);
    expect(localStorage.getItem("fj-highlight-anchor-branch")).toBe("1");
    expect(context.jukebox.setAnchorHighlightEnabled).toHaveBeenCalledWith(true);
  });

  it("persists the upcoming jump preference and clears the lit arc when turned off", () => {
    const context = createContext();
    expect(useAppStore.getState().highlightUpcomingJump).toBe(true);

    applyTuningChanges(
      context,
      formValues(context, { highlightUpcomingJump: false }),
    );

    expect(useAppStore.getState().highlightUpcomingJump).toBe(false);
    expect(localStorage.getItem("fj-highlight-upcoming-jump")).toBe("0");
    expect(context.jukebox.setUpcomingJump).toHaveBeenCalledWith(null, null);

    vi.mocked(context.jukebox.setUpcomingJump).mockClear();
    applyTuningChanges(
      context,
      formValues(context, { highlightUpcomingJump: true }),
    );

    expect(useAppStore.getState().highlightUpcomingJump).toBe(true);
    expect(localStorage.getItem("fj-highlight-upcoming-jump")).toBe("1");
    expect(context.jukebox.setUpcomingJump).not.toHaveBeenCalled();
  });

  it("applies branch stats toggle and audio mode from extras controls", () => {
    const context = createContext();
    useAppStore.setState({ isRunning: true });
    useAppStore.setState({ playMode: "jukebox" });

    const result = applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      branchStatsEnabled: true,
      audioMode: "daycore",
    });

    expect(result).toEqual({ branchStatsChanged: true, audioModeChanged: true });
    expect(useAppStore.getState().branchStatsEnabled).toBe(true);
    expect(useAppStore.getState().jukeboxAudioMode).toBe("daycore");
    expect(localStorage.getItem("fj-branch-stats-enabled")).toBe("1");
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith(
      "daycore",
      100,
    );
    expect(context.engine.syncToPlaybackPosition).toHaveBeenCalledTimes(1);
  });

  it("reports turning on custom anchor mode once, and not turning it off", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox", customAnchorEnabled: false });
    const gtag = vi.fn();
    vi.stubGlobal("window", { ...globalThis.window, gtag });

    applyExtrasChanges(context, { ...getExtrasFormValues(), customAnchorEnabled: true });
    applyExtrasChanges(context, { ...getExtrasFormValues(), customAnchorEnabled: true });
    applyExtrasChanges(context, { ...getExtrasFormValues(), customAnchorEnabled: false });

    const anchorEvents = gtag.mock.calls.filter((call) => call[1] === "custom_anchor_mode");
    expect(anchorEvents).toEqual([["event", "custom_anchor_mode", {}]]);
  });

  it("reports turning on branch stats and Bring It Home from Extras once each", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox", branchStatsEnabled: false, bringItHomeMode: false });
    const gtag = vi.fn();
    vi.stubGlobal("window", { ...globalThis.window, gtag });

    const on = { ...getExtrasFormValues(), branchStatsEnabled: true, bringItHomeMode: true };
    applyExtrasChanges(context, on);
    applyExtrasChanges(context, on);
    applyExtrasChanges(context, { ...on, branchStatsEnabled: false, bringItHomeMode: false });

    const modeEvents = gtag.mock.calls.filter(
      (call) => call[1] === "branch_stats_mode" || call[1] === "bring_it_home_mode",
    );
    expect(modeEvents).toEqual([
      ["event", "bring_it_home_mode", { ui_source: "extras" }],
      ["event", "branch_stats_mode", {}],
    ]);
  });

  it("shows stats for the already-selected branch once stats are enabled", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    const edge = {
      id: 4,
      src: { start: 10, which: 8 },
      dest: { start: 2, which: 2 },
      distance: 5,
      deleted: false,
    };
    useAppStore.setState({ selectedEdge: edge as AppState["selectedEdge"] });
    setAppRuntime(context);

    // The TuningModal apply flow: the wrapper syncs the popup when the
    // apply reports that the branch stats toggle changed.
    const result = applyExtrasAndSync(context, {
      ...getExtrasFormValues(),
      branchStatsEnabled: true,
    });
    expect(result.branchStatsChanged).toBe(true);

    const branchStats = useAppStore.getState().branchStats;
    expect(branchStats).not.toBeNull();
    expect(branchStats?.startBeatText).toBe("8");
    expect(branchStats?.endBeatText).toBe("2");
  });

  it("applies audio intensity from extras controls and writes the url param", () => {
    const context = createContext();
    useAppStore.setState({ isRunning: true });
    useAppStore.setState({ playMode: "jukebox" });

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "nightcore",
      audioIntensity: 130,
    });

    expect(useAppStore.getState().audioIntensity).toBe(130);
    // mode and intensity land in one atomic call so the player rebuilds its
    // chain and restarts the source exactly once for the combined change
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith(
      "nightcore",
      130,
    );
    expect(context.player.setJukeboxAudioModeIntensity).not.toHaveBeenCalled();
    expect(window.location.search).toContain("am=nightcore");
    expect(window.location.search).toContain("ai=130");
  });

  it("omits the intensity url param at the default value", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "nightcore",
      audioIntensity: 100,
    });

    expect(window.location.search).toContain("am=nightcore");
    expect(window.location.search).not.toContain("ai=");
  });

  it("resyncs the engine on an intensity-only change", () => {
    const context = createContext();
    useAppStore.setState({ isRunning: true });
    useAppStore.setState({ playMode: "jukebox" });

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "nightcore",
      audioIntensity: 100,
    });
    expect(context.engine.syncToPlaybackPosition).toHaveBeenCalledTimes(1);

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "nightcore",
      audioIntensity: 120,
    });
    expect(context.engine.syncToPlaybackPosition).toHaveBeenCalledTimes(2);

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "nightcore",
      audioIntensity: 120,
    });
    expect(context.engine.syncToPlaybackPosition).toHaveBeenCalledTimes(2);
  });

  it("applies cowbell as an audio mode from extras controls", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });

    const result = applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "cowbell",
    });

    expect(result).toEqual({ branchStatsChanged: false, audioModeChanged: true });
    expect(useAppStore.getState().jukeboxAudioMode).toBe("cowbell");
    expect(context.cowbellOverlay.enable).toHaveBeenCalledTimes(1);
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith(
      "cowbell",
      100,
    );
    expect(window.location.search).toContain("am=cowbell");
  });

  it("applies eight-bit as an audio mode from extras controls", () => {
    const context = createContext();
    useAppStore.setState({ analysisLoaded: true });
    useAppStore.setState({ audioLoaded: true });

    const result = applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "eight_bit",
    });

    expect(result).toEqual({ branchStatsChanged: false, audioModeChanged: true });
    expect(useAppStore.getState().jukeboxAudioMode).toBe("eight_bit");
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith(
      "eight_bit",
      100,
    );
    expect(window.location.search).toContain("am=eight_bit");
  });

  it("applies underwater as an audio mode from extras controls", () => {
    const context = createContext();

    const result = applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "underwater",
    });

    expect(result).toEqual({ branchStatsChanged: false, audioModeChanged: true });
    expect(useAppStore.getState().jukeboxAudioMode).toBe("underwater");
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith(
      "underwater",
      100,
    );
    expect(window.location.search).toContain("am=underwater");
  });

  it("applies cathedral as an audio mode from extras controls", () => {
    const context = createContext();

    const result = applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "cathedral",
    });

    expect(result).toEqual({ branchStatsChanged: false, audioModeChanged: true });
    expect(useAppStore.getState().jukeboxAudioMode).toBe("cathedral");
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith(
      "cathedral",
      100,
    );
    expect(window.location.search).toContain("am=cathedral");
  });

  it("resumes jukebox playback after preparing swing while already running", async () => {
    (globalThis.window as unknown as { setInterval: typeof setInterval }).setInterval =
      setInterval;
    (globalThis.window as unknown as { clearInterval: typeof clearInterval }).clearInterval =
      clearInterval;
    (globalThis.window as unknown as { setTimeout: typeof setTimeout }).setTimeout =
      setTimeout;
    (globalThis.window as unknown as { clearTimeout: typeof clearTimeout }).clearTimeout =
      clearTimeout;
    vi.stubGlobal("document", { fullscreenElement: null });
    const context = createContext();
    const sourceBuffer = { duration: 120 } as AudioBuffer;
    const swingBuffer = { duration: 120 } as AudioBuffer;
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ isRunning: true });
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ analysisLoaded: true });
    useAppStore.setState({
      vizData: {
      beats: [{ start: 0, duration: 1 }],
      edges: [],
    } as unknown as AppState["vizData"]
    });
    vi.mocked(context.player.getDuration).mockReturnValue(120);
    vi.mocked(context.player.getSourceBuffer).mockReturnValue(sourceBuffer);
    vi.mocked(renderSwingBuffer).mockResolvedValue(swingBuffer);
    useAppStore.setState({ lastTrackId: "track-1" });

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "swing",
    });
    await flushMicrotasks();

    // Stored under the track id so the swing render is reused next time.
    expect(vi.mocked(renderSwingBuffer)).toHaveBeenLastCalledWith(
      sourceBuffer,
      expect.anything(),
      expect.objectContaining({ trackId: "track-1" }),
    );
    expect(context.engine.pauseJukebox).toHaveBeenCalledTimes(1);
    expect(context.player.setRenderedJukeboxAudioBuffer).toHaveBeenCalledWith(
      "swing",
      swingBuffer,
    );
    expect(context.engine.startJukebox).toHaveBeenLastCalledWith(false);
    expect(context.engine.play).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().isRunning).toBe(true);
    expect(useAppStore.getState().isPaused).toBe(false);
  });

  it("cancels an instrumental render when another mode is applied", () => {
    const context = createContext();
    const sourceBuffer = { duration: 120 } as AudioBuffer;
    useAppStore.setState({
      playMode: "jukebox",
      audioLoaded: true,
      analysisLoaded: true,
    });
    vi.mocked(context.player.getSourceBuffer).mockReturnValue(sourceBuffer);

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "instrumental",
    });

    expect(renderInstrumentalBuffer).toHaveBeenCalledWith(
      sourceBuffer,
      null,
      expect.any(Function),
    );
    expect(cancelInstrumentalRender).not.toHaveBeenCalled();
    expect(useAppStore.getState().audioModePreparing).toBe(true);
    expect(context.player.setJukeboxAudioMode).not.toHaveBeenCalled();

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      audioMode: "nightcore",
    });

    expect(cancelInstrumentalRender).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().audioModePreparing).toBe(false);
    expect(context.player.setJukeboxAudioMode).toHaveBeenLastCalledWith(
      "nightcore",
      100,
    );
  });

  it("applies bring it home mode from extras controls", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ shiftBranching: true });

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      bringItHomeMode: true,
    });

    expect(useAppStore.getState().bringItHomeMode).toBe(true);
    expect(useAppStore.getState().shiftBranching).toBe(false);
    expect(context.engine.setForceBranch).toHaveBeenCalledWith(false);
    expect(context.engine.setBringItHomeMode).toHaveBeenCalledWith(true);
  });

  it("hides branch stats popup when extras branch stats is disabled", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ branchStatsEnabled: true });

    applyExtrasChanges(context, {
      ...getExtrasFormValues(),
      branchStatsEnabled: false,
    });

    expect(useAppStore.getState().branchStats).toBeNull();
  });

  it("resets extras options to defaults", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ branchStatsEnabled: true });
    useAppStore.setState({ bringItHomeMode: true });
    useAppStore.setState({ jukeboxAudioMode: "nightcore" });
    useAppStore.setState({ audioIntensity: 130 });

    resetExtrasDefaults(context);

    expect(useAppStore.getState().audioIntensity).toBe(100);
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith("off", 100);
    expect(useAppStore.getState().branchStatsEnabled).toBe(true);
    expect(localStorage.getItem("fj-branch-stats-enabled")).toBeNull();
    expect(useAppStore.getState().bringItHomeMode).toBe(false);
    expect(context.engine.setBringItHomeMode).toHaveBeenCalledWith(false);
    expect(useAppStore.getState().jukeboxAudioMode).toBe("off");
    expect(context.cowbellOverlay.disable).toHaveBeenCalledTimes(1);
  });

  it("reports non-default tuning against the context defaults", () => {
    const context = createContext();
    useAppStore.setState({ jukeboxAudioMode: "daycore", audioIntensity: 130 });
    expect(hasNonDefaultTuning(context)).toBe(false);

    vi.mocked(context.engine.getConfig).mockReturnValueOnce({
      ...context.defaultConfig,
      justBackwards: true,
    });
    expect(hasNonDefaultTuning(context)).toBe(true);

    vi.mocked(context.engine.getConfig).mockReturnValueOnce({
      ...context.defaultConfig,
      currentThreshold: 50,
    });
    expect(hasNonDefaultTuning(context)).toBe(true);

    vi.mocked(context.engine.getGraphState).mockReturnValueOnce({
      currentThreshold: 45,
      computedThreshold: 30,
      allEdges: [{ id: 2, deleted: true }],
      totalBeats: 0,
    } as unknown as ReturnType<AppContext["engine"]["getGraphState"]>);
    expect(hasNonDefaultTuning(context)).toBe(true);

    vi.mocked(context.engine.getVisualizationData).mockReturnValueOnce({
      userAnchorEdgeId: 7,
    } as unknown as ReturnType<AppContext["engine"]["getVisualizationData"]>);
    expect(hasNonDefaultTuning(context)).toBe(true);
  });

  it("preserves audio mode URL param when tuning reset clears other tuning params", () => {
    setWindowUrl("http://localhost/listen/abc?jb=1&thresh=30&ab=7&am=daycore");
    const context = createContext();
    useAppStore.setState({ tuningParams: "jb=1&thresh=30&ab=7&am=daycore" });
    useAppStore.setState({ jukeboxAudioMode: "daycore" });
    context.engine.setUserAnchorEdge(
      { id: 7 } as Parameters<AppContext["engine"]["setUserAnchorEdge"]>[0],
    );

    resetTuningDefaults(context);

    expect(useAppStore.getState().tuningParams).toBe("am=daycore");
    expect(window.location.search).toBe("?am=daycore");
    expect(useAppStore.getState().jukeboxAudioMode).toBe("daycore");
  });

  it("resets audio mode on track change", () => {
    setWindowUrl("http://localhost/listen/abc?am=daycore");
    const context = createContext();
    useAppStore.setState({ analysisLoaded: true });
    useAppStore.setState({ jukeboxAudioMode: "daycore" });

    resetForNewTrack(context);

    expect(useAppStore.getState().jukeboxAudioMode).toBe("off");
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith("off", 100);
  });

  it("applies stored deleted edges when analysis loads", () => {
    setWindowUrl("http://localhost/listen/abc");
    useAppStore.setState({ tuningParams: "d=1,3" });
    const graph = {
      currentThreshold: 45,
      computedThreshold: 30,
      allEdges: [
        { id: 1, deleted: false },
        { id: 2, deleted: false },
        { id: 3, deleted: false },
      ],
      totalBeats: 0,
    };
    const context = createContext({
      engine: {
        getConfig: vi.fn(() => ({
          currentThreshold: 0,
          minRandomBranchChance: 0.18,
          maxRandomBranchChance: 0.5,
          randomBranchChanceDelta: 0.02,
          justBackwards: false,
          justLongBranches: false,
          removeSequentialBranches: false,
        })),
        updateConfig: vi.fn(),
        loadAnalysis: vi.fn(),
        getSectionStartBeatIndices: vi.fn(() => []),
        getGraphState: vi.fn(() => graph),
        getVisualizationData: vi.fn(() => ({ beats: [], edges: [] })),
        deleteEdge: vi.fn((edge: { deleted: boolean }) => {
          edge.deleted = true;
        }),
        rebuildGraph: vi.fn(),
      } as unknown as AppContext["engine"],
    });

    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      result: { beats: [], track: {} },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(
      (context.engine.deleteEdge as ReturnType<typeof vi.fn>).mock.calls.length,
    ).toBe(2);
    expect(graph.allEdges[0].deleted).toBe(true);
    expect(graph.allEdges[2].deleted).toBe(true);
    expect(useAppStore.getState().deletedEdgeIds).toEqual([1, 3]);
  });

  it("keeps track deletion visible for admin mode regardless of track age", () => {
    localStorage.setItem(ADMIN_KEY_STORAGE_KEY, "secret");
    const context = createContext();
    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      created_at: "2020-01-01T00:00:00Z",
      result: { beats: [], track: {} },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(useAppStore.getState().deleteEligible).toBe(false);
    expect(useAppStore.getState().deleteEligibilityJobId).toBe("job123");
  });

  it("retains grace-window delete eligibility and label outside admin mode", () => {
    saveDeleteToken("job123", "token");
    const context = createContext();
    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      created_at: new Date().toISOString(),
      result: { beats: [], track: {} },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(useAppStore.getState().deleteEligible).toBe(true);
  });

  it("hides grace-window delete without this browser's delete token", () => {
    const context = createContext();
    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      created_at: new Date().toISOString(),
      result: { beats: [], track: {} },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(useAppStore.getState().deleteEligible).toBe(false);
  });

  it("applies the stored anchor branch when analysis loads", () => {
    setWindowUrl("http://localhost/listen/abc");
    useAppStore.setState({ tuningParams: "ab=3" });
    const anchorEdge = {
      id: 3,
      deleted: false,
      src: { which: 8 },
      dest: { which: 2 },
    };
    const context = createContext({
      engine: {
        getConfig: vi.fn(() => ({
          currentThreshold: 0,
          minRandomBranchChance: 0.18,
          maxRandomBranchChance: 0.5,
          randomBranchChanceDelta: 0.02,
          justBackwards: false,
          justLongBranches: false,
          removeSequentialBranches: false,
        })),
        updateConfig: vi.fn(),
        loadAnalysis: vi.fn(),
        getSectionStartBeatIndices: vi.fn(() => []),
        getGraphState: vi.fn(() => ({
          currentThreshold: 45,
          computedThreshold: 30,
          allEdges: [anchorEdge],
          totalBeats: 0,
        })),
        getVisualizationData: vi.fn(() => ({ beats: [], edges: [] })),
        deleteEdge: vi.fn(),
        rebuildGraph: vi.fn(),
        setUserAnchorEdge: vi.fn(),
        getUserAnchorEdgeId: vi.fn(() => 3),
      } as unknown as AppContext["engine"],
    });

    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      result: { beats: [], track: {} },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(context.engine.setUserAnchorEdge).toHaveBeenCalledWith(anchorEdge);
    expect(useAppStore.getState().tuningParams).toContain("ab=3");
  });

  it("ignores forward stored anchor branch ids", () => {
    setWindowUrl("http://localhost/listen/abc");
    useAppStore.setState({ tuningParams: "ab=4" });
    const forwardEdge = {
      id: 4,
      deleted: false,
      src: { which: 2 },
      dest: { which: 8 },
    };
    const context = createContext({
      engine: {
        getConfig: vi.fn(() => ({
          currentThreshold: 0,
          minRandomBranchChance: 0.18,
          maxRandomBranchChance: 0.5,
          randomBranchChanceDelta: 0.02,
          justBackwards: false,
          justLongBranches: false,
          removeSequentialBranches: false,
        })),
        updateConfig: vi.fn(),
        loadAnalysis: vi.fn(),
        getSectionStartBeatIndices: vi.fn(() => []),
        getGraphState: vi.fn(() => ({
          currentThreshold: 45,
          computedThreshold: 30,
          allEdges: [forwardEdge],
          totalBeats: 0,
        })),
        getVisualizationData: vi.fn(() => ({ beats: [], edges: [] })),
        deleteEdge: vi.fn(),
        rebuildGraph: vi.fn(),
        setUserAnchorEdge: vi.fn(),
        getUserAnchorEdgeId: vi.fn(() => null),
      } as unknown as AppContext["engine"],
    });

    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      result: { beats: [], track: {} },
    };

    applyAnalysisResult(context, response);

    expect(context.engine.setUserAnchorEdge).not.toHaveBeenCalled();
  });

  it("adds nightcore suffix to displayed title in jukebox mode", () => {
    const context = createContext({
      engine: {
        getConfig: vi.fn(() => ({
          currentThreshold: 0,
          minRandomBranchChance: 0.18,
          maxRandomBranchChance: 0.5,
          randomBranchChanceDelta: 0.02,
          justBackwards: false,
          justLongBranches: false,
          removeSequentialBranches: false,
        })),
        updateConfig: vi.fn(),
        loadAnalysis: vi.fn(),
        getSectionStartBeatIndices: vi.fn(() => []),
        getGraphState: vi.fn(() => ({ currentThreshold: 45, computedThreshold: 30, allEdges: [], totalBeats: 0 })),
        getVisualizationData: vi.fn(() => ({ beats: [], edges: [] })),
        deleteEdge: vi.fn(),
        rebuildGraph: vi.fn(),
      } as unknown as AppContext["engine"],
    });
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ jukeboxAudioMode: "nightcore" });

    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      result: { beats: [], track: { title: "Song", artist: "Artist" } },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(useAppStore.getState().trackTitle).toBe("Song");
    expect(useAppStore.getState().trackArtist).toBe("Artist");
    expect(useAppStore.getState().jukeboxAudioMode).toBe("nightcore");
  });

  it("applies the stored audio mode when loading analysis", () => {
    setWindowUrl("http://localhost/listen/abc");
    useAppStore.setState({ tuningParams: "am=daycore" });
    const context = createContext({
      engine: {
        getConfig: vi.fn(() => ({
          currentThreshold: 0,
          minRandomBranchChance: 0.18,
          maxRandomBranchChance: 0.5,
          randomBranchChanceDelta: 0.02,
          justBackwards: false,
          justLongBranches: false,
          removeSequentialBranches: false,
        })),
        updateConfig: vi.fn(),
        loadAnalysis: vi.fn(),
        getSectionStartBeatIndices: vi.fn(() => [4, 12]),
        getGraphState: vi.fn(() => ({ currentThreshold: 45, computedThreshold: 30, allEdges: [], totalBeats: 0 })),
        getVisualizationData: vi.fn(() => ({ beats: [], edges: [] })),
        deleteEdge: vi.fn(),
        rebuildGraph: vi.fn(),
      } as unknown as AppContext["engine"],
    });
    useAppStore.setState({ playMode: "jukebox" });
    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      result: { beats: [], track: { title: "Song", artist: "Artist" } },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(useAppStore.getState().jukeboxAudioMode).toBe("daycore");
    expect(context.player.setJukeboxAudioMode).toHaveBeenCalledWith(
      "daycore",
      100,
    );
    expect(context.cowbellOverlay.setSectionStartBeatIndices).toHaveBeenCalledWith([
      4,
      12,
    ]);
    expect(useAppStore.getState().tuningParams).toContain("am=daycore");
  });

  describe("switching play mode", () => {
    const entry = { id: "job123", sourceType: "youtube" as const, title: "Song", artist: "", duration: null };
    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      result: { beats: [], track: { title: "Song", artist: "Artist" } },
    };

    function loadInAutocanonizer(tuningParams: string) {
      const context = createContext();
      vi.mocked(context.player.getSourceBuffer).mockReturnValue({ duration: 120 } as AudioBuffer);
      vi.mocked(context.engine.getVisualizationData).mockReturnValue({
        beats: [{ start: 0, duration: 1 }],
        edges: [],
      } as unknown as ReturnType<AppContext["engine"]["getVisualizationData"]>);
      useAppStore.setState({
        audioLoaded: true,
        lastTrackId: "job123",
        playlist: { tracks: [{ ...entry, tuningParams }], currentIndex: 0 },
        playMode: "autocanonizer",
        tuningParams,
      });
      applyAnalysisResult(context, response);
      return context;
    }

    it("keeps the playlist entry's tuning when a track loads outside jukebox mode", () => {
      loadInAutocanonizer("am=nightcore");

      expect(useAppStore.getState().playlist.tracks[0].tuningParams).toBe("am=nightcore");
      expect(window.location.search).toBe("");
    });

    it("prepares a carried swing mode on the switch to jukebox", () => {
      loadInAutocanonizer("am=swing");
      expect(renderSwingBuffer).not.toHaveBeenCalled();

      selectPlayMode("jukebox");

      expect(renderSwingBuffer).toHaveBeenCalledTimes(1);
      expect(useAppStore.getState().audioModePreparing).toBe(true);
    });

    it("prepares a carried swing mode when browser history returns to jukebox", async () => {
      const context = loadInAutocanonizer("am=swing");
      setWindowUrl("http://localhost/listen");

      applyModeFromUrl();
      await handleRouteChange(context, {}, "/listen");

      expect(useAppStore.getState().playMode).toBe("jukebox");
      expect(renderSwingBuffer).toHaveBeenCalledTimes(1);
    });

    it("prepares a carried instrumental mode on the switch to jukebox", () => {
      loadInAutocanonizer("jb=1");
      useAppStore.setState({ jukeboxAudioMode: "instrumental" });

      selectPlayMode("jukebox");

      expect(renderInstrumentalBuffer).toHaveBeenCalledTimes(1);
    });

    it("does not prepare swing again when the player already has it", () => {
      const context = loadInAutocanonizer("am=swing");
      vi.mocked(context.player.getJukeboxAudioMode).mockReturnValue("swing");

      selectPlayMode("jukebox");

      expect(renderSwingBuffer).not.toHaveBeenCalled();
    });

    it("does not prepare the old track's swing mode when a mode change precedes a load", () => {
      loadInAutocanonizer("am=swing");

      setPlayMode("jukebox");

      expect(renderSwingBuffer).not.toHaveBeenCalled();
    });

    it.each(["jb=1", null])("saves live tuning %s to the playlist entry on leaving jukebox", (tuningParams) => {
      createContext();
      useAppStore.setState({
        analysisLoaded: true,
        lastTrackId: "job123",
        playlist: { tracks: [{ ...entry, tuningParams: "thresh=50" }], currentIndex: 0 },
        tuningParams,
      });

      setPlayMode("autocanonizer");

      expect(useAppStore.getState().playlist.tracks[0].tuningParams ?? null).toBe(tuningParams);
      const stored = JSON.parse(localStorage.getItem("fj-playlist") ?? "{}");
      expect(stored.tracks[0].tuningParams ?? null).toBe(tuningParams);
    });

    it("leaves an active playlist entry that is not the loaded track unchanged", () => {
      createContext();
      const next = { ...entry, id: "job456", tuningParams: "thresh=50" };
      useAppStore.setState({
        analysisLoaded: true,
        lastTrackId: "job123",
        playlist: { tracks: [entry, next], currentIndex: 1 },
        tuningParams: "jb=1",
      });

      setPlayMode("autocanonizer");

      expect(useAppStore.getState().playlist.tracks).toEqual([entry, next]);
    });
  });

  it("opens tuning modal on extras tab", () => {
    useAppStore.setState({ tuningModalOpen: false, tuningModalTab: "tuning" });
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });

    openExtras(context);

    expect(useAppStore.getState().tuningModalOpen).toBe(true);
    expect(useAppStore.getState().tuningModalTab).toBe("extras");
  });

  it("falls back to the tuning tab when mode does not support extras", () => {
    useAppStore.setState({ tuningModalOpen: false, tuningModalTab: "tuning" });
    const context = createContext();
    useAppStore.setState({ playMode: "autocanonizer" });

    openExtras(context);

    expect(useAppStore.getState().tuningModalOpen).toBe(true);
    expect(useAppStore.getState().tuningModalTab).toBe("tuning");
  });

  it("applies stored tuning params and deleted edges together off Listen", () => {
    setWindowUrl("http://localhost/");
    useAppStore.setState({ tuningParams: "thresh=20&d=2" });
    const graph = {
      currentThreshold: 45,
      computedThreshold: 30,
      allEdges: [
        { id: 2, deleted: false },
        { id: 3, deleted: false },
      ],
      totalBeats: 0,
    };
    const updateConfig = vi.fn();
    const deleteEdge = vi.fn((edge: { deleted: boolean }) => {
      edge.deleted = true;
    });
    const context = createContext({
      engine: {
        getConfig: vi.fn(() => ({
          currentThreshold: 0,
          minRandomBranchChance: 0.18,
          maxRandomBranchChance: 0.5,
          randomBranchChanceDelta: 0.02,
          justBackwards: false,
          justLongBranches: false,
          removeSequentialBranches: false,
        })),
        updateConfig,
        loadAnalysis: vi.fn(),
        getSectionStartBeatIndices: vi.fn(() => []),
        getGraphState: vi.fn(() => graph),
        getVisualizationData: vi.fn(() => ({ beats: [], edges: [] })),
        deleteEdge,
        rebuildGraph: vi.fn(),
      } as unknown as AppContext["engine"],
    });

    const response: AnalysisComplete = {
      status: "complete",
      id: "job123",
      result: { beats: [], track: {} },
    };

    const applied = applyAnalysisResult(context, response);

    expect(applied).toBe(true);
    expect(updateConfig).toHaveBeenCalledWith(
      expect.objectContaining({ currentThreshold: 20 }),
    );
    expect(deleteEdge).toHaveBeenCalledTimes(1);
    expect(graph.allEdges[0].deleted).toBe(true);
    expect(useAppStore.getState().deletedEdgeIds).toEqual([2]);
    expect(window.location.href).toBe("http://localhost/");
  });
});

describe("playback timers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function setupSleepTimerClock(initialNowMs = 1000) {
    let nowMs = initialNowMs;
    vi.useFakeTimers();
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    (globalThis.window as unknown as { setTimeout: typeof setTimeout }).setTimeout =
      setTimeout;
    (globalThis.window as unknown as { clearTimeout: typeof clearTimeout }).clearTimeout =
      clearTimeout;
    vi.stubGlobal("document", { fullscreenElement: null });
    return {
      setNow(nextNowMs: number) {
        nowMs = nextNowMs;
      },
    };
  }

  it("updates listen time display", () => {
    createContext();
    useAppStore.setState({ playTimerMs: 1000 });
    useAppStore.setState({ lastPlayStamp: 0 });
    vi.spyOn(performance, "now").mockReturnValue(1000);
    updateListenTimeDisplay();
    expect(useAppStore.getState().listenTimeText).toBe("00:00:02");
  });

  it("maps null, zero, negative, and unknown sleep timer durations to off", () => {
    setupSleepTimerClock();
    createContext();

    for (const durationMs of [null, 0, -1, Number.NaN]) {
      setSleepTimer(30 * 60 * 1000);
      setSleepTimer(durationMs);

      expect(useAppStore.getState().sleepTimer).toEqual({
        configuredDurationMs: null,
        endTimeMs: null,
        remainingMs: 0,
      });
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("sets sleep timer state from monotonic time", () => {
    setupSleepTimerClock(5000);
    createContext();

    setSleepTimer(15 * 60 * 1000);

    expect(useAppStore.getState().sleepTimer).toEqual({
      configuredDurationMs: 15 * 60 * 1000,
      endTimeMs: 905000,
      remainingMs: 15 * 60 * 1000,
    });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
  });

  it("replacing a sleep timer cancels the old expiry", () => {
    const clock = setupSleepTimerClock(1000);
    const context = createContext();
    useAppStore.setState({ isRunning: true });

    setSleepTimer(1000);
    setSleepTimer(5000);
    clock.setNow(2000);
    vi.advanceTimersByTime(1000);

    expect(context.engine.stopJukebox).not.toHaveBeenCalled();
    expect(useAppStore.getState().sleepTimer.configuredDurationMs).toBe(5000);
    expect(useAppStore.getState().sleepTimer.remainingMs).toBe(4000);
  });

  it("expires by clearing timer state, stopping playback, and exiting fullscreen", () => {
    const clock = setupSleepTimerClock(1000);
    const exitFullscreen = vi.fn(async () => undefined);
    vi.stubGlobal("document", {
      fullscreenElement: {},
      exitFullscreen,
    });
    const context = createContext();
    useAppStore.setState({ isRunning: true });
    useAppStore.setState({ isPaused: false });
    useAppStore.setState({ playTimerMs: 1234 });
    useAppStore.setState({ beatsPlayedText: "8" });

    setSleepTimer(1000);
    clock.setNow(2000);
    vi.advanceTimersByTime(1000);

    expect(useAppStore.getState().sleepTimer).toEqual({
      configuredDurationMs: null,
      endTimeMs: null,
      remainingMs: 0,
    });
    expect(useAppStore.getState().isRunning).toBe(false);
    expect(useAppStore.getState().isPaused).toBe(false);
    expect(context.engine.stopJukebox).toHaveBeenCalled();
    expect(useAppStore.getState().beatsPlayedText).toBe("0");
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("schedules the final partial second without waiting a full extra tick", () => {
    const clock = setupSleepTimerClock(1000);
    const context = createContext();
    useAppStore.setState({ isRunning: true });

    setSleepTimer(1500);
    clock.setNow(2000);
    vi.advanceTimersByTime(1000);

    expect(useAppStore.getState().sleepTimer.remainingMs).toBe(500);
    expect(context.engine.stopJukebox).not.toHaveBeenCalled();

    clock.setNow(2499);
    vi.advanceTimersByTime(499);
    expect(context.engine.stopJukebox).not.toHaveBeenCalled();

    clock.setNow(2500);
    vi.advanceTimersByTime(1);
    expect(context.engine.stopJukebox).toHaveBeenCalled();
  });
});

describe("playback controls", () => {
  beforeEach(() => {
    setWindowUrl("http://localhost/listen/abc");
    vi.stubGlobal("document", { fullscreenElement: null });
    (globalThis.window as unknown as { setInterval: typeof setInterval }).setInterval =
      setInterval;
    (globalThis.window as unknown as { clearInterval: typeof clearInterval }).clearInterval =
      clearInterval;
    (globalThis.window as unknown as { setTimeout: typeof setTimeout }).setTimeout =
      setTimeout;
    (globalThis.window as unknown as { clearTimeout: typeof clearTimeout }).clearTimeout =
      clearTimeout;
  });

  it("pauses and resumes without resetting when already started", () => {
    const context = createContext();
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ analysisLoaded: true });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);

    togglePlayback(context);

    expect(context.engine.resetStats).toHaveBeenCalledTimes(1);
    expect(context.engine.startJukebox).toHaveBeenCalledWith(true);
    expect(useAppStore.getState().isRunning).toBe(true);
    expect(useAppStore.getState().isPaused).toBe(false);

    togglePlayback(context);

    expect(context.engine.pauseJukebox).toHaveBeenCalledTimes(1);
    expect(context.engine.syncToPlaybackPosition).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().isRunning).toBe(false);
    expect(useAppStore.getState().isPaused).toBe(true);

    togglePlayback(context);

    expect(context.engine.resetStats).toHaveBeenCalledTimes(1);
    expect(context.engine.startJukebox).toHaveBeenLastCalledWith(false);
    expect(context.engine.syncToPlaybackPosition).toHaveBeenCalledTimes(2);
    expect(useAppStore.getState().isRunning).toBe(true);
    expect(useAppStore.getState().isPaused).toBe(false);
  });

  it("clears the upcoming jump on pause", () => {
    const context = createContext();
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ analysisLoaded: true });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);

    togglePlayback(context);
    vi.mocked(context.jukebox.setUpcomingJump).mockClear();
    togglePlayback(context);

    expect(context.jukebox.setUpcomingJump).toHaveBeenCalledWith(null, null);
  });

  it("blocks jukebox playback while swing mode is preparing", () => {
    const context = createContext();
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ analysisLoaded: true });
    useAppStore.setState({ jukeboxAudioMode: "swing" });
    useAppStore.setState({ audioModePreparing: true });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);

    togglePlayback(context);

    expect(context.engine.play).not.toHaveBeenCalled();
    expect(context.engine.startJukebox).not.toHaveBeenCalled();
    expect(useAppStore.getState().isRunning).toBe(false);
  });

  it("blocks jukebox playback while instrumental mode is preparing", () => {
    const context = createContext();
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ analysisLoaded: true });
    useAppStore.setState({ jukeboxAudioMode: "instrumental" });
    useAppStore.setState({ audioModePreparing: true });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);

    togglePlayback(context);

    expect(context.engine.play).not.toHaveBeenCalled();
    expect(context.engine.startJukebox).not.toHaveBeenCalled();
    expect(useAppStore.getState().isRunning).toBe(false);
  });

  it("blocks beat-start playback while instrumental mode is preparing", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ jukeboxAudioMode: "instrumental" });
    useAppStore.setState({ audioModePreparing: true });
    useAppStore.setState({
      vizData: {
        beats: [{ start: 2, duration: 1 }],
        edges: [],
      } as unknown as AppState["vizData"],
    });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);

    startJukeboxFromBeat(context, 0);

    expect(context.player.seek).not.toHaveBeenCalled();
    expect(context.engine.startJukebox).not.toHaveBeenCalled();
  });

  it("shows only loading status panel while swing mode is preparing", () => {
    createContext();
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ analysisLoaded: true });
    useAppStore.setState({ jukeboxAudioMode: "swing" });
    useAppStore.setState({ audioModePreparing: true });

    updateVizVisibility();
  });

  it("blocks beat-start playback while swing mode is preparing", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ jukeboxAudioMode: "swing" });
    useAppStore.setState({ audioModePreparing: true });
    useAppStore.setState({
      vizData: {
      beats: [{ start: 2, duration: 1 }],
      edges: [],
    } as unknown as AppState["vizData"]
    });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);

    startJukeboxFromBeat(context, 0);

    expect(context.player.seek).not.toHaveBeenCalled();
    expect(context.engine.seekToBeat).not.toHaveBeenCalled();
    expect(context.engine.play).not.toHaveBeenCalled();
    expect(context.engine.startJukebox).not.toHaveBeenCalled();
  });

  it("stop clears paused state and forces next play to restart", () => {
    const context = createContext();
    useAppStore.setState({ audioLoaded: true });
    useAppStore.setState({ analysisLoaded: true });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);

    togglePlayback(context);
    togglePlayback(context);
    useAppStore.setState({ playTimerMs: 12345 });
    useAppStore.setState({ lastBeatIndex: 7 });
    useAppStore.setState({ beatsPlayedText: "7" });
    stopPlayback(context);

    expect(useAppStore.getState().isPaused).toBe(false);
    expect(useAppStore.getState().isRunning).toBe(false);
    expect(useAppStore.getState().playTimerMs).toBe(0);
    expect(useAppStore.getState().lastBeatIndex).toBe(null);
    expect(useAppStore.getState().beatsPlayedText).toBe("0");
    expect(context.engine.stopJukebox).toHaveBeenCalled();
    expect(context.engine.resetStats).toHaveBeenCalled();
    expect(context.jukebox.reset).toHaveBeenCalled();

    togglePlayback(context);

    expect(context.engine.resetStats).toHaveBeenCalledTimes(3);
    expect(context.engine.startJukebox).toHaveBeenLastCalledWith(true);
  });

  it("resumes audio output when selecting a beat while session is running", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ isRunning: true });
    useAppStore.setState({
      vizData: {
      beats: [{ start: 0, duration: 1 }],
      edges: [],
    } as unknown as AppState["vizData"]
    });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);
    (context.player.isPlaying as ReturnType<typeof vi.fn>).mockReturnValue(false);

    startJukeboxFromBeat(context, 0);

    expect(context.player.seek).toHaveBeenCalledWith(0);
    expect(context.engine.seekToBeat).toHaveBeenCalledWith(0);
    expect(context.engine.play).toHaveBeenCalledTimes(1);
    expect(context.engine.startJukebox).not.toHaveBeenCalled();
  });

  it("does not replay when selecting a beat while already actively playing", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox" });
    useAppStore.setState({ isRunning: true });
    useAppStore.setState({
      vizData: {
      beats: [{ start: 2, duration: 1 }],
      edges: [],
    } as unknown as AppState["vizData"]
    });
    (context.player.getDuration as ReturnType<typeof vi.fn>).mockReturnValue(120);
    (context.player.isPlaying as ReturnType<typeof vi.fn>).mockReturnValue(true);

    startJukeboxFromBeat(context, 0);

    expect(context.player.seek).toHaveBeenCalledWith(2);
    expect(context.engine.seekToBeat).toHaveBeenCalledWith(0);
    expect(context.engine.play).not.toHaveBeenCalled();
    expect(context.engine.startJukebox).not.toHaveBeenCalled();
  });

  it("keeps listen time running when selecting an autocanonizer beat", () => {
    const context = createContext();
    (context.autocanonizer.isReady as ReturnType<typeof vi.fn>).mockReturnValue(
      true,
    );
    initializePlayback();
    useAppStore.setState({
      playMode: "autocanonizer",
      isRunning: true,
      playTimerMs: 3000,
      lastPlayStamp: 1000,
    });
    vi.spyOn(performance, "now").mockReturnValue(5000);
    const onSelect = (
      context.autocanonizer.setOnSelect as ReturnType<typeof vi.fn>
    ).mock.calls[0]?.[0] as ((index: number) => void) | undefined;

    onSelect?.(1);

    expect(context.autocanonizer.startAtIndex).toHaveBeenCalledWith(1);
    expect(useAppStore.getState().playTimerMs).toBe(3000);
    expect(useAppStore.getState().lastPlayStamp).toBe(1000);
  });

  it("plays, seeks and pauses the Wub Machine remix", () => {
    const context = createContext();
    const wubmachine = context.wubmachine as unknown as Record<
      "isReady" | "play" | "pause" | "setOnSelect",
      ReturnType<typeof vi.fn>
    >;
    initializePlayback();
    useAppStore.setState({ playMode: "wubmachine" });

    togglePlayback(context);
    expect(wubmachine.play).not.toHaveBeenCalled();
    expect(useAppStore.getState().isRunning).toBe(false);

    wubmachine.isReady.mockReturnValue(true);
    togglePlayback(context);
    expect(wubmachine.play).toHaveBeenLastCalledWith(undefined);
    expect(useAppStore.getState().isRunning).toBe(true);

    const onSelect = wubmachine.setOnSelect.mock.calls[0]?.[0] as (
      seconds: number,
    ) => void;
    onSelect(42);
    expect(wubmachine.play).toHaveBeenLastCalledWith(42);

    togglePlayback(context);
    expect(wubmachine.pause).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().isPaused).toBe(true);
  });

  it("draws the promoted jump target before moving a caught-up cursor", () => {
    const context = createContext();
    useAppStore.setState({ lastBeatIndex: 9 });

    initializePlayback();
    const onUpdate = context.engine.onUpdate as ReturnType<typeof vi.fn>;
    const listener = onUpdate.mock.calls[0]?.[0] as
      | ((state: {
          beatsPlayed: number;
          currentBeatIndex: number;
          currentTime: number;
          lastJumped: boolean;
          lastJumpTime: number | null;
          lastJumpFromIndex: number | null;
          lastJumpToIndex: number | null;
          currentThreshold: number;
          lastBranchPoint: number;
          curRandomBranchChance: number;
        }) => void)
      | undefined;

    listener?.({
      beatsPlayed: 12,
      currentBeatIndex: 2,
      currentTime: 1.2,
      lastJumped: true,
      lastJumpTime: 0,
      lastJumpFromIndex: 1,
      lastJumpToIndex: 0,
      currentThreshold: 20,
      lastBranchPoint: 1,
      curRandomBranchChance: 0.2,
    });

    expect(context.jukebox.update).toHaveBeenNthCalledWith(1, 0, true, 1);
    expect(context.jukebox.update).toHaveBeenNthCalledWith(2, 2, false, 0);
    expect(useAppStore.getState().lastBeatIndex).toBe(2);
  });

  it("moves the cursor without highlighting a transport-only jump", () => {
    const context = createContext();
    useAppStore.setState({ lastBeatIndex: 9 });
    vi.mocked(context.engine.getLastJumpWasBranch).mockReturnValue(false);

    initializePlayback();
    const onUpdate = context.engine.onUpdate as ReturnType<typeof vi.fn>;
    const listener = onUpdate.mock.calls[0]?.[0] as
      | ((state: {
          beatsPlayed: number;
          currentBeatIndex: number;
          currentTime: number;
          lastJumped: boolean;
          lastJumpTime: number | null;
          lastJumpFromIndex: number | null;
          lastJumpToIndex: number | null;
          currentThreshold: number;
          lastBranchPoint: number;
          curRandomBranchChance: number;
        }) => void)
      | undefined;

    listener?.({
      beatsPlayed: 12,
      currentBeatIndex: 2,
      currentTime: 1.2,
      lastJumped: true,
      lastJumpTime: 0,
      lastJumpFromIndex: 1,
      lastJumpToIndex: 0,
      currentThreshold: 20,
      lastBranchPoint: 1,
      curRandomBranchChance: 0.2,
    });

    expect(context.jukebox.update).toHaveBeenCalledTimes(1);
    expect(context.jukebox.update).toHaveBeenCalledWith(2, false, 9);
  });

  it("skips store writes on a tick with no beat or counter change", () => {
    const context = createContext();
    useAppStore.setState({ lastBeatIndex: 2, beatsPlayedText: "12" });

    initializePlayback();
    const onUpdate = context.engine.onUpdate as ReturnType<typeof vi.fn>;
    const listener = onUpdate.mock.calls[0]?.[0] as
      | ((state: {
          beatsPlayed: number;
          currentBeatIndex: number;
          currentTime: number;
          lastJumped: boolean;
          lastJumpTime: number | null;
          lastJumpFromIndex: number | null;
          lastJumpToIndex: number | null;
          currentThreshold: number;
          lastBranchPoint: number;
          curRandomBranchChance: number;
        }) => void)
      | undefined;
    const storeListener = vi.fn();
    const unsubscribe = useAppStore.subscribe(storeListener);

    listener?.({
      beatsPlayed: 12,
      currentBeatIndex: 2,
      currentTime: 1.2,
      lastJumped: false,
      lastJumpTime: null,
      lastJumpFromIndex: null,
      lastJumpToIndex: null,
      currentThreshold: 20,
      lastBranchPoint: 1,
      curRandomBranchChance: 0.2,
    });
    unsubscribe();

    expect(context.jukebox.update).toHaveBeenCalledWith(2, false, 2);
    expect(storeListener).not.toHaveBeenCalled();
  });

  it("passes the upcoming jump only while its highlight is on", () => {
    const context = createContext();

    initializePlayback();
    const onUpdate = context.engine.onUpdate as ReturnType<typeof vi.fn>;
    const listener = onUpdate.mock.calls[0]?.[0] as
      | ((state: Record<string, unknown>) => void)
      | undefined;
    const state = {
      beatsPlayed: 12,
      currentBeatIndex: 2,
      currentTime: 1.2,
      lastJumped: false,
      lastJumpTime: null,
      lastJumpFromIndex: null,
      lastJumpToIndex: null,
      currentThreshold: 20,
      lastBranchPoint: 1,
      curRandomBranchChance: 0.2,
      nextJumpFromIndex: 5,
      nextJumpToIndex: 1,
    };

    listener?.(state);
    expect(context.jukebox.setUpcomingJump).toHaveBeenLastCalledWith(5, 1);

    useAppStore.setState({ highlightUpcomingJump: false });
    listener?.(state);
    expect(context.jukebox.setUpcomingJump).toHaveBeenLastCalledWith(null, null);
  });
});

describe("playback branch shortcuts", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setWindowUrl("http://localhost/listen/abc");
  });

  function makeHandlers(context: AppContext) {
    resetPlaybackUiForTest();
    setAppRuntime(context);
    return {
      handlers: {
        handleEdgeSelect,
        handleKeydown,
        handleKeyup,
        handleWindowBlur,
      },
      // `showToast` (./ui) and `syncDeletedEdgeState` (./playback) are module
      // mocks; the handlers call the same instances we assert on here.
      showToast: vi.mocked(showToast),
      syncDeletedEdgeState: vi.mocked(syncDeletedEdgeState),
    };
  }

  function keyEvent(key: string) {
    return {
      key,
      repeat: false,
      target: null,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;
  }

  it("sets and clears the selected backward branch as the user anchor", () => {
    const context = createContext();
    const edge = {
      id: 7,
      src: { which: 8 },
      dest: { which: 2 },
      deleted: false,
    };
    useAppStore.setState({ selectedEdge: edge as AppState["selectedEdge"] });
    useAppStore.setState({
      vizData: {
      beats: [],
      edges: [edge],
      lastBranchPoint: 1,
      anchorEdgeId: null,
    } as unknown as AppState["vizData"]
    });
    const nextVizData = {
      beats: [],
      edges: [edge],
      lastBranchPoint: 1,
      anchorEdgeId: 7,
    };
    (
      context.engine.getVisualizationData as ReturnType<typeof vi.fn>
    ).mockReturnValue(nextVizData);
    const { handlers, showToast } = makeHandlers(context);
    const setEvent = keyEvent("A");

    handlers.handleKeydown(setEvent);

    expect(setEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(context.engine.setUserAnchorEdge).toHaveBeenCalledWith(edge);
    expect(context.jukebox.setData).toHaveBeenCalledWith(nextVizData);
    expect(context.jukebox.setSelectedEdgeActive).toHaveBeenCalledWith(edge);
    expect(showToast).toHaveBeenCalledWith("Anchor branch set");
    // The folded writeTuningParamsToUrl runs for real; assert the serialized
    // anchor it persists to the store (and thus the URL).
    expect(useAppStore.getState().tuningParams).toBe("ab=7");
    expect(window.location.search).toBe("?ab=7");

    const resetEvent = keyEvent("a");
    handlers.handleKeydown(resetEvent);

    expect(resetEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(context.engine.setUserAnchorEdge).toHaveBeenLastCalledWith(null);
    expect(showToast).toHaveBeenLastCalledWith("Anchor branch reset");
    expect(useAppStore.getState().tuningParams).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("redirects A on a forward branch to its backward twin", () => {
    const context = createContext();
    const forward = {
      id: 8,
      src: { which: 2 },
      dest: { which: 5 },
      deleted: false,
    };
    const twin = {
      id: 9,
      src: { which: 5 },
      dest: { which: 2 },
      deleted: false,
    };
    useAppStore.setState({
      selectedEdge: forward as AppState["selectedEdge"],
      activeVizIndex: DEFAULT_VISUALIZATION_INDEX,
      vizData: {
        beats: [],
        edges: [forward, twin],
        lastBranchPoint: 1,
        anchorEdgeId: null,
      } as unknown as AppState["vizData"],
    });
    const nextVizData = {
      beats: [],
      edges: [forward, twin],
      lastBranchPoint: 1,
      anchorEdgeId: 9,
    };
    (
      context.engine.getVisualizationData as ReturnType<typeof vi.fn>
    ).mockReturnValue(nextVizData);
    const { handlers, showToast } = makeHandlers(context);
    const event = keyEvent("A");

    handlers.handleKeydown(event);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(context.engine.setUserAnchorEdge).toHaveBeenCalledWith(twin);
    expect(useAppStore.getState().selectedEdge).toBe(twin);
    expect(context.jukebox.setSelectedEdgeActive).toHaveBeenCalledWith(twin);
    expect(showToast).toHaveBeenCalledWith("Anchor branch set");
    expect(useAppStore.getState().tuningParams).toBe("ab=9");
  });

  it("shows a toast instead of anchoring a forward branch with no backward twin", () => {
    const context = createContext();
    const edge = {
      id: 8,
      src: { which: 2 },
      dest: { which: 5 },
      deleted: false,
    };
    useAppStore.setState({
      selectedEdge: edge as AppState["selectedEdge"],
      activeVizIndex: DEFAULT_VISUALIZATION_INDEX,
      vizData: {
        beats: [],
        edges: [edge],
        lastBranchPoint: 1,
        anchorEdgeId: null,
      } as unknown as AppState["vizData"],
    });
    const { handlers, showToast } = makeHandlers(context);
    const event = keyEvent("A");

    handlers.handleKeydown(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(context.engine.setUserAnchorEdge).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith("Anchor requires a backward branch");
  });

  it("does not redirect to the backward twin on the arc visualization", () => {
    const context = createContext();
    const forward = {
      id: 8,
      src: { which: 2 },
      dest: { which: 5 },
      deleted: false,
    };
    const twin = {
      id: 9,
      src: { which: 5 },
      dest: { which: 2 },
      deleted: false,
    };
    useAppStore.setState({
      selectedEdge: forward as AppState["selectedEdge"],
      activeVizIndex: VISUALIZATION_LABELS.indexOf("Arc"),
      vizData: {
        beats: [],
        edges: [forward, twin],
        lastBranchPoint: 1,
        anchorEdgeId: null,
      } as unknown as AppState["vizData"],
    });
    const { handlers, showToast } = makeHandlers(context);
    const event = keyEvent("A");

    handlers.handleKeydown(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(context.engine.setUserAnchorEdge).not.toHaveBeenCalled();
    expect(useAppStore.getState().selectedEdge).toBe(forward);
    expect(showToast).toHaveBeenCalledWith("Anchor requires a backward branch");
  });

  it("ignores playback shortcuts while track delete confirmation is open", () => {
    useAppStore.setState({ deleteConfirmOpen: true });
    const context = createContext();
    useAppStore.setState({
      selectedEdge: {
      id: 9,
      src: { which: 8 },
      dest: { which: 2 },
      deleted: false,
    } as AppState["selectedEdge"]
    });
    const { handlers } = makeHandlers(context);
    const event = keyEvent("Delete");

    handlers.handleKeydown(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(context.engine.deleteEdge).not.toHaveBeenCalled();
    useAppStore.setState({ deleteConfirmOpen: false });
  });

  it("shows branch stats and enables delete for a selected active branch", () => {
    const context = createContext();
    useAppStore.setState({ branchStatsEnabled: true });
    const edge = {
      id: 12,
      src: { which: 8, start: 32 },
      dest: { which: 2, start: 8 },
      distance: 20,
      deleted: false,
    };
    const { handlers } = makeHandlers(context);

    handlers.handleEdgeSelect(edge as AppState["selectedEdge"]);

    expect(useAppStore.getState().selectedEdge).toBe(edge);
    expect(context.jukebox.setSelectedEdgeActive).toHaveBeenCalledWith(edge);
    const stats = useAppStore.getState().branchStats;
    expect(
      stats && { ...stats, title: stats.title(), direction: stats.direction() },
    ).toEqual({
      title: "Branch #12 stats",
      startText: "00:00:32",
      endText: "00:00:08",
      deltaText: "-00:00:24",
      startBeatText: "8",
      endBeatText: "2",
      beatDeltaText: "-6",
      direction: "Backward",
      similarityText: "75%",
      deleteDisabled: false,
    });
  });

  it("hides branch stats and disables delete for a deleted selected branch", () => {
    const context = createContext();
    useAppStore.setState({ branchStatsEnabled: true });
    const edge = {
      id: 13,
      src: { which: 8, start: 32 },
      dest: { which: 2, start: 8 },
      distance: 20,
      deleted: true,
    };
    const { handlers } = makeHandlers(context);

    handlers.handleEdgeSelect(edge as AppState["selectedEdge"]);

    expect(useAppStore.getState().branchStats?.deleteDisabled).toBe(true);
  });

  function branchEdge(id: number, deleted = false) {
    return { id, src: { which: id }, dest: { which: 0 }, deleted };
  }

  function setBranchState(
    edges: ReturnType<typeof branchEdge>[],
    selectedId: number | null,
  ) {
    const selected = edges.find((edge) => edge.id === selectedId) ?? null;
    useAppStore.setState({
      playMode: "jukebox",
      deleteConfirmOpen: false,
      selectedEdge: selected as AppState["selectedEdge"],
      vizData: {
        beats: [],
        edges,
        lastBranchPoint: 1,
        anchorEdgeId: null,
      } as unknown as AppState["vizData"],
    });
  }

  it("cycles to the next branch on ArrowRight and wraps around", () => {
    const context = createContext();
    const edges = [branchEdge(1), branchEdge(2), branchEdge(3)];
    setBranchState(edges, 3);
    const { handlers } = makeHandlers(context);
    const event = keyEvent("ArrowRight");

    handlers.handleKeydown(event);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    // From the last edge, wrap around to the first.
    expect(useAppStore.getState().selectedEdge?.id).toBe(1);
    expect(context.jukebox.setSelectedEdgeActive).toHaveBeenLastCalledWith(
      edges[0],
    );
  });

  it("cycles to the previous branch on ArrowLeft and wraps around", () => {
    const context = createContext();
    const edges = [branchEdge(1), branchEdge(2), branchEdge(3)];
    setBranchState(edges, 1);
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("ArrowLeft"));

    // From the first edge, wrap around to the last.
    expect(useAppStore.getState().selectedEdge?.id).toBe(3);
  });

  it("skips deleted edges when cycling branches", () => {
    const context = createContext();
    const edges = [branchEdge(1), branchEdge(2, true), branchEdge(3)];
    setBranchState(edges, 1);
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("ArrowRight"));

    // Edge 2 is deleted and filtered out, so next after 1 is 3.
    expect(useAppStore.getState().selectedEdge?.id).toBe(3);
  });

  it("ignores arrow keys when no branch is selected", () => {
    const context = createContext();
    setBranchState([branchEdge(1)], null);
    const { handlers } = makeHandlers(context);
    const event = keyEvent("ArrowRight");

    handlers.handleKeydown(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(context.jukebox.setSelectedEdgeActive).not.toHaveBeenCalled();
  });

  it("adjusts play velocity with brackets and allows key repeat", () => {
    const context = createContext();
    setBranchState([], null);
    const { handlers, showToast } = makeHandlers(context);
    const increment = keyEvent("]");
    Object.defineProperty(increment, "repeat", { value: true });

    handlers.handleKeydown(increment);
    handlers.handleKeydown(keyEvent("["));

    expect(context.engine.setPlayVelocity).toHaveBeenNthCalledWith(1, 2);
    expect(context.engine.setPlayVelocity).toHaveBeenNthCalledWith(2, 1);
    expect(showToast).toHaveBeenNthCalledWith(1, "Play velocity: +2", {
      key: "play-velocity",
    });
    expect(showToast).toHaveBeenNthCalledWith(2, "Play velocity: +1", {
      key: "play-velocity",
    });
    expect(increment.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("reports the capped play velocity", () => {
    const context = createContext();
    setBranchState([], null);
    const { handlers, showToast } = makeHandlers(context);
    context.engine.setPlayVelocity(16);
    vi.mocked(context.engine.setPlayVelocity).mockClear();

    handlers.handleKeydown(keyEvent("]"));

    expect(context.engine.setPlayVelocity).toHaveBeenCalledWith(17);
    expect(context.engine.getPlayVelocity()).toBe(16);
    expect(showToast).toHaveBeenCalledWith("Play velocity: +16", {
      key: "play-velocity",
    });
  });

  it("sets zero and normal play velocity with Down and Up", () => {
    const context = createContext();
    setBranchState([], null);
    const { handlers, showToast } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("ArrowDown"));
    handlers.handleKeydown(keyEvent("ArrowUp"));

    expect(context.engine.setPlayVelocity).toHaveBeenNthCalledWith(1, 0);
    expect(context.engine.setPlayVelocity).toHaveBeenNthCalledWith(2, 1);
    expect(showToast).toHaveBeenNthCalledWith(1, "Play velocity: 0", {
      key: "play-velocity",
    });
    expect(showToast).toHaveBeenNthCalledWith(2, "Play velocity: +1", {
      key: "play-velocity",
    });
  });

  it("holds Control to freeze and clears it on release or window blur", () => {
    const context = createContext();
    setBranchState([], null);
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("Control"));
    handlers.handleKeyup(keyEvent("Control"));
    handlers.handleKeydown(keyEvent("Control"));
    handlers.handleWindowBlur();

    expect(context.engine.setFreezeCurrentBeat).toHaveBeenNthCalledWith(1, true);
    expect(context.engine.setFreezeCurrentBeat).toHaveBeenNthCalledWith(2, false);
    expect(context.engine.setFreezeCurrentBeat).toHaveBeenNthCalledWith(3, true);
    expect(context.engine.setFreezeCurrentBeat).toHaveBeenNthCalledWith(4, false);
  });

  it("keeps Left and Right assigned to selected branch cycling", () => {
    const context = createContext();
    const edges = [branchEdge(1), branchEdge(2)];
    setBranchState(edges, 1);
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("ArrowRight"));

    expect(useAppStore.getState().selectedEdge?.id).toBe(2);
    expect(context.engine.setPlayVelocity).not.toHaveBeenCalled();
  });

  it("deletes the selected branch on Delete and syncs deleted-edge URL state", () => {
    const context = createContext();
    const edge = branchEdge(5);
    setBranchState([edge], 5);
    const { handlers, syncDeletedEdgeState } = makeHandlers(context);
    const event = keyEvent("Delete");

    handlers.handleKeydown(event);

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(context.engine.deleteEdge).toHaveBeenCalledWith(edge);
    expect(context.engine.rebuildGraph).toHaveBeenCalledTimes(1);
    expect(syncDeletedEdgeState).toHaveBeenCalledWith(context);
    expect(useAppStore.getState().selectedEdge).toBeNull();
    expect(context.jukebox.setSelectedEdge).toHaveBeenLastCalledWith(null);
  });

  it("removes the selected branch on Backspace too", () => {
    const context = createContext();
    const edge = branchEdge(6);
    setBranchState([edge], 6);
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("Backspace"));

    expect(context.engine.deleteEdge).toHaveBeenCalledWith(edge);
  });

  it("ignores Delete for an already-deleted branch", () => {
    const context = createContext();
    const edge = branchEdge(7, true);
    setBranchState([edge], 7);
    const { handlers } = makeHandlers(context);
    const event = keyEvent("Delete");

    handlers.handleKeydown(event);

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(context.engine.deleteEdge).not.toHaveBeenCalled();
  });

  it("force-branches while Shift is held during playback and clears on release", () => {
    const context = createContext();
    useAppStore.setState({
      playMode: "jukebox",
      deleteConfirmOpen: false,
      isRunning: true,
      shiftBranching: false,
      bringItHomeMode: false,
    });
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("Shift"));
    expect(useAppStore.getState().shiftBranching).toBe(true);
    expect(context.engine.setForceBranch).toHaveBeenLastCalledWith(true);

    handlers.handleKeyup(keyEvent("Shift"));
    expect(useAppStore.getState().shiftBranching).toBe(false);
    expect(context.engine.setForceBranch).toHaveBeenLastCalledWith(false);
  });

  it("suppresses Shift force-branching while Bring It Home is on", () => {
    const context = createContext();
    useAppStore.setState({
      playMode: "jukebox",
      deleteConfirmOpen: false,
      isRunning: true,
      shiftBranching: false,
      bringItHomeMode: true,
    });
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("Shift"));

    expect(useAppStore.getState().shiftBranching).toBe(false);
    expect(context.engine.setForceBranch).not.toHaveBeenCalledWith(true);
  });

  it("does not force-branch on Shift while paused", () => {
    const context = createContext();
    useAppStore.setState({
      playMode: "jukebox",
      deleteConfirmOpen: false,
      isRunning: false,
      shiftBranching: false,
      bringItHomeMode: false,
    });
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("Shift"));

    expect(useAppStore.getState().shiftBranching).toBe(false);
    expect(context.engine.setForceBranch).not.toHaveBeenCalledWith(true);
  });

  it("clears active force-branching when Bring It Home is toggled on via hotkey", () => {
    const context = createContext();
    useAppStore.setState({
      playMode: "jukebox",
      deleteConfirmOpen: false,
      isRunning: true,
      shiftBranching: true,
      bringItHomeMode: false,
    });
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("h"));

    expect(useAppStore.getState().bringItHomeMode).toBe(true);
    expect(useAppStore.getState().shiftBranching).toBe(false);
    expect(context.engine.setBringItHomeMode).toHaveBeenCalledWith(true);
    expect(context.engine.setForceBranch).toHaveBeenLastCalledWith(false);
  });

  it("clears the selection when A unpins a branch the tuning filters out", () => {
    const context = createContext();
    const edge = { id: 7, deleted: false, src: { which: 12 }, dest: { which: 4 } };
    context.engine.setUserAnchorEdge(edge as Parameters<AppContext["engine"]["setUserAnchorEdge"]>[0]);
    useAppStore.setState({
      playMode: "jukebox",
      deleteConfirmOpen: false,
      selectedEdge: edge as never,
    });
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("a"));

    expect(context.engine.setUserAnchorEdge).toHaveBeenLastCalledWith(null);
    expect(useAppStore.getState().selectedEdge).toBeNull();
    expect(context.jukebox.setSelectedEdge).toHaveBeenLastCalledWith(null);
    expect(context.jukebox.setSelectedEdgeActive).not.toHaveBeenCalled();
  });

  it("reports Bring It Home turned on by hotkey, and not turned off", () => {
    const context = createContext();
    useAppStore.setState({ playMode: "jukebox", deleteConfirmOpen: false, bringItHomeMode: false });
    const gtag = vi.fn();
    vi.stubGlobal("window", { ...globalThis.window, gtag });
    const { handlers } = makeHandlers(context);

    handlers.handleKeydown(keyEvent("h"));
    handlers.handleKeydown(keyEvent("h"));

    const events = gtag.mock.calls.filter((call) => call[1] === "bring_it_home_mode");
    expect(events).toEqual([["event", "bring_it_home_mode", { ui_source: "hotkey" }]]);
  });
});

describe("playback loading", () => {
  function createLoadDeps() {
    return {
      onTrackChange: vi.fn(),
      onPlaylistChange: vi.fn(),
    };
  }

  const setActiveTab = vi.fn();
  const navigateToTrackWithState = vi.fn();

  beforeEach(() => {
    useAppStore.setState({ setActiveTab, navigateToTrackWithState });
  });

  it("loads bare track ids as YouTube sources", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    const deps = createLoadDeps();
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        status: "failed",
        id: jobId,
        source_id: "abc123def45",
        source_provider: "youtube",
      }),
    } as Response);

    await loadTrackById(context, deps, "abc123def45");

    expect(useAppStore.getState().lastTrackId).toBe(jobId);
    expect(useAppStore.getState().lastJobId).toBe(jobId);
    expect(useAppStore.getState().lastSourceProvider).toBe("youtube");
    expect(deps.onTrackChange).toHaveBeenCalledWith(jobId);
    expect(navigateToTrackWithState).toHaveBeenCalledWith(
      jobId,
      expect.objectContaining({ replace: true }),
    );
    expect((fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      "/api/jobs/by-source/youtube/abc123def45",
    );
  });

  it("loads 32-character hex track ids as jobs", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    const deps = createLoadDeps();
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";

    await loadTrackById(context, deps, jobId);

    expect(useAppStore.getState().lastTrackId).toBe(jobId);
    expect(useAppStore.getState().lastJobId).toBe(jobId);
    expect(useAppStore.getState().lastSourceProvider).toBeNull();
    expect(setActiveTab).toHaveBeenCalledTimes(1);
    expect(setActiveTab).toHaveBeenCalledWith("play");
    expect(deps.onTrackChange).toHaveBeenCalledWith(jobId);
    expect((fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toBe(
      `/api/analysis/${jobId}`,
    );
  });

  it("retries a failed job once through the generic POST flow", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: "failed",
          id: jobId,
          source_provider: "soundcloud",
          error: "ERROR: Unable to download video data.",
          error_code: "download_unavailable",
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 202,
        json: async () => ({
          status: "downloading",
          id: jobId,
          source_provider: "soundcloud",
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: "failed",
          id: jobId,
          source_provider: "soundcloud",
          error: "ERROR: Unable to download video data.",
          error_code: "download_unavailable",
        }),
      } as Response);

    await loadTrackById(context, deps, jobId);

    expect(fetchMock.mock.calls[0]?.[0]).toBe(`/api/analysis/${jobId}`);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/jobs/${jobId}/retry`);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(
      expect.objectContaining({
        method: "POST",
      }),
    );
    expect(fetchMock.mock.calls[2]?.[0]).toBe(`/api/analysis/${jobId}`);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(lastLocalizedCall(setAnalysisStatus)).toEqual([
      context,
      "SoundCloud fetch failed.",
    ]);
  });

  it("lets the backend reject a non-retryable job restart", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    const jobId = "b3f3c0dc73c6476c9db95c227f9206f2";
    const failedResponse = {
      status: "failed",
      id: jobId,
      source_id: "abc123def45",
      source_provider: "youtube",
      error: "ERROR: No beats or downbeats were detected in this audio.",
      error_code: "no_beats_detected",
    };
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => failedResponse,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => failedResponse,
      } as Response);

    await loadTrackById(context, deps, jobId);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/jobs/${jobId}/retry`);
    expect(lastLocalizedCall(setAnalysisStatus)).toEqual([
      context,
      "No beats or downbeats were detected in this audio.",
    ]);
  });

  it("retries a failed job without exposing source metadata", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    const jobId = "c3f3c0dc73c6476c9db95c227f9206f2";
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    const failedResponse = {
      status: "failed",
      id: jobId,
      error: "Engine exited with status 1",
      error_code: "engine_error",
    };
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => failedResponse,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => failedResponse,
      } as Response);

    await loadTrackById(context, deps, jobId);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`/api/jobs/${jobId}/retry`);
    expect(lastLocalizedCall(setAnalysisStatus)).toEqual([
      context,
      "Engine exited with status 1",
    ]);
  });

  it("marks the matching saved playlist item current on preserved route loads", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    useAppStore.setState({
      playlist: {
      tracks: [
        {
          id: "first",
          sourceType: "youtube",
          title: "First",
          artist: "",
          duration: null,
        },
        {
          id: "sc-123",
          sourceType: "soundcloud",
          title: "SoundCloud Track",
          artist: "",
          duration: null,
        },
      ],
      currentIndex: -1,
    }
    });
    const deps = createLoadDeps();

    await loadTrackById(context, deps, "soundcloud:sc-123", {
      preservePlaylist: true,
    });

    expect(useAppStore.getState().playlist.currentIndex).toBe(1);
    expect(deps.onPlaylistChange).toHaveBeenCalledOnce();
  });

  it("appends missing route-loaded tracks to saved playlists", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    useAppStore.setState({
      playlist: {
      tracks: [
        {
          id: "saved-a",
          sourceType: "youtube",
          title: "Saved A",
          artist: "",
          duration: null,
        },
        {
          id: "saved-b",
          sourceType: "youtube",
          title: "Saved B",
          artist: "",
          duration: null,
        },
      ],
      currentIndex: -1,
    }
    });
    const deps = createLoadDeps();

    await loadTrackById(context, deps, "outside", {
      preservePlaylist: true,
    });

    expect(useAppStore.getState().playlist.currentIndex).toBe(2);
    expect(useAppStore.getState().playlist.tracks.map((track) => track.id)).toEqual([
      "saved-a",
      "saved-b",
      "outside",
    ]);
    expect(deps.onPlaylistChange).toHaveBeenCalledOnce();
    expect(localStorage.getItem("fj-playlist")).toContain("outside");
  });

  it("replaces the final saved playlist slot for missing route-loaded tracks when full", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    useAppStore.setState({
      playlist: {
      tracks: Array.from({ length: PLAYLIST_MAX_TRACKS }, (_, index) => ({
        id: `saved-${index}`,
        sourceType: "youtube" as const,
        title: `Saved ${index}`,
        artist: "",
        duration: null,
      })),
      currentIndex: -1,
    }
    });
    const deps = createLoadDeps();

    await loadTrackById(context, deps, "outside", {
      preservePlaylist: true,
    });

    const last = PLAYLIST_MAX_TRACKS - 1;
    expect(useAppStore.getState().playlist.currentIndex).toBe(last);
    expect(useAppStore.getState().playlist.tracks).toHaveLength(PLAYLIST_MAX_TRACKS);
    expect(useAppStore.getState().playlist.tracks[last]?.id).toBe("outside");
    expect(useAppStore.getState().playlist.tracks[last - 1]?.id).toBe(`saved-${last - 1}`);
    expect(deps.onPlaylistChange).toHaveBeenCalledOnce();
  });

  it("replaces only the current active playlist item on normal track loads", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    useAppStore.setState({
      playlist: {
      tracks: [
        {
          id: "current",
          sourceType: "youtube",
          title: "Current",
          artist: "",
          duration: null,
        },
        {
          id: "next",
          sourceType: "youtube",
          title: "Next",
          artist: "",
          duration: null,
        },
      ],
      currentIndex: 0,
    }
    });
    const deps = createLoadDeps();

    await loadTrackById(context, deps, "outside", {
      selectedTrack: {
        id: "outside",
        sourceType: "youtube",
        title: "Outside",
        artist: "",
        duration: null,
      },
    });

    expect(useAppStore.getState().playlist.currentIndex).toBe(0);
    expect(useAppStore.getState().playlist.tracks.map((track) => track.id)).toEqual([
      "outside",
      "next",
    ]);
    expect(deps.onPlaylistChange).toHaveBeenCalledOnce();
  });

  it("replaces inactive saved playlists on normal track loads", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    useAppStore.setState({
      playlist: {
      tracks: [
        {
          id: "saved-a",
          sourceType: "youtube",
          title: "Saved A",
          artist: "",
          duration: null,
        },
        {
          id: "saved-b",
          sourceType: "youtube",
          title: "Saved B",
          artist: "",
          duration: null,
        },
      ],
      currentIndex: -1,
    }
    });
    const deps = createLoadDeps();

    await loadTrackById(context, deps, "outside");

    expect(useAppStore.getState().playlist.tracks.map((t) => t.id)).toEqual(["outside"]);
    expect(useAppStore.getState().playlist.currentIndex).toBe(0);
    expect(deps.onPlaylistChange).toHaveBeenCalledOnce();
  });

  it("makes a normal load on an empty store a single-track playlist", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    const deps = createLoadDeps();

    await loadTrackById(context, deps, "solo");

    expect(useAppStore.getState().playlist.tracks.map((t) => t.id)).toEqual(["solo"]);
    expect(useAppStore.getState().playlist.currentIndex).toBe(0);
    expect(JSON.parse(localStorage.getItem("fj-playlist")!)).toMatchObject({
      lastIndex: 0,
    });
  });

  it("replaces a single-track playlist on preserved route loads", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const context = createContext();
    useAppStore.setState({
      playlist: {
        tracks: [
          {
            id: "solo",
            sourceType: "youtube",
            title: "Solo",
            artist: "",
            duration: null,
          },
        ],
        currentIndex: -1,
        resumeIndex: 0,
      },
    });
    const deps = createLoadDeps();

    await loadTrackById(context, deps, "outside", { preservePlaylist: true });

    expect(useAppStore.getState().playlist.tracks.map((t) => t.id)).toEqual(["outside"]);
    expect(useAppStore.getState().playlist.currentIndex).toBe(0);
  });

  it("returns false on missing audio without calling repair endpoint", async () => {
    const context = createContext();
    useAppStore.setState({ audioLoadInFlight: true });
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 404,
    } as Response);

    const loaded = await loadAudioFromJob(context, "upload-job");

    expect(loaded).toBe(false);
    expect(useAppStore.getState().audioLoadInFlight).toBe(false);
    const calls = (fetch as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls[0]?.[0]).toBe("/api/audio/upload-job");
    expect(calls.some((call) => String(call[0]).includes("/api/repair/"))).toBe(
      false,
    );
  });

  it("loads audio before applying a complete polled analysis", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    const audioBuffer = new ArrayBuffer(4);
    const decodedBuffer = { duration: 12 } as AudioBuffer;
    context.player = {
      ...context.player,
      decode: vi.fn(async () => undefined),
      getBuffer: vi.fn(() => decodedBuffer),
      getContext: vi.fn(() => ({} as BaseAudioContext)),
    } as unknown as AppContext["player"];
    (fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: "complete",
          id: "job-complete",
          result: {
            sections: [],
            bars: [],
            beats: [],
            tatums: [],
            segments: [],
            track: { title: "Loaded", duration: 12 },
          },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => audioBuffer,
      } as Response)
      .mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({}),
      } as Response);

    await pollAnalysis(context, deps, "job-complete");

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      "/api/analysis/job-complete",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(fetch).toHaveBeenNthCalledWith(2, "/api/audio/job-complete", {
      signal: undefined,
    });
    expect(context.player.decode).toHaveBeenCalledWith(audioBuffer);
    expect(context.engine.loadAnalysis).toHaveBeenCalled();
    expect(useAppStore.getState().audioLoaded).toBe(true);
    expect(useAppStore.getState().analysisLoaded).toBe(true);
    // Only a load that showed the analysis steps switches to their last step.
    expect(setLoadingStep).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ task: "serverAnalysis", activeId: "track" }),
    );
    // finishing a load never switches tabs; only selection does
    expect(setActiveTab).not.toHaveBeenCalled();
  });

  it("shows a generic load error when polling returns missing analysis", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      status: 404,
      json: async () => ({ detail: "Job not found" }),
    } as Response);

    await pollAnalysis(context, deps, "missing-job");

    expect(localizedCalls(setAnalysisStatus)).toContainEqual([
      context,
      "Something went wrong. Please try again or report an issue on GitHub.",
    ]);
    expect(context.engine.loadAnalysis).not.toHaveBeenCalled();
  });

  it("discards a superseded audio download (no decode, no publish)", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    context.player = {
      ...context.player,
      decode: vi.fn(async () => undefined),
      getBuffer: vi.fn(() => ({ duration: 12 }) as AudioBuffer),
      getContext: vi.fn(() => ({}) as BaseAudioContext),
    } as unknown as AppContext["player"];
    (fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: "complete",
          id: "job-superseded",
          result: {
            sections: [],
            bars: [],
            beats: [],
            tatums: [],
            segments: [],
            track: { title: "Old", duration: 12 },
          },
        }),
      } as Response)
      // the audio download resolves only after a newer load has started
      .mockImplementationOnce(async () => {
        resetForNewTrack(context);
        return {
          ok: true,
          status: 200,
          arrayBuffer: async () => new ArrayBuffer(8),
        } as unknown as Response;
      });

    await pollAnalysis(context, deps, "job-superseded");

    expect(context.player.decode).not.toHaveBeenCalled();
    expect(context.engine.loadAnalysis).not.toHaveBeenCalled();
    expect(useAppStore.getState().audioLoaded).toBe(false);
    expect(setActiveTab).not.toHaveBeenCalledWith("play");
  });

  it("stops a poll iteration when a newer load supersedes it mid-await", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    useAppStore.setState({ audioLoaded: true });
    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
      // a newer track load lands while the status request is in flight
      resetForNewTrack(context);
      useAppStore.setState({ audioLoaded: true });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: "complete",
          id: "job-late",
          result: {
            sections: [],
            bars: [],
            beats: [],
            tatums: [],
            segments: [],
            track: { title: "Late", duration: 9 },
          },
        }),
      } as unknown as Response;
    });

    await pollAnalysis(context, deps, "job-late");

    // the stale iteration must not apply its analysis over the newer track
    expect(context.engine.loadAnalysis).not.toHaveBeenCalled();
    expect(setActiveTab).not.toHaveBeenCalledWith("play");
  });

  it("exits silently when the poll is cancelled mid-request", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    (fetch as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
      // a newer track load cancels this poll while its request is in flight
      cancelPoll();
      const err = new Error("signal is aborted without reason");
      err.name = "AbortError";
      throw err;
    });

    await pollAnalysis(context, deps, "job-cancelled");

    expect(setAnalysisStatus).not.toHaveBeenCalled();
    expect(context.engine.loadAnalysis).not.toHaveBeenCalled();
    expect(useAppStore.getState().analysisPollInFlight).toBe(false);
  });

  it("surfaces failed analysis status without applying stale analysis", async () => {
    const context = createContext();
    const deps = createLoadDeps();
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        status: "failed",
        id: "job-failed",
        source_provider: "youtube",
        error_code: "download_unavailable",
        error: "ERROR: [download] This video is not available.",
      }),
    } as Response);

    await pollAnalysis(context, deps, "job-failed");

    expect(localizedCalls(setAnalysisStatus)).toContainEqual([
      context,
      "YouTube fetch failed.",
    ]);
    expect(context.engine.loadAnalysis).not.toHaveBeenCalled();
    expect(useAppStore.getState().analysisLoaded).toBe(false);
  });
});
