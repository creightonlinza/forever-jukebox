import { normalizeAnalysis } from "./analysis";
import {
  buildJumpGraph,
  calculateMinLongBranch,
  DEFAULT_MIN_LONG_BRANCH_PERCENT,
  selectExistingAnchorSource,
} from "./graph";
import { createPeekableRng, createRng, RandomMode } from "./random";
import {
  backgroundClearTimeout,
  backgroundSetTimeout,
} from "../background/backgroundTimer";
import {
  AnchorParam,
  BranchState,
  CUSTOM_ANCHOR_EDGE_ID,
  CustomAnchor,
  getBestLastBranchNeighborIndex,
  isActiveUserAnchorEdge,
  putBackPinnedEdge,
  createCustomAnchorEdge,
  selectNextBeatIndex,
  UserAnchorSelection,
} from "./selection";
import {
  Edge,
  JukeboxConfig,
  JukeboxGraphState,
  JukeboxState,
  QuantumBase,
  TrackAnalysis,
} from "./types";
import { computeBeatColors } from "./beatColors";

export const DEFAULT_JUKEBOX_CONFIG: JukeboxConfig = {
  maxBranches: 4,
  maxBranchThreshold: 80,
  currentThreshold: 0,
  justBackwards: false,
  justLongBranches: false,
  removeSequentialBranches: false,
  minRandomBranchChance: 0.18,
  maxRandomBranchChance: 0.5,
  randomBranchChanceDelta: 0.02,
  minLongBranch: 0,
  minLongBranchPercent: DEFAULT_MIN_LONG_BRANCH_PERCENT,
};

const TICK_INTERVAL_MS = 50;
const MIN_JUMP_SCHEDULE_LEAD_SECONDS = 0.08;
const PLAYBACK_SYNC_TOLERANCE_SECONDS = 0.25;
// The engine and player each derive a boundary's audio time; rounding can
// leave the two a few ulps apart when the audio clock lands exactly on it.
const BOUNDARY_TIE_TOLERANCE_SECONDS = 1e-6;
const MAX_ABSOLUTE_PLAY_VELOCITY = 16;
// How far past the pending advance the engine looks for its next branch jump.
export const JUMP_LOOKAHEAD_BEATS = 12;

type UpdateListener = (state: JukeboxState) => void;

type PendingAdvance = {
  boundaryAudioTime: number;
  chosenIndex: number;
  shouldJump: boolean;
  selectedBranch: boolean;
  shouldStop?: boolean;
  stopScheduled?: boolean;
  targetTime: number | null;
  jumpFromIndex: number | null;
  sourceBoundaryTime: number | null;
};

export type JukeboxJumpEvent = {
  sourceStartTime: number;
  targetTime: number;
};

export type UpcomingJump = { fromIndex: number; toIndex: number };

export interface JukeboxEngineOptions {
  randomMode?: RandomMode;
  seed?: number;
  config?: Partial<JukeboxConfig>;
}

export interface JukeboxPlayer {
  play: () => void;
  pause: () => void;
  stop: () => void;
  seek: (time: number) => void;
  scheduleJump: (
    targetTime: number,
    sourceStartTime: number,
    reportedJumpEvent?: JukeboxJumpEvent | null,
  ) => boolean;
  cancelScheduledJump: () => void;
  scheduleStop?: (sourceStartTime: number) => boolean;
  cancelScheduledStop?: () => void;
  consumeJumpEvent?: () => JukeboxJumpEvent | null;
  setAnchorJump?: (targetTime: number, sourceStartTime: number) => boolean;
  clearAnchorJump?: () => void;
  getCurrentTime: () => number;
  getAudioTime: () => number;
  getPlaybackRate: () => number;
  isPlaying: () => boolean;
}

export class JukeboxEngine {
  private readonly player: JukeboxPlayer;
  private analysis: TrackAnalysis | null = null;
  private graph: JukeboxGraphState | null = null;
  private config: JukeboxConfig;
  private beats: QuantumBase[] = [];
  private ticking = false;
  private timerId: number | null = null;
  private currentBeatIndex = -1;
  private nextAudioTime = 0;
  private beatsPlayed = 0;
  private beatVisits: number[] = [];
  private beatColors: string[] = [];
  private curRandomBranchChance = 0;
  private lastJumped = false;
  private lastJumpTime: number | null = null;
  private lastJumpFromIndex: number | null = null;
  private lastJumpToIndex: number | null = null;
  private lastJumpWasBranch = false;
  private forceBranch = false;
  private bringItHomeMode = false;
  private playVelocity = 1;
  private freezeCurrentBeat = false;
  private pendingAdvance: PendingAdvance | null = null;
  // The predicted branch jump beyond the pending advance.
  private upcomingJump: UpcomingJump | null = null;
  private readonly deletedEdgeKeys = new Set<string>();
  private userAnchorEdgeId: number | null = null;
  // The pinned edge when a tuning filter dropped it and the engine put it back.
  private insertedUserAnchorEdge: Edge | null = null;
  // Lives only in its source beat's neighbors, never in allEdges, so deletion keys skip it.
  private customAnchorEdge: Edge | null = null;
  private readonly rng: () => number;
  private readonly peekRng: (offset: number) => number;
  private listener: UpdateListener | null = null;
  private readonly branchState: BranchState = {
    curRandomBranchChance: 0,
    lastDestBySource: null,
  };

