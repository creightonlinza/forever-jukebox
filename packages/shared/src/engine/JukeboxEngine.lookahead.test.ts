import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_JUKEBOX_CONFIG,
  JUMP_LOOKAHEAD_BEATS,
  JukeboxEngine,
  type JukeboxPlayer,
  type UpcomingJump,
} from "./JukeboxEngine";
import { buildJumpGraph, selectExistingAnchorSource } from "./graph";
import { createRng } from "./random";
import { type BranchState, selectNextBeatIndex } from "./selection";
import type {
  Edge,
  JukeboxConfig,
  JukeboxGraphState,
  JukeboxState,
  QuantumBase,
  TrackAnalysis,
} from "./types";

const BEATS = 64;

function makeBeat(which: number): QuantumBase {
  return {
    start: which,
    duration: 1,
    which,
    prev: null,
    next: null,
    overlappingSegments: [],
    neighbors: [],
    allNeighbors: [],
  };
}

function linkBeats(beats: QuantumBase[]) {
  beats.forEach((beat, idx) => {
    beat.prev = idx > 0 ? beats[idx - 1] : null;
    beat.next = idx < beats.length - 1 ? beats[idx + 1] : null;
  });
}

function makeEdge(id: number, src: QuantumBase, dest: QuantumBase, distance: number): Edge {
  return { id, src, dest, distance, deleted: false };
}

// Every fourth beat from 20 on offers two backward jumps.
function makeAnalysis(): TrackAnalysis {
  const beats = Array.from({ length: BEATS }, (_item, which) => makeBeat(which));
  linkBeats(beats);
  let id = 0;
  for (let src = 20; src < BEATS; src += 4) {
    beats[src].allNeighbors.push(makeEdge(id, beats[src], beats[src - 16], 10));
    id += 1;
    beats[src].allNeighbors.push(makeEdge(id, beats[src], beats[src - 8], 10));
    id += 1;
  }
  // Marks the neighbor lists as computed; too distant to become a jump.
  beats[0].allNeighbors.push(makeEdge(id, beats[0], beats[32], 79));
  return { sections: [], bars: [], beats, tatums: [], segments: [], track: {} };
}

function makePlayer(): JukeboxPlayer {
  return {
    play: vi.fn(),
    pause: vi.fn(),
    stop: vi.fn(),
    seek: vi.fn(),
    scheduleJump: vi.fn(() => true),
    cancelScheduledJump: vi.fn(),
    getCurrentTime: () => 0,
    getAudioTime: () => 0,
    getPlaybackRate: () => 1,
    isPlaying: () => true,
  };
}

type EngineInternals = {
  player: JukeboxPlayer;
  analysis: TrackAnalysis;
  graph: JukeboxGraphState;
  beats: QuantumBase[];
  ticking: boolean;
  currentBeatIndex: number;
  nextAudioTime: number;
  beatVisits: number[];
  curRandomBranchChance: number;
  branchState: BranchState;
  advanceBeat: (audioTime: number) => void;
  preparePendingAdvance: (audioTime: number) => void;
  predictUpcomingJump: (playingNext: number) => UpcomingJump | null;
  emitState: (jumped: boolean) => void;
};

function makeEngine(seed: number, config: JukeboxConfig = { ...DEFAULT_JUKEBOX_CONFIG }) {
  const analysis = makeAnalysis();
  const graph = buildJumpGraph(analysis, config);
  const engine = new JukeboxEngine(makePlayer(), { randomMode: "seeded", seed, config });
  const internals = engine as unknown as EngineInternals;
  internals.analysis = analysis;
  internals.graph = graph;
  internals.beats = analysis.beats;
  internals.beatVisits = new Array<number>(BEATS).fill(0);
  internals.currentBeatIndex = -1;
  internals.nextAudioTime = 0;
  internals.curRandomBranchChance = config.minRandomBranchChance;
  return { engine, internals };
}

// One beat as tick plays it: commit the prepared advance, then prepare the next.
function step(internals: EngineInternals, index: number) {
  internals.advanceBeat(index);
  internals.preparePendingAdvance(index + 1);
}

// Plays from step `from` until a jump is in sight more than two beats ahead; returns the next step.
function playUntilJumpInSight(engine: JukeboxEngine, internals: EngineInternals, from = 0): number {
  for (let index = from; index < from + 400; index += 1) {
    step(internals, index);
    const upcoming = engine.getUpcomingJump();
    if (upcoming && upcoming.fromIndex - internals.currentBeatIndex > 2) {
      return index + 1;
    }
  }
  throw new Error("no jump came into sight");
}