  constructor(player: JukeboxPlayer, options: JukeboxEngineOptions = {}) {
    this.player = player;
    this.config = { ...DEFAULT_JUKEBOX_CONFIG, ...options.config };
    const peekable = createPeekableRng(
      createRng(options.randomMode ?? "random", options.seed),
    );
    this.rng = peekable.next;
    this.peekRng = peekable.peek;
    this.branchState.curRandomBranchChance = this.config.minRandomBranchChance;
  }

  onUpdate(listener: UpdateListener) {
    this.listener = listener;
  }

  seekToBeat(index: number) {
    if (!this.analysis || this.beats.length === 0) {
      return;
    }
    const clamped = Math.max(0, Math.min(index, this.beats.length - 1));
    const beat = this.beats[clamped];
    const audioNow = this.player.getAudioTime();
    const playbackRate = this.getPlaybackRate();
    this.currentBeatIndex = clamped;
    this.recordBeatVisit(clamped);
    this.nextAudioTime = audioNow + beat.duration / playbackRate;
    this.curRandomBranchChance = this.config.minRandomBranchChance;
    this.branchState.curRandomBranchChance = this.curRandomBranchChance;
    this.branchState.lastDestBySource = null;
    this.lastJumped = false;
    this.lastJumpTime = null;
    this.lastJumpFromIndex = null;
    this.lastJumpToIndex = null;
    this.lastJumpWasBranch = false;
    this.clearPendingAdvance(true);
  }

  loadAnalysis(data: unknown) {
    this.deletedEdgeKeys.clear();
    this.userAnchorEdgeId = null;
    this.insertedUserAnchorEdge = null;
    this.customAnchorEdge = null;
    this.resetPlaybackControls();
    this.analysis = normalizeAnalysis(data);
    this.resolveMinLongBranch();
    this.graph = buildJumpGraph(this.analysis, this.config);
    this.applyDeletedEdges();
    this.beats = this.analysis.beats;
    this.beatVisits = new Array<number>(this.beats.length).fill(0);
    this.beatColors = computeBeatColors(this.beats, this.analysis.segments);
    this.resetState();
    this.syncAnchorJump();
  }

  getGraphState(): JukeboxGraphState | null {
    return this.graph;
  }

  getConfig(): JukeboxConfig {
    return { ...this.config };
  }

  updateConfig(partial: Partial<JukeboxConfig>) {
    this.config = { ...this.config, ...partial };
    this.upcomingJump = null;
  }

  // The next branch jump: fromIndex is the edge source; playback leaves from fromIndex - 1.
  getUpcomingJump(): UpcomingJump | null {
    const pending = this.pendingAdvance;
    if (
      pending?.shouldJump &&
      pending.selectedBranch &&
      pending.jumpFromIndex !== null
    ) {
      return { fromIndex: pending.jumpFromIndex, toIndex: pending.chosenIndex };
    }
    return this.upcomingJump;
  }

  setUserAnchorEdge(edge: Edge | null) {
    this.removeCustomAnchorEdge();
    this.removeInsertedUserAnchorEdge();
    this.userAnchorEdgeId = edge ? edge.id : null;
    this.insertUserAnchorEdge();
    this.clearPendingAdvance(true);
    this.syncAnchorJump();
  }

  // Returns false and changes nothing when the pair is not a valid backward loop.
  setCustomAnchor(src: number, dest: number): boolean {
    const edge = this.graph ? createCustomAnchorEdge(this.beats, { src, dest }) : null;
    if (!edge) {
      return false;
    }
    this.removeCustomAnchorEdge();
    this.removeInsertedUserAnchorEdge();
    this.userAnchorEdgeId = null;
    this.customAnchorEdge = edge;
    this.injectCustomAnchorEdge();
    this.clearPendingAdvance(true);
    this.syncAnchorJump();
    return true;
  }

  clearCustomAnchor() {
    if (!this.customAnchorEdge) {
      return;
    }
    this.removeCustomAnchorEdge();
    this.clearPendingAdvance(true);
    this.syncAnchorJump();
  }

  getCustomAnchor(): CustomAnchor | null {
    const edge = this.customAnchorEdge;
    return edge ? { src: edge.src.which, dest: edge.dest.which } : null;
  }

  // The user's anchor as an `ab` value, or null when the track default is in force.
  getAnchorParam(): AnchorParam | null {
    const custom = this.getCustomAnchor();
    if (custom) {
      return { custom };
    }
    const edgeId = this.getUserAnchorEdgeId();
    return edgeId === null ? null : { edgeId };
  }

  // Applies a stored `ab` value; one that does not fit this track changes nothing.
  applyAnchorParam(param: AnchorParam | null): boolean {
    if (!param || !this.graph) {
      return false;
    }
    if ("custom" in param) {
      return this.setCustomAnchor(param.custom.src, param.custom.dest);
    }
    const edge = this.graph.allEdges.find((candidate) => candidate.id === param.edgeId);
    if (!edge || edge.deleted || edge.dest.which >= edge.src.which) {
      return false;
    }
    this.setUserAnchorEdge(edge);
    return true;
  }

  // The anchor the engine forces right now: the user's choice, else the track default.
  getActiveAnchor(): CustomAnchor | null {
    const edge = this.getActiveAnchorEdge();
    return edge ? { src: edge.src.which, dest: edge.dest.which } : null;
  }

  getUserAnchorEdgeId(): number | null {
    return this.getUserAnchorEdge()?.id ?? null;
  }

  rebuildGraph() {
    if (!this.analysis) {
      return;
    }
    this.clearPendingAdvance(true);
    this.clearEdgeDeletionFlags();
    this.resolveMinLongBranch();
    this.graph = buildJumpGraph(this.analysis, this.config);
    this.insertedUserAnchorEdge = null;
    this.curRandomBranchChance = this.config.minRandomBranchChance;
    this.branchState.curRandomBranchChance = this.curRandomBranchChance;
    this.applyDeletedEdges();
    this.injectCustomAnchorEdge();
    this.insertUserAnchorEdge();
    this.syncAnchorJump();
  }

  refreshAnchorJump() {
    this.syncAnchorJump();
  }

  getVisualizationData() {
    if (!this.analysis || !this.graph) {
      return null;
    }
    const edgeMap = new Map<string, (typeof this.graph.allEdges)[number]>();
    // The custom edge goes first so it wins the src-dest key over a real twin.
    const custom = this.customAnchorEdge;
    if (custom) {
      edgeMap.set(`${custom.src.which}-${custom.dest.which}`, custom);
    }
    for (const beat of this.analysis.beats) {
      for (const edge of beat.neighbors) {
        if (edge.deleted) {
          continue;
        }
        const key = `${edge.src.which}-${edge.dest.which}`;
        if (!edgeMap.has(key)) {
          edgeMap.set(key, edge);
        }
      }
    }
    const userAnchorEdge = this.getUserAnchorEdge();
    const defaultAnchorEdge = this.getDefaultAnchorEdge();
    const anchorEdgeId = userAnchorEdge?.id ?? defaultAnchorEdge?.id ?? null;
    const userAnchorEdgeId =
      userAnchorEdge &&
      (userAnchorEdge === this.customAnchorEdge ||
        userAnchorEdge.id !== defaultAnchorEdge?.id)
        ? userAnchorEdge.id
        : null;
    return {
      beats: this.beats,
      // Live array, updated in place as beats play.
      beatVisits: this.beatVisits as readonly number[],
      beatColors: this.beatColors as readonly string[],
      edges: Array.from(edgeMap.values()),
      lastBranchPoint: this.graph.lastBranchPoint,
      anchorEdgeId,
      userAnchorEdgeId,
      // A pin the tuning filters out is drawn but not counted as a branch.
      putBackAnchorEdgeId: this.insertedUserAnchorEdge?.id ?? null,
    };
  }

  play() {
    this.player.play();
  }

  pause() {
    this.player.pause();
  }

  startJukebox(reset = true) {
    if (!this.analysis || this.beats.length === 0) {
      throw new Error("Analysis not loaded");
    }
    if (this.ticking) {
      return;
    }
    if (reset) {
      this.resetState();
    }
    this.ticking = true;
    this.tick();
  }

  pauseJukebox() {
    if (!this.ticking) {
      this.player.pause();
      return;
    }
    this.ticking = false;
    if (this.timerId !== null) {
      backgroundClearTimeout(this.timerId);
      this.timerId = null;
    }
    this.player.pause();
  }

  syncToPlaybackPosition() {
    if (!this.analysis || this.beats.length === 0) {
      return;
    }
    const trackTime = this.player.getCurrentTime();
    const beatIndex = this.findBeatIndexByTime(trackTime);
    if (beatIndex < 0 || beatIndex >= this.beats.length) {
      return;
    }
    const beat = this.beats[beatIndex];
    const beatEnd = beat.start + beat.duration;
    const remainingInBeat = Math.max(0, beatEnd - trackTime);
    const playbackRate = this.getPlaybackRate();
    if (beatIndex !== this.currentBeatIndex) {
      this.recordBeatVisit(beatIndex);
    }
    this.currentBeatIndex = beatIndex;
    this.nextAudioTime = this.player.getAudioTime() + remainingInBeat / playbackRate;
    this.lastJumped = false;
    this.lastJumpTime = null;
    this.lastJumpFromIndex = null;
    this.lastJumpToIndex = null;
    this.lastJumpWasBranch = false;
    this.clearPendingAdvance(true);
  }

  stopJukebox() {
    this.ticking = false;
    if (this.timerId !== null) {
      backgroundClearTimeout(this.timerId);
      this.timerId = null;
    }
    this.clearPendingAdvance(false);
    this.player.stop();
  }