// Ticks on from `next` until a jump is in sight, then until it is taken; the taken jump is the announced one.
function expectAnnouncedJumpTaken(engine: JukeboxEngine, internals: EngineInternals, next: number) {
  const from = playUntilJumpInSight(engine, internals, next);
  const announced = engine.getUpcomingJump()!;
  for (let index = from; index < from + 40; index += 1) {
    const before = internals.currentBeatIndex;
    step(internals, index);
    if (engine.getLastJumpWasBranch()) {
      expect([before + 1, internals.currentBeatIndex]).toEqual([announced.fromIndex, announced.toIndex]);
      return;
    }
  }
  throw new Error("the announced jump was not taken");
}

// The one-beat-ahead selection loop with a plain seeded rng.
function referenceTrace(
  seed: number,
  steps: number,
  inputAt: number,
  input: ((analysis: TrackAnalysis, graph: JukeboxGraphState) => Partial<JukeboxConfig>) | null,
): number[] {
  let config: JukeboxConfig = { ...DEFAULT_JUKEBOX_CONFIG };
  const analysis = makeAnalysis();
  const graph = buildJumpGraph(analysis, config);
  const rng = createRng("seeded", seed);
  const state: BranchState = { curRandomBranchChance: config.minRandomBranchChance };
  let curRandomBranchChance = config.minRandomBranchChance;
  let current = -1;
  const trace: number[] = [];
  for (let index = 0; index < steps; index += 1) {
    let chosen = 0;
    if (current >= 0) {
      const seedIndex = current + 1 >= BEATS ? 0 : current + 1;
      state.curRandomBranchChance = curRandomBranchChance;
      const selection = selectNextBeatIndex(
        analysis.beats[seedIndex],
        graph,
        config,
        rng,
        state,
        false,
      );
      curRandomBranchChance = state.curRandomBranchChance;
      chosen = selection.jumped ? selection.index : seedIndex;
    }
    trace.push(chosen);
    current = chosen;
    if (input && index === inputAt) {
      config = { ...config, ...input(analysis, graph) };
    }
  }
  return trace;
}

function engineTrace(
  seed: number,
  steps: number,
  inputAt: number,
  input: ((engine: JukeboxEngine, internals: EngineInternals) => void) | null,
) {
  const { engine, internals } = makeEngine(seed);
  const trace: number[] = [];
  let announced = 0;
  for (let index = 0; index < steps; index += 1) {
    internals.advanceBeat(index);
    trace.push(internals.currentBeatIndex);
    if (input && index === inputAt) {
      expect(engine.getUpcomingJump(), `seed ${seed}: a plan is live at the input`).not.toBeNull();
      input(engine, internals);
      expect(engine.getUpcomingJump()).toBeNull();
    }
    internals.preparePendingAdvance(index + 1);
    if (engine.getUpcomingJump()) {
      announced += 1;
    }
  }
  return { trace, announced };
}

// The first step after 100 at which the engine holds a prediction.
function firstStepWithPlan(seed: number): number {
  const { engine, internals } = makeEngine(seed);
  for (let index = 0; index < 400; index += 1) {
    internals.advanceBeat(index);
    if (index >= 100 && engine.getUpcomingJump()) {
      return index;
    }
    internals.preparePendingAdvance(index + 1);
  }
  throw new Error("no plan after step 100");
}

function snapshot(internals: EngineInternals) {
  return {
    neighbors: internals.beats.map((beat) => beat.neighbors.map((edge) => edge.id)),
    curRandomBranchChance: internals.curRandomBranchChance,
    branchChance: internals.branchState.curRandomBranchChance,
    lastDestBySource: internals.branchState.lastDestBySource
      ? Array.from(internals.branchState.lastDestBySource.entries())
      : null,
  };
}

const SEEDS = [1, 7, 42, 1337, 90210];