  resetStats() {
    this.resetPlaybackControls();
    this.resetState();
    this.syncAnchorJump();
    this.emitState(false);
  }

  isRunning(): boolean {
    return this.ticking;
  }

  clearDeletedEdges() {
    this.deletedEdgeKeys.clear();
    this.removeInsertedUserAnchorEdge();
    this.userAnchorEdgeId = null;
    this.removeCustomAnchorEdge();
    this.clearPendingAdvance(true);
    this.clearEdgeDeletionFlags();
    this.syncAnchorJump();
  }

  deleteEdge(edge: { src: QuantumBase; dest: QuantumBase; deleted: boolean }) {
    if (edge === this.customAnchorEdge) {
      this.clearCustomAnchor();
      return;
    }
    const srcIndex = edge.src.which;
    const destIndex = edge.dest.which;
    this.deletedEdgeKeys.add(this.edgeKey(srcIndex, destIndex));
    this.clearPendingAdvance(true);
    this.applyDeletedEdges();
    this.syncAnchorJump();
  }

  setForceBranch(enabled: boolean) {
    const forceBranch = this.bringItHomeMode ? false : enabled;
    if (forceBranch !== this.forceBranch) {
      this.upcomingJump = null;
    }
    this.forceBranch = forceBranch;
  }

  setBringItHomeMode(enabled: boolean) {
    if (this.bringItHomeMode === enabled) {
      return;
    }
    this.bringItHomeMode = enabled;
    if (enabled) {
      this.forceBranch = false;
    }
    this.refreshPendingAdvance();
  }

  getPlayVelocity(): number {
    return this.playVelocity;
  }

  getLastJumpWasBranch(): boolean {
    return this.lastJumpWasBranch;
  }

  setPlayVelocity(velocity: number) {
    const normalizedVelocity = Number.isFinite(velocity)
      ? Math.trunc(velocity)
      : 1;
    const nextVelocity = Math.max(
      -MAX_ABSOLUTE_PLAY_VELOCITY,
      Math.min(MAX_ABSOLUTE_PLAY_VELOCITY, normalizedVelocity),
    );
    if (this.playVelocity === nextVelocity) {
      return;
    }
    this.playVelocity = nextVelocity;
    this.refreshPendingAdvance();
  }

  setFreezeCurrentBeat(enabled: boolean) {
    if (this.freezeCurrentBeat === enabled) {
      return;
    }
    this.freezeCurrentBeat = enabled;
    this.refreshPendingAdvance();
  }

  private applyDeletedEdges() {
    if (!this.graph || !this.analysis || this.deletedEdgeKeys.size === 0) {
      return;
    }
    for (const edge of this.graph.allEdges) {
      if (
        this.deletedEdgeKeys.has(this.edgeKey(edge.src.which, edge.dest.which))
      ) {
        edge.deleted = true;
      }
    }
    for (const beat of this.analysis.beats) {
      for (const edge of beat.allNeighbors) {
        if (
          this.deletedEdgeKeys.has(
            this.edgeKey(edge.src.which, edge.dest.which),
          )
        ) {
          edge.deleted = true;
        }
      }
      beat.neighbors = beat.neighbors.filter((edge) => !edge.deleted);
    }
    this.ensureAnchorSourceHasNeighbors();
  }

  private getActiveUserAnchorSelection(): UserAnchorSelection | null {
    const edge = this.getUserAnchorEdge();
    return edge ? { edgeId: edge.id, sourceIndex: edge.src.which } : null;
  }

  getUserAnchorEdge(): Edge | null {
    if (this.customAnchorEdge) {
      return this.customAnchorEdge;
    }
    if (!this.graph || this.userAnchorEdgeId === null) {
      return null;
    }
    const edge = this.graph.allEdges.find(
      (candidate) => candidate.id === this.userAnchorEdgeId,
    );
    return edge && isActiveUserAnchorEdge(edge) ? edge : null;
  }

  private getDefaultAnchorEdge(): Edge | null {
    if (!this.graph) {
      return null;
    }
    const anchorSource = this.beats[this.graph.lastBranchPoint];
    if (!anchorSource || anchorSource.neighbors.length === 0) {
      return null;
    }
    const bestIndex = getBestLastBranchNeighborIndex(anchorSource);
    const bestEdge = anchorSource.neighbors[bestIndex];
    return bestEdge && !bestEdge.deleted ? bestEdge : null;
  }

  private getActiveAnchorEdge(): Edge | null {
    return this.getUserAnchorEdge() ?? this.getDefaultAnchorEdge();
  }

  private syncAnchorJump() {
    if (
      this.bringItHomeMode ||
      this.freezeCurrentBeat ||
      this.playVelocity !== 1
    ) {
      this.player.clearAnchorJump?.();
      return;
    }
    const edge = this.getActiveAnchorEdge();
    if (!edge) {
      this.player.clearAnchorJump?.();
      return;
    }
    const targetTime = edge.dest.start;
    const sourceStartTime = edge.src.start;
    if (!Number.isFinite(targetTime) || !Number.isFinite(sourceStartTime)) {
      this.player.clearAnchorJump?.();
      return;
    }
    if (!this.player.setAnchorJump?.(targetTime, sourceStartTime)) {
      this.player.clearAnchorJump?.();
    }
  }

  // Graph rebuilds replace every neighbors list, so the custom edge goes back after each one.
  private injectCustomAnchorEdge() {
    const edge = this.customAnchorEdge;
    if (!edge) {
      return;
    }
    const source = edge.src;
    source.neighbors = source.neighbors.filter(
      (candidate) => candidate.id !== CUSTOM_ANCHOR_EDGE_ID,
    );
    source.neighbors.push(edge);
  }

  // A pin stays offered by its source beat whatever the tuning filters drop; deletion still unpins.
  private insertUserAnchorEdge() {
    if (!this.graph || this.userAnchorEdgeId === null) {
      return;
    }
    const edge = this.graph.allEdges.find(
      (candidate) => candidate.id === this.userAnchorEdgeId,
    );
    if (edge && putBackPinnedEdge(edge)) {
      this.insertedUserAnchorEdge = edge;
    }
  }

  private removeInsertedUserAnchorEdge() {
    const edge = this.insertedUserAnchorEdge;
    if (!edge) {
      return;
    }
    detachFromSource(edge);
    this.insertedUserAnchorEdge = null;
  }

  private removeCustomAnchorEdge() {
    const edge = this.customAnchorEdge;
    if (!edge) {
      return;
    }
    detachFromSource(edge);
    this.customAnchorEdge = null;
  }

  private ensureAnchorSourceHasNeighbors() {
    if (!this.graph || !this.analysis) {
      return;
    }
    if (this.graph.lastBranchPoint < 0) {
      return;
    }
    const refreshedAnchorSource = selectExistingAnchorSource(
      this.analysis.beats,
      this.config.minLongBranch,
    );
    this.graph.lastBranchPoint = refreshedAnchorSource ?? -1;
  }

  private resolveMinLongBranch() {
    if (!this.analysis) {
      return;
    }
    this.config.minLongBranch = calculateMinLongBranch(
      this.analysis.beats.length,
      this.config.minLongBranchPercent,
    );
  }

  private clearEdgeDeletionFlags() {
    if (!this.analysis) {
      return;
    }
    if (this.graph) {
      for (const edge of this.graph.allEdges) {
        edge.deleted = false;
      }
    }
    for (const beat of this.analysis.beats) {
      for (const edge of beat.allNeighbors) {
        edge.deleted = false;
      }
      for (const edge of beat.neighbors) {
        edge.deleted = false;
      }
    }
  }

  private edgeKey(src: number, dest: number) {
    return `${src}-${dest}`;
  }

  getBeatAtTime(time: number): QuantumBase | null {
    if (!this.analysis || this.beats.length === 0) {
      return null;
    }
    const idx = this.findBeatIndexByTime(time);
    return idx >= 0 ? this.beats[idx] : null;
  }

  getSectionStartBeatIndices(): number[] {
    if (!this.analysis || this.beats.length === 0) {
      return [];
    }
    const indices = new Set<number>();
    for (const section of this.analysis.sections.slice(1)) {
      const idx = this.findBeatIndexAtOrAfterTime(section.start);
      if (idx > 0) {
        indices.add(idx);
      }
    }
    return Array.from(indices).sort((left, right) => left - right);
  }

  private resetState() {
    this.currentBeatIndex = -1;
    this.nextAudioTime = 0;
    this.beatsPlayed = 0;
    this.beatVisits.fill(0);
    this.curRandomBranchChance = this.config.minRandomBranchChance;
    this.branchState.curRandomBranchChance = this.curRandomBranchChance;
    this.branchState.lastDestBySource = null;
    this.lastJumped = false;
    this.lastJumpTime = null;
    this.lastJumpFromIndex = null;
    this.lastJumpToIndex = null;
    this.lastJumpWasBranch = false;
    this.clearPendingAdvance(true);
  }

  private resetPlaybackControls() {
    this.playVelocity = 1;
    this.freezeCurrentBeat = false;
    this.player.cancelScheduledStop?.();
  }

  private refreshPendingAdvance() {
    this.clearPendingAdvance(true);
    this.syncAnchorJump();
    if (
      this.ticking &&
      this.currentBeatIndex >= 0 &&
      Number.isFinite(this.nextAudioTime)
    ) {
      this.preparePendingAdvance(this.nextAudioTime);
    }
  }