describe("JukeboxEngine jump look-ahead", () => {
  // Force branch announces only the prepared jump, one beat ahead.
  it.each([
    ["the track anchor", () => {}, JUMP_LOOKAHEAD_BEATS + 1, 8],
    [
      "a pinned anchor",
      (engine: JukeboxEngine, internals: EngineInternals) =>
        engine.setUserAnchorEdge(
          internals.graph.allEdges.find((edge) => edge.src.which === 44 && edge.dest.which === 28)!,
        ),
      JUMP_LOOKAHEAD_BEATS + 1,
      8,
    ],
    ["a custom anchor", (engine: JukeboxEngine) => engine.setCustomAnchor(50, 30), JUMP_LOOKAHEAD_BEATS + 1, 8],
    ["force branch", (engine: JukeboxEngine) => engine.setForceBranch(true), 1, 1],
  ] as const)("announces each branch jump beforehand and then takes exactly that jump with %s", (
    _label,
    setup: (engine: JukeboxEngine, internals: EngineInternals) => unknown,
    reach,
    notice,
  ) => {
    for (const seed of SEEDS) {
      const { engine, internals } = makeEngine(seed);
      setup(engine, internals);
      let announced: (UpcomingJump & { atStep: number }) | null = null;
      let jumps = 0;
      let longestNotice = 0;

      for (let index = 0; index < 600; index += 1) {
        const before = internals.currentBeatIndex;
        step(internals, index);
        const now = internals.currentBeatIndex;

        if (engine.getLastJumpWasBranch()) {
          expect(announced, `seed ${seed} step ${index}: ${before} -> ${now} unannounced`).not.toBeNull();
          expect([announced!.fromIndex, announced!.toIndex]).toEqual([before + 1, now]);
          longestNotice = Math.max(longestNotice, index - announced!.atStep);
          jumps += 1;
          announced = null;
        } else if (announced) {
          expect(now, `seed ${seed} step ${index}: passed the announced jump`).toBeLessThan(
            announced.fromIndex,
          );
          expect(now, `seed ${seed} step ${index}: wrapped past the announced jump`).toBe(before + 1);
        }

        const upcoming = engine.getUpcomingJump();
        if (upcoming && !announced) {
          announced = { ...upcoming, atStep: index };
        } else if (announced) {
          expect(upcoming, `seed ${seed} step ${index}: announced jump vanished`).not.toBeNull();
          expect([upcoming!.fromIndex, upcoming!.toIndex]).toEqual([
            announced.fromIndex,
            announced.toIndex,
          ]);
        }
        if (upcoming) {
          expect(upcoming.fromIndex - now).toBeGreaterThanOrEqual(1);
          expect(upcoming.fromIndex - now).toBeLessThanOrEqual(reach);
        }
      }

      expect(jumps, `seed ${seed}: jumps`).toBeGreaterThan(10);
      expect(longestNotice, `seed ${seed}: longest notice`).toBeGreaterThanOrEqual(notice);
    }
  });

  it("plays the same beats as the one-beat-ahead selection loop for each seed", () => {
    for (const seed of SEEDS) {
      const engine = engineTrace(seed, 800, -1, null);
      expect(engine.announced, `seed ${seed}: predictions ran`).toBeGreaterThan(100);
      expect(engine.trace, `seed ${seed}`).toEqual(referenceTrace(seed, 800, -1, null));
    }
  });

  it("keeps the seeded stream when a tuning change drops a live plan", () => {
    for (const seed of SEEDS) {
      const at = firstStepWithPlan(seed);
      const tuning = { maxRandomBranchChance: 0.3, randomBranchChanceDelta: 0.05 };
      const engine = engineTrace(seed, 800, at, (target) => target.updateConfig(tuning));
      expect(engine.trace, `seed ${seed}`).toEqual(
        referenceTrace(seed, 800, at, () => tuning),
      );
    }
  });

  it("keeps the seeded stream when an edge deletion drops a live plan", () => {
    const [src, dest] = [36, 28];
    for (const seed of SEEDS) {
      const at = firstStepWithPlan(seed);
      let engineAnchor = -2;
      const engine = engineTrace(seed, 800, at, (target, internals) => {
        const edge = internals.graph.allEdges.find(
          (candidate) => candidate.src.which === src && candidate.dest.which === dest,
        );
        target.deleteEdge(edge!);
        engineAnchor = internals.graph.lastBranchPoint;
      });
      let referenceAnchor = -3;
      const reference = referenceTrace(seed, 800, at, (analysis, graph) => {
        for (const edge of graph.allEdges) {
          if (edge.src.which === src && edge.dest.which === dest) {
            edge.deleted = true;
          }
        }
        for (const beat of analysis.beats) {
          beat.neighbors = beat.neighbors.filter((edge) => !edge.deleted);
        }
        graph.lastBranchPoint =
          selectExistingAnchorSource(analysis.beats, DEFAULT_JUKEBOX_CONFIG.minLongBranch) ?? -1;
        referenceAnchor = graph.lastBranchPoint;
        return {};
      });
      expect(engineAnchor).toBe(referenceAnchor);
      expect(engine.trace, `seed ${seed}`).toEqual(reference);
    }
  });

  it("reports the coming jump to its listener", () => {
    const { engine, internals } = makeEngine(7);
    const seen: Array<Pick<JukeboxState, "nextJumpFromIndex" | "nextJumpToIndex">> = [];
    engine.onUpdate((state) =>
      seen.push({ nextJumpFromIndex: state.nextJumpFromIndex, nextJumpToIndex: state.nextJumpToIndex }),
    );
    internals.emitState(false);
    for (let index = 0; index < 60; index += 1) {
      step(internals, index);
      internals.emitState(false);
    }
    expect(seen[0]).toEqual({ nextJumpFromIndex: null, nextJumpToIndex: null });
    const reported = seen.find((state) => typeof state.nextJumpFromIndex === "number");
    expect(reported?.nextJumpToIndex).toEqual(expect.any(Number));
    expect(seen.at(-1)).toEqual({
      nextJumpFromIndex: engine.getUpcomingJump()?.fromIndex ?? null,
      nextJumpToIndex: engine.getUpcomingJump()?.toIndex ?? null,
    });
  });

  it("leaves real beats, branch state and the stream untouched while predicting", () => {
    const { internals } = makeEngine(42);
    let checked = 0;
    let multiNeighborSeeds = 0;
    for (let index = 0; index < 600; index += 1) {
      internals.advanceBeat(index);
      const before = snapshot(internals);
      const prediction = internals.predictUpcomingJump(internals.currentBeatIndex);
      if (prediction) {
        expect(internals.predictUpcomingJump(internals.currentBeatIndex)).toEqual(prediction);
        expect(snapshot(internals), `step ${index}`).toEqual(before);
        checked += 1;
        if (internals.beats[prediction.fromIndex].neighbors.length > 1) {
          multiNeighborSeeds += 1;
        }
      }
      internals.preparePendingAdvance(index + 1);
    }
    expect(checked).toBeGreaterThan(50);
    expect(multiNeighborSeeds).toBeGreaterThan(10);
  });

  describe("drops the plan", () => {
    function inSight() {
      const { engine, internals } = makeEngine(7);
      const next = playUntilJumpInSight(engine, internals);
      expect(engine.getUpcomingJump()).not.toBeNull();
      return { engine, internals, next };
    }

    // Ticks on from `next`; no jump is announced on any beat.
    function expectNoJumpAnnounced(engine: JukeboxEngine, internals: EngineInternals, next: number) {
      for (let index = next; index < next + 40; index += 1) {
        step(internals, index);
        expect(engine.getUpcomingJump(), `step ${index}`).toBeNull();
      }
    }

    it("on seekToBeat", () => {
      const { engine } = inSight();
      engine.seekToBeat(10);
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on setForceBranch(true)", () => {
      const { engine } = inSight();
      engine.setForceBranch(true);
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on setBringItHomeMode(true)", () => {
      const { engine, internals, next } = inSight();
      internals.ticking = true;
      engine.setBringItHomeMode(true);
      expect(engine.getUpcomingJump()).toBeNull();
      expectNoJumpAnnounced(engine, internals, next);
    });

    it("on updateConfig", () => {
      const { engine } = inSight();
      engine.updateConfig({ maxRandomBranchChance: 0.4 });
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on rebuildGraph", () => {
      const { engine } = inSight();
      engine.rebuildGraph();
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on deleteEdge", () => {
      const { engine, internals } = inSight();
      engine.deleteEdge(internals.graph.allEdges[0]);
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on clearDeletedEdges", () => {
      const { engine } = inSight();
      engine.clearDeletedEdges();
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on setUserAnchorEdge", () => {
      const { engine, internals } = inSight();
      const backward = internals.graph.allEdges.find(
        (edge) => !edge.deleted && edge.dest.which < edge.src.which,
      );
      engine.setUserAnchorEdge(backward!);
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on setCustomAnchor", () => {
      const { engine } = inSight();
      expect(engine.setCustomAnchor(50, 30)).toBe(true);
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on clearCustomAnchor", () => {
      const { engine, internals } = makeEngine(7);
      expect(engine.setCustomAnchor(50, 30)).toBe(true);
      playUntilJumpInSight(engine, internals);
      engine.clearCustomAnchor();
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on resetStats", () => {
      const { engine } = inSight();
      engine.resetStats();
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on syncToPlaybackPosition", () => {
      const { engine } = inSight();
      engine.syncToPlaybackPosition();
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on loadAnalysis", () => {
      const { engine } = inSight();
      const beats = Array.from({ length: 8 }, (_item, i) => ({ start: i, duration: 1, confidence: 1 }));
      engine.loadAnalysis({ sections: [], bars: [], beats, tatums: [], segments: [] });
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on stopJukebox", () => {
      const { engine } = inSight();
      engine.stopJukebox();
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on setPlayVelocity", () => {
      for (const velocity of [2, -1, 0]) {
        const { engine, internals, next } = inSight();
        internals.ticking = true;
        engine.setPlayVelocity(velocity);
        expect(engine.getUpcomingJump(), `velocity ${velocity}`).toBeNull();
        expectNoJumpAnnounced(engine, internals, next);
      }
    });

    it("on setFreezeCurrentBeat", () => {
      const sight = inSight();
      const { engine, internals } = sight;
      let { next } = sight;
      // Freezes with the jump source within the lookahead of the frozen beat.
      while (engine.getUpcomingJump()!.fromIndex - internals.currentBeatIndex > JUMP_LOOKAHEAD_BEATS) {
        step(internals, next);
        next += 1;
      }
      internals.ticking = true;
      engine.setFreezeCurrentBeat(true);
      expect(engine.getUpcomingJump()).toBeNull();
      expectNoJumpAnnounced(engine, internals, next);
    });

    it("when the next boundary is too close to schedule a jump", () => {
      const { engine, internals, next } = inSight();
      internals.player.getCurrentTime = () => internals.currentBeatIndex + 0.99;
      step(internals, next);
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("when the player fails to schedule the jump", () => {
      const { engine, internals, next } = inSight();
      const announced = engine.getUpcomingJump()!;
      const scheduleJump = vi.fn(() => false);
      internals.player.scheduleJump = scheduleJump;
      for (let index = next; internals.currentBeatIndex + 1 < announced.fromIndex; index += 1) {
        step(internals, index);
      }
      expect(scheduleJump).toHaveBeenCalledTimes(1);
      expect(engine.getUpcomingJump()).toBeNull();
    });

    it("on applyAnchorParam", () => {
      const custom = inSight();
      expect(custom.engine.applyAnchorParam({ custom: { src: 50, dest: 30 } })).toBe(true);
      expect(custom.engine.getUpcomingJump()).toBeNull();
      const pinned = inSight();
      const backward = pinned.internals.graph.allEdges.find(
        (edge) => !edge.deleted && edge.dest.which < edge.src.which,
      );
      expect(pinned.engine.applyAnchorParam({ edgeId: backward!.id })).toBe(true);
      expect(pinned.engine.getUpcomingJump()).toBeNull();
    });
  });

  it("keeps the plan when setForceBranch leaves force branch unchanged", () => {
    const { engine, internals } = makeEngine(7);
    playUntilJumpInSight(engine, internals);
    const announced = engine.getUpcomingJump();
    engine.setForceBranch(false);
    expect(engine.getUpcomingJump()).toEqual(announced);
  });

  describe("announces again", () => {
    it("on setForceBranch(false) after true", () => {
      const { engine, internals } = makeEngine(7);
      const next = playUntilJumpInSight(engine, internals);
      internals.ticking = true;
      engine.setForceBranch(true);
      engine.setForceBranch(false);
      expectAnnouncedJumpTaken(engine, internals, next);
    });

    it("on setBringItHomeMode(false) after true", () => {
      const { engine, internals } = makeEngine(7);
      const next = playUntilJumpInSight(engine, internals);
      internals.ticking = true;
      engine.setBringItHomeMode(true);
      engine.setBringItHomeMode(false);
      expectAnnouncedJumpTaken(engine, internals, next);
    });
  });
});