  private tick() {
    if (!this.ticking || !this.analysis) {
      return;
    }
    if (!this.player.isPlaying()) {
      this.emitState(false);
      this.timerId = backgroundSetTimeout(() => this.tick(), TICK_INTERVAL_MS);
      return;
    }

    const audioTime = this.player.getAudioTime();
    if (this.currentBeatIndex < 0 && this.nextAudioTime === 0) {
      this.initializeBeatClock();
    } else if (this.nextAudioTime === 0) {
      this.nextAudioTime = audioTime;
    }

    let guard = this.beats.length;
    this.preparePendingAdvance(this.nextAudioTime);
    // Advance only once the clock is clearly past the boundary, so a jump the
    // player scheduled for it has started before the next one is prepared.
    while (
      guard > 0 &&
      audioTime - this.nextAudioTime >= BOUNDARY_TIE_TOLERANCE_SECONDS
    ) {
      this.advanceBeat(this.nextAudioTime);
      if (!this.ticking) {
        break;
      }
      this.preparePendingAdvance(this.nextAudioTime);
      guard -= 1;
    }
    if (!this.ticking) {
      return;
    }
    this.ensureSyncedToPlaybackPosition();
    this.consumePromotedJumpEvent();

    this.emitState(this.lastJumped);
    this.lastJumped = false;
    this.lastJumpWasBranch = false;

    const msUntilTransition = Math.max(
      0,
      (this.nextAudioTime - this.player.getAudioTime()) * 1000 - 10,
    );
    this.timerId = backgroundSetTimeout(() => this.tick(), msUntilTransition);
  }

  private advanceBeat(audioTime: number) {
    if (!this.analysis || !this.graph) {
      return;
    }
    const advance =
      this.pendingAdvance?.boundaryAudioTime === audioTime
        ? this.pendingAdvance
        : this.createPendingAdvance(audioTime, true);
    if (!advance) {
      return;
    }
    this.pendingAdvance = null;
    if (advance.shouldStop) {
      this.commitStop(advance);
      return;
    }
    this.commitAdvance(advance);
  }

  private preparePendingAdvance(boundaryAudioTime: number) {
    if (this.currentBeatIndex < 0 || boundaryAudioTime <= 0) {
      return;
    }
    if (this.pendingAdvance?.boundaryAudioTime === boundaryAudioTime) {
      return;
    }
    this.pendingAdvance = this.createPendingAdvance(boundaryAudioTime, true);
  }

  private createPendingAdvance(
    boundaryAudioTime: number,
    scheduleJump: boolean,
  ): PendingAdvance | null {
    if (!this.analysis || !this.graph) {
      return null;
    }
    const currentIndex = this.currentBeatIndex;
    const beatsCount = this.beats.length;
    let chosenIndex = 0;
    let shouldJump = false;
    let selectedBranch = false;
    let jumpFromIndex: number | null = null;
    let sourceBoundaryTime: number | null = null;
    let sequentialIndex = 0;

    if (currentIndex >= 0) {
      const currentBeat = this.beats[currentIndex];
      const naturalNextIndex =
        currentIndex + 1 >= beatsCount ? 0 : currentIndex + 1;
      sequentialIndex = naturalNextIndex;
      sourceBoundaryTime = currentBeat.start + currentBeat.duration;

      if (this.freezeCurrentBeat) {
        chosenIndex = currentIndex;
      } else {
        const rawSeedIndex = currentIndex + this.playVelocity;
        if (
          this.bringItHomeMode &&
          (rawSeedIndex < 0 || rawSeedIndex >= beatsCount)
        ) {
          const stopScheduled =
            scheduleJump &&
            (this.player.scheduleStop?.(sourceBoundaryTime) ?? false);
          this.upcomingJump = null;
          return {
            boundaryAudioTime,
            chosenIndex: currentIndex,
            shouldJump: false,
            selectedBranch: false,
            shouldStop: true,
            stopScheduled,
            targetTime: null,
            jumpFromIndex: null,
            sourceBoundaryTime,
          };
        }
        const seedIndex = this.wrapBeatIndex(rawSeedIndex, beatsCount);
        chosenIndex = seedIndex;
        if (!this.bringItHomeMode) {
          const seed = this.beats[seedIndex];
          if (!this.hasJumpScheduleLead(sourceBoundaryTime)) {
            this.upcomingJump = null;
            return {
              boundaryAudioTime,
              chosenIndex: naturalNextIndex,
              shouldJump: false,
              selectedBranch: false,
              targetTime: null,
              jumpFromIndex: null,
              sourceBoundaryTime: null,
            };
          }
          this.branchState.curRandomBranchChance = this.curRandomBranchChance;
          const selection = selectNextBeatIndex(
            seed,
            this.graph,
            this.config,
            this.rng,
            this.branchState,
            this.forceBranch,
            this.getActiveUserAnchorSelection(),
          );
          this.curRandomBranchChance = this.branchState.curRandomBranchChance;
          chosenIndex = selection.jumped ? selection.index : seedIndex;
          if (selection.jumped) {
            selectedBranch = true;
            jumpFromIndex = seed.which;
          }
        }
      }

      const naturalPlaybackContinues =
        chosenIndex === naturalNextIndex &&
        !(currentIndex === beatsCount - 1 && naturalNextIndex === 0);
      shouldJump = !naturalPlaybackContinues;
      if (shouldJump && jumpFromIndex === null) {
        jumpFromIndex = currentIndex;
      }
    }

    const targetBeat = this.beats[chosenIndex];
    if (!targetBeat) {
      return null;
    }
    const targetTime = shouldJump ? targetBeat.start : null;
    if (scheduleJump && targetTime !== null && sourceBoundaryTime !== null) {
      const reportedJumpEvent =
        selectedBranch && jumpFromIndex !== null
          ? {
              sourceStartTime: this.beats[jumpFromIndex].start,
              targetTime,
            }
          : null;
      const scheduled =
        reportedJumpEvent !== null &&
        reportedJumpEvent.sourceStartTime === sourceBoundaryTime
          ? this.player.scheduleJump(targetTime, sourceBoundaryTime)
          : this.player.scheduleJump(
              targetTime,
              sourceBoundaryTime,
              reportedJumpEvent,
            );
      if (!scheduled) {
        this.upcomingJump = null;
        const sequentialBeat = this.beats[sequentialIndex];
        if (!sequentialBeat) {
          return null;
        }
        return {
          boundaryAudioTime,
          chosenIndex: sequentialIndex,
          shouldJump: false,
          selectedBranch: false,
          targetTime: null,
          jumpFromIndex: null,
          sourceBoundaryTime: null,
        };
      }
    }
    if (scheduleJump && currentIndex >= 0) {
      this.upcomingJump = selectedBranch
        ? null
        : this.predictUpcomingJump(chosenIndex);
    }
    return {
      boundaryAudioTime,
      chosenIndex,
      shouldJump,
      selectedBranch,
      targetTime,
      jumpFromIndex,
      sourceBoundaryTime,
    };
  }

  // Replays the selection on copies over peeked draws; real beats, branch state and rng stream stay untouched.
  private predictUpcomingJump(playingNext: number): UpcomingJump | null {
    if (
      !this.graph ||
      this.forceBranch ||
      this.bringItHomeMode ||
      this.freezeCurrentBeat ||
      this.playVelocity !== 1
    ) {
      return null;
    }
    let offset = 0;
    const rng = () => this.peekRng(offset++);
    const state: BranchState = {
      curRandomBranchChance: this.curRandomBranchChance,
      lastDestBySource: this.branchState.lastDestBySource
        ? new Map(this.branchState.lastDestBySource)
        : null,
    };
    const userAnchor = this.getActiveUserAnchorSelection();
    const end = Math.min(
      this.beats.length,
      playingNext + 1 + JUMP_LOOKAHEAD_BEATS,
    );
    for (let seedIndex = playingNext + 1; seedIndex < end; seedIndex += 1) {
      const real = this.beats[seedIndex];
      const seed = { ...real, neighbors: [...real.neighbors] };
      const selection = selectNextBeatIndex(
        seed,
        this.graph,
        this.config,
        rng,
        state,
        false,
        userAnchor,
      );
      if (selection.jumped) {
        return { fromIndex: seedIndex, toIndex: selection.index };
      }
    }
    return null;
  }

  private commitStop(advance: PendingAdvance) {
    this.ticking = false;
    this.timerId = null;
    this.nextAudioTime = Number.POSITIVE_INFINITY;
    this.lastJumped = false;
    this.lastJumpTime = null;
    this.lastJumpFromIndex = null;
    this.lastJumpToIndex = null;
    this.lastJumpWasBranch = false;
    if (!advance.stopScheduled) {
      this.player.stop();
    }
  }

  private commitAdvance(advance: PendingAdvance) {
    const targetBeat = this.beats[advance.chosenIndex];
    if (advance.shouldJump) {
      this.lastJumped = true;
      this.lastJumpTime = advance.targetTime;
      this.lastJumpFromIndex = advance.jumpFromIndex;
      this.lastJumpToIndex = advance.chosenIndex;
      this.lastJumpWasBranch = advance.selectedBranch;
    } else {
      this.lastJumped = false;
      this.lastJumpTime = null;
      this.lastJumpFromIndex = null;
      this.lastJumpToIndex = null;
      this.lastJumpWasBranch = false;
    }

    this.currentBeatIndex = advance.chosenIndex;
    const playbackRate = this.getPlaybackRate();
    this.nextAudioTime =
      advance.boundaryAudioTime + targetBeat.duration / playbackRate;
    this.beatsPlayed += 1;
    this.recordBeatVisit(advance.chosenIndex);
  }

  private recordBeatVisit(index: number) {
    this.beatVisits[index] += 1;
  }

  private initializeBeatClock() {
    const { trackTime, audioTime } = this.readPlaybackClock();
    const beatIndex = this.findBeatIndexByTime(trackTime);
    if (beatIndex < 0 || beatIndex >= this.beats.length) {
      this.nextAudioTime = audioTime;
      return;
    }
    const beat = this.beats[beatIndex];
    const remainingInBeat = Math.max(0, beat.start + beat.duration - trackTime);
    this.currentBeatIndex = beatIndex;
    this.beatsPlayed = Math.max(this.beatsPlayed, beatIndex + 1);
    this.recordBeatVisit(beatIndex);
    this.nextAudioTime = audioTime + remainingInBeat / this.getPlaybackRate();
  }

  private ensureSyncedToPlaybackPosition() {
    if (this.currentBeatIndex < 0) {
      return;
    }
    const { trackTime, audioTime } = this.readPlaybackClock();
    // At or past the boundary the pending advance owns the transition; the
    // player may already be on the next beat.
    if (audioTime >= this.nextAudioTime - BOUNDARY_TIE_TOLERANCE_SECONDS) {
      return;
    }
    const beatIndex = this.findBeatIndexByTime(trackTime);
    if (beatIndex < 0 || beatIndex >= this.beats.length) {
      return;
    }
    const beat = this.beats[beatIndex];
    const remainingInBeat = Math.max(0, beat.start + beat.duration - trackTime);
    const expectedNextAudioTime =
      audioTime + remainingInBeat / this.getPlaybackRate();
    const beatMismatch = beatIndex !== this.currentBeatIndex;
    const boundaryMismatch =
      Math.abs(this.nextAudioTime - expectedNextAudioTime) >
      PLAYBACK_SYNC_TOLERANCE_SECONDS;
    if (!beatMismatch && !boundaryMismatch) {
      return;
    }
    if (beatIndex !== this.currentBeatIndex) {
      this.recordBeatVisit(beatIndex);
    }
    this.currentBeatIndex = beatIndex;
    this.nextAudioTime = expectedNextAudioTime;
    this.lastJumped = false;
    this.lastJumpTime = null;
    this.lastJumpFromIndex = null;
    this.lastJumpToIndex = null;
    this.lastJumpWasBranch = false;
    this.branchState.lastDestBySource = null;
    this.clearPendingAdvance(true);
  }

  // The audio clock can advance between reads; reading it after the track
  // position keeps a derived boundary from landing ahead of the player.
  private readPlaybackClock() {
    const trackTime = this.player.getCurrentTime();
    const audioTime = this.player.getAudioTime();
    return { trackTime, audioTime };
  }

  private consumePromotedJumpEvent() {
    const event = this.player.consumeJumpEvent?.();
    if (!event) {
      return;
    }
    const sourceIndex = this.findBeatIndexByTime(event.sourceStartTime);
    const targetIndex = this.findBeatIndexByTime(event.targetTime);
    if (
      sourceIndex < 0 ||
      sourceIndex >= this.beats.length ||
      targetIndex < 0 ||
      targetIndex >= this.beats.length
    ) {
      return;
    }
    this.lastJumped = true;
    this.lastJumpTime = event.targetTime;
    this.lastJumpFromIndex = sourceIndex;
    this.lastJumpToIndex = targetIndex;
    this.lastJumpWasBranch = true;
  }

  private clearPendingAdvance(cancelScheduledJump: boolean) {
    this.upcomingJump = null;
    if (cancelScheduledJump && this.pendingAdvance) {
      if (this.pendingAdvance.targetTime !== null) {
        this.player.cancelScheduledJump();
      }
      if (this.pendingAdvance.shouldStop) {
        this.player.cancelScheduledStop?.();
      }
    }
    this.pendingAdvance = null;
  }

  private wrapBeatIndex(index: number, beatsCount: number): number {
    return ((index % beatsCount) + beatsCount) % beatsCount;
  }

  private hasJumpScheduleLead(sourceBoundaryTime: number): boolean {
    return (
      sourceBoundaryTime - this.player.getCurrentTime() >=
      MIN_JUMP_SCHEDULE_LEAD_SECONDS
    );
  }

  private getPlaybackRate(): number {
    const rate = this.player.getPlaybackRate();
    return Number.isFinite(rate) && rate > 0 ? rate : 1;
  }

  private findBeatIndexByTime(time: number): number {
    let low = 0;
    let high = this.beats.length - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const beat = this.beats[mid];
      if (time < beat.start) {
        high = mid - 1;
      } else if (time >= beat.start + beat.duration) {
        low = mid + 1;
      } else {
        return mid;
      }
    }
    return Math.max(0, Math.min(this.beats.length - 1, low - 1));
  }

  private findBeatIndexAtOrAfterTime(time: number): number {
    let low = 0;
    let high = this.beats.length - 1;
    let result = this.beats.length - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const beat = this.beats[mid];
      if (beat.start >= time) {
        result = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }
    return result;
  }

  private emitState(jumped: boolean) {
    if (!this.graph) {
      return;
    }
    if (this.listener) {
      const upcomingJump = this.getUpcomingJump();
      this.listener({
        currentBeatIndex: this.currentBeatIndex,
        beatsPlayed: this.beatsPlayed,
        currentTime: this.player.getCurrentTime(),
        lastJumped: jumped,
        lastJumpTime: this.lastJumpTime,
        lastJumpFromIndex: this.lastJumpFromIndex,
        lastJumpToIndex: this.lastJumpToIndex,
        currentThreshold: this.graph.currentThreshold,
        lastBranchPoint: this.graph.lastBranchPoint,
        curRandomBranchChance: this.curRandomBranchChance,
        nextJumpFromIndex: upcomingJump?.fromIndex ?? null,
        nextJumpToIndex: upcomingJump?.toIndex ?? null,
      });
    }
  }
}

function detachFromSource(edge: Edge) {
  edge.src.neighbors = edge.src.neighbors.filter((candidate) => candidate !== edge);
}
