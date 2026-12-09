import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APPROACH_BEATS, JukeboxViz, approachLevel } from "./JukeboxViz";
import { MAX_EDGES_BASE } from "../constants/visualization";

function createMockCtx() {
  return {
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    lineWidth: 0,
    fillStyle: "",
    strokeStyle: "",
  } as unknown as CanvasRenderingContext2D;
}

function createMockCanvas(ctx: CanvasRenderingContext2D) {
  return {
    style: {},
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 200 }),
    remove: vi.fn(),
  } as unknown as HTMLCanvasElement;
}

function setMockDocument() {
  const ctx = createMockCtx();
  const canvases: HTMLCanvasElement[] = [];
  (globalThis as any).window = {
    devicePixelRatio: 1,
    setTimeout: (cb: () => void, ms: number) => setTimeout(cb, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  };
  (globalThis as any).document = {
    documentElement: {},
    createElement: (tag: string) => {
      if (tag === "canvas") {
        const canvas = createMockCanvas(ctx);
        canvases.push(canvas);
        return canvas;
      }
      return {};
    },
  } as Document;
  (globalThis as any).getComputedStyle = () => ({
    getPropertyValue: () => "",
  });
  return canvases;
}

function createContainer() {
  return {
    append: vi.fn(),
    getBoundingClientRect: () => ({ width: 300, height: 300 }),
  } as unknown as HTMLElement;
}

describe("JukeboxViz", () => {
  let canvases: HTMLCanvasElement[];

  beforeEach(() => {
    canvases = setMockDocument();
  });

  it("tracks available visualization layouts but mounts one active viz", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    expect(viz.getCount()).toBe(7);
    expect(canvases.length).toBe(2);
  });

  it("toggles visibility on the active visualization canvases", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    viz.setVisible(false);
    const inner = viz as unknown as { activeViz: any };
    const first = inner.activeViz;
    const baseCanvas = first.baseCanvas as HTMLCanvasElement;
    const overlayCanvas = first.overlayCanvas as HTMLCanvasElement;
    expect(baseCanvas.style.display).toBe("none");
    expect(overlayCanvas.style.display).toBe("none");
  });

  it("creates a classic positioner", () => {
    const positioner = JukeboxViz.createClassicPositioner();
    const points = positioner(
      {
        beats: [
          { which: 0, start: 0, duration: 1 },
          { which: 1, start: 1, duration: 1 },
          { which: 2, start: 2, duration: 1 },
          { which: 3, start: 3, duration: 1 },
        ],
        edges: [],
      } as any,
      100,
      100
    );
    expect(points.length).toBe(4);
  });

  it("places spiral beats outward from the top", () => {
    const viz = new JukeboxViz(createContainer());
    const positioner = (viz as any).definitions[6].positioner;
    const points = positioner(
      {
        beats: [
          { which: 0, start: 0, duration: 1 },
          { which: 1, start: 1, duration: 1 },
          { which: 2, start: 2, duration: 1 },
          { which: 3, start: 3, duration: 1 },
        ],
        edges: [],
      } as any,
      100,
      100
    );
    expect(points.length).toBe(4);
    expect(points[0].x).toBeCloseTo(50);
    expect(points[0].y).toBeCloseTo(42);
  });

  describe("beat tiles", () => {
    const CLASSIC_INDEX = 1;

    function mountClassic(beatVisits: number[]) {
      const viz = new JukeboxViz(createContainer());
      viz.setActiveIndex(CLASSIC_INDEX);
      viz.setData({
        beats: beatVisits.map((_, which) => ({
          which,
          start: which,
          duration: 1,
          neighbors: [],
        })),
        beatVisits,
        beatColors: beatVisits.map(() => "#123456"),
        edges: [],
      } as any);
      const ctx = canvases[0].getContext("2d") as unknown as {
        stroke: ReturnType<typeof vi.fn>;
        clearRect: ReturnType<typeof vi.fn>;
      };
      ctx.stroke.mockClear();
      ctx.clearRect.mockClear();
      return { viz, ctx };
    }

    it("draws unplayed beats as fixed dots instead of beat dots", () => {
      const { ctx } = mountClassic(new Array<number>(1024).fill(0));
      const mock = ctx as unknown as {
        arc: ReturnType<typeof vi.fn>;
        moveTo: ReturnType<typeof vi.fn>;
        lineTo: ReturnType<typeof vi.fn>;
        lineWidth: number;
      };
      expect(mock.arc).not.toHaveBeenCalled();
      const [startX, startY] = mock.moveTo.mock.calls.at(-1) as [number, number];
      const [endX, endY] = mock.lineTo.mock.calls.at(-1) as [number, number];
      const cap = mock.lineWidth / 2;
      expect(Math.hypot(startX - 150, startY - 150) - cap).toBeCloseTo(118);
      expect(Math.hypot(endX - 150, endY - 150) + cap).toBeCloseTo(122);
    });

    it("keeps unplayed tiles drawable and centered when wider than a dot", () => {
      const { ctx } = mountClassic(new Array<number>(64).fill(0));
      const mock = ctx as unknown as {
        moveTo: ReturnType<typeof vi.fn>;
        lineTo: ReturnType<typeof vi.fn>;
      };
      const [startX, startY] = mock.moveTo.mock.calls.at(-1) as [number, number];
      const [endX, endY] = mock.lineTo.mock.calls.at(-1) as [number, number];
      expect(Math.hypot(startX - 150, startY - 150)).toBeCloseTo(120);
      expect(Math.hypot(endX - startX, endY - startY)).toBeGreaterThan(0);
    });

    it("caps tile width on very short tracks", () => {
      const { ctx } = mountClassic(new Array<number>(10).fill(0));
      const { lineWidth } = ctx as unknown as { lineWidth: number };
      expect(lineWidth).toBeCloseTo(9);
    });

    it("throws when the tile canvas has no context", () => {
      const viz = new JukeboxViz(createContainer());
      const createElement = document.createElement.bind(document);
      let created = 0;
      (document as any).createElement = (tag: string) => {
        const element = createElement(tag) as HTMLCanvasElement;
        created += 1;
        if (created === 3) {
          element.getContext = vi.fn(() => null) as any;
        }
        return element;
      };
      expect(() => viz.setActiveIndex(CLASSIC_INDEX)).toThrow("Canvas not supported");
    });

    it("adds a tile canvas only to the classic layout", () => {
      const viz = new JukeboxViz(createContainer());
      expect(canvases.length).toBe(2);
      viz.setActiveIndex(CLASSIC_INDEX);
      expect(canvases.length).toBe(5);
    });

    it("repaints only the changed tile while the scale is unchanged", () => {
      const beatVisits = [2, 0, 0, 0];
      const { viz, ctx } = mountClassic(beatVisits);
      beatVisits[1] = 1;
      viz.update(1, false, null);
      // The changed tile, then the overlay's current tile.
      expect(ctx.stroke).toHaveBeenCalledTimes(2);
      // The overlay clear only.
      expect(ctx.clearRect).toHaveBeenCalledTimes(1);
    });

    it("repaints every tile when the scale halves", () => {
      const beatVisits = [8, 1, 0, 0];
      const { viz, ctx } = mountClassic(beatVisits);
      beatVisits[0] = 9;
      viz.update(0, false, null);
      // All four tiles, then the overlay's current tile.
      expect(ctx.stroke).toHaveBeenCalledTimes(5);
      expect(ctx.clearRect).toHaveBeenCalledTimes(2);
    });

    it("grows tiles per play and halves them at the threshold", () => {
      const beatVisits = [8, 2, 0, 0];
      const { viz } = mountClassic(beatVisits);
      const active = (viz as any).activeViz;
      const levels = () => [active.tileLevel(0), active.tileLevel(1)];

      expect(levels()).toEqual([1, 6 / 12]);

      beatVisits[0] = 9;
      viz.update(0, false, null);
      expect(levels()).toEqual([6.5 / 12, 3 / 12]);

      beatVisits[0] = 20;
      viz.update(0, false, null);
      expect(levels()).toEqual([1, 3 / 12]);

      beatVisits[0] = 21;
      viz.update(0, false, null);
      expect(levels()).toEqual([6.25 / 12, 1.5 / 12]);

      beatVisits.fill(0);
      viz.reset();
      expect(levels()).toEqual([0, 0]);
    });

    it("colors tiles by beat, and keeps markers in the theme color", () => {
      const beatVisits = [8, 0];
      const viz = new JukeboxViz(createContainer());
      viz.setActiveIndex(CLASSIC_INDEX);
      const ctx = canvases[0].getContext("2d") as unknown as {
        stroke: ReturnType<typeof vi.fn>;
        strokeStyle: string;
      };
      const styles: string[] = [];
      ctx.stroke.mockImplementation(() => {
        styles.push(ctx.strokeStyle);
      });
      viz.setData({
        beats: beatVisits.map((_, which) => ({ which, start: which, duration: 1 })),
        beatVisits,
        beatColors: ["#112233", "#445566"],
        edges: [],
      } as any);
      expect(styles.slice(0, 2)).toEqual(["#112233", "#445566"]);

      viz.update(0, true, null);
      expect(styles.at(-1)).toBe("#ffd46a");
    });

    it("skips drawing when nothing changed", () => {
      const beatVisits = [1, 0, 0, 0];
      const { viz, ctx } = mountClassic(beatVisits);
      viz.update(0, false, null);
      ctx.stroke.mockClear();
      ctx.clearRect.mockClear();
      viz.update(0, false, null);
      expect(ctx.stroke).not.toHaveBeenCalled();
      expect(ctx.clearRect).not.toHaveBeenCalled();
    });

    it("clears tiles on reset", () => {
      const beatVisits = [3, 1, 0, 0];
      const { viz, ctx } = mountClassic(beatVisits);
      beatVisits.fill(0);
      viz.reset();
      // Erases the two played tiles and paints them back as dots.
      expect(ctx.stroke).toHaveBeenCalledTimes(4);
    });

    it("marks the current beat with a tile instead of the cursor dot", () => {
      const { viz, ctx } = mountClassic([1, 0, 0, 0]);
      const arc = (ctx as unknown as { arc: ReturnType<typeof vi.fn> }).arc;
      arc.mockClear();
      viz.update(0, true, null);
      expect(arc).not.toHaveBeenCalled();
      expect(ctx.stroke).toHaveBeenCalledTimes(1);
    });

    it("draws tiles with round caps from the beat dot to their height", () => {
      const beatVisits = new Array<number>(256).fill(0);
      beatVisits[0] = 1;
      const { viz, ctx } = mountClassic(beatVisits);
      const mock = ctx as unknown as {
        moveTo: ReturnType<typeof vi.fn>;
        lineTo: ReturnType<typeof vi.fn>;
        lineCap: string;
        lineWidth: number;
      };
      let strokeCap = "";
      ctx.stroke.mockImplementation(() => {
        strokeCap = mock.lineCap;
      });
      viz.update(0, true, null);
      expect(strokeCap).toBe("round");
      expect(mock.lineCap).toBe("butt");
      const [x, y] = mock.lineTo.mock.calls.at(-1) as [number, number];
      expect(Math.hypot(x - 150, y - 150)).toBeLessThan(150);
      // The inner cap reaches the far side of the 2px beat dot on the 120 ring.
      const [startX, startY] = mock.moveTo.mock.calls.at(-1) as [number, number];
      const innerTip = Math.hypot(startX - 150, startY - 150) - mock.lineWidth / 2;
      expect(innerTip).toBeCloseTo(118);
    });

    describe("markers", () => {
      function mountMarkers(firstBeatVisits: number) {
        const beatVisits = new Array<number>(64).fill(0);
        beatVisits[0] = firstBeatVisits;
        const { viz, ctx } = mountClassic(beatVisits);
        const lineTo = (ctx as unknown as { lineTo: ReturnType<typeof vi.fn> }).lineTo;
        const markerEnd = () => {
          const [x, y] = lineTo.mock.calls.at(-1) as [number, number];
          return Math.hypot(x - 150, y - 150);
        };
        return { viz, markerEnd };
      }

      it("draws current and hovered markers at a fixed length", () => {
        const { viz, markerEnd } = mountMarkers(2);
        viz.update(0, true, null);
        const played = markerEnd();
        viz.update(2, true, null);
        const unplayed = markerEnd();
        viz.update(-1, false, null);
        (viz as any).activeViz.handlePointerMove({
          pointerType: "mouse",
          clientX: 290,
          clientY: 150,
        });
        const hovered = markerEnd();

        expect(played).toBeGreaterThan(140);
        expect(played).toBeLessThan(150);
        expect(unplayed).toBeCloseTo(played);
        expect(hovered).toBeCloseTo(played);
      });

      it("lets a played tile reach the marker's length but not pass it", () => {
        const { viz, ctx } = mountClassic(new Array<number>(64).fill(8));
        const lineTo = (ctx as unknown as { lineTo: ReturnType<typeof vi.fn> }).lineTo;
        const end = () => {
          const [x, y] = lineTo.mock.calls.at(-1) as [number, number];
          return Math.hypot(x - 150, y - 150);
        };
        const fullTile = end();
        viz.update(0, true, null);
        expect(end()).toBeCloseTo(fullTile);
      });
    });

    it("highlights the hovered beat's remaining branches and clears hover on new data", () => {
      const { viz } = mountClassic([1, 0, 0, 0]);
      const active = (viz as any).activeViz;
      const beats = active.data.beats;
      const kept = { src: beats[1], dest: beats[3], deleted: false };
      const deleted = { src: beats[1], dest: beats[2], deleted: true };
      beats[1].neighbors = [kept, deleted];
      const drawEdge = vi.spyOn(active, "drawEdge");

      active.handlePointerMove({ pointerType: "mouse", clientX: 290, clientY: 150 });

      expect(drawEdge).toHaveBeenCalledTimes(1);
      expect(drawEdge.mock.calls[0][1]).toBe(kept);

      viz.setData(active.data);
      expect(active.hoveredBeat).toBeNull();
      expect(active.overlayCanvas.style.cursor).toBe("");
    });

    it("selects the beat under a clicked tile, including unplayed ones", () => {
      const { viz } = mountClassic([1, 0, 0, 0]);
      const onSelect = vi.fn();
      viz.setOnSelect(onSelect);
      const active = (viz as any).activeViz;
      // Container is 300x300, so the band runs from the ring at 120 out to the edge.
      active.handleCanvasClick({ clientX: 290, clientY: 150 });
      expect(onSelect).toHaveBeenLastCalledWith(1);
      active.handleCanvasClick({ clientX: 150, clientY: 10 });
      expect(onSelect).toHaveBeenLastCalledWith(0);
      onSelect.mockClear();
      active.handleCanvasClick({ clientX: 150, clientY: 150 });
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("highlights the hovered tile for mouse pointers only", () => {
      const { viz, ctx } = mountClassic([1, 0, 0, 0]);
      const active = (viz as any).activeViz;
      const overlay = active.overlayCanvas as HTMLCanvasElement;
      active.handlePointerMove({ pointerType: "touch", clientX: 290, clientY: 150 });
      expect(ctx.stroke).not.toHaveBeenCalled();

      active.handlePointerMove({ pointerType: "mouse", clientX: 290, clientY: 150 });
      expect(ctx.stroke).toHaveBeenCalledTimes(1);
      expect(overlay.style.cursor).toBe("pointer");

      active.handlePointerMove({ pointerType: "mouse", clientX: 291, clientY: 150 });
      expect(ctx.stroke).toHaveBeenCalledTimes(1);

      active.handlePointerLeave();
      expect(overlay.style.cursor).toBe("");
      expect(active.hoveredBeat).toBeNull();
    });
  });

  describe("beat hover on layouts without tiles", () => {
    function mountLayout() {
      const viz = new JukeboxViz(createContainer(), {
        positioners: [
          () => [
            { x: 50, y: 50 },
            { x: 250, y: 50 },
            { x: 150, y: 250 },
          ],
        ],
      });
      const beats = [0, 1, 2].map((which) => ({
        which,
        start: which,
        duration: 1,
        neighbors: [] as unknown[],
      }));
      const kept = { src: beats[0], dest: beats[1], deleted: false };
      const deleted = { src: beats[0], dest: beats[2], deleted: true };
      beats[0].neighbors = [kept, deleted];
      const data = { beats, beatVisits: [0, 0, 0], beatColors: [], edges: [kept] };
      viz.setData(data as any);
      const active = (viz as any).activeViz;
      const ctx = canvases[0].getContext("2d") as unknown as {
        arc: ReturnType<typeof vi.fn>;
        fillStyle: string;
      };
      ctx.arc.mockClear();
      return { viz, active, ctx, kept, data };
    }

    it("shows a translucent cursor dot, branches and pointer on a nearby beat", () => {
      const { active, ctx, kept } = mountLayout();
      const drawEdge = vi.spyOn(active, "drawEdge");

      active.handlePointerMove({ pointerType: "mouse", clientX: 55, clientY: 53 });

      expect(ctx.arc).toHaveBeenCalledTimes(1);
      expect(ctx.arc.mock.calls[0].slice(0, 3)).toEqual([50, 50, 10]);
      expect(ctx.fillStyle).toBe("rgba(255, 212, 106, 0.6)");
      expect(drawEdge).toHaveBeenCalledTimes(1);
      expect(drawEdge.mock.calls[0][1]).toBe(kept);
      expect(active.overlayCanvas.style.cursor).toBe("pointer");
    });

    it("clears on resize, hiding and touch", () => {
      const { viz, active } = mountLayout();
      const hover = () =>
        active.handlePointerMove({ pointerType: "mouse", clientX: 50, clientY: 50 });

      hover();
      active.container.getBoundingClientRect = () => ({ width: 200, height: 200 });
      viz.resizeNow();
      expect(active.hoveredBeat).toBeNull();
      expect(active.overlayCanvas.style.cursor).toBe("");

      hover();
      viz.setVisible(false);
      expect(active.hoveredBeat).toBeNull();
      viz.setVisible(true);

      hover();
      active.handlePointerMove({ pointerType: "touch", clientX: 50, clientY: 50 });
      expect(active.hoveredBeat).toBeNull();
    });

    it("clears on moving away, leaving and new data", () => {
      const { viz, active, data } = mountLayout();
      const hover = () =>
        active.handlePointerMove({ pointerType: "mouse", clientX: 50, clientY: 50 });

      hover();
      expect(active.hoveredBeat).toBe(0);
      active.handlePointerMove({ pointerType: "mouse", clientX: 150, clientY: 150 });
      expect(active.hoveredBeat).toBeNull();
      expect(active.overlayCanvas.style.cursor).toBe("");

      hover();
      active.handlePointerLeave();
      expect(active.hoveredBeat).toBeNull();

      hover();
      viz.setData(data as any);
      expect(active.hoveredBeat).toBeNull();
    });

    it("ignores touch pointers", () => {
      const { active, ctx } = mountLayout();
      active.handlePointerMove({ pointerType: "touch", clientX: 50, clientY: 50 });
      expect(active.hoveredBeat).toBeNull();
      expect(ctx.arc).not.toHaveBeenCalled();
    });

    it("selects the hovered beat on click and otherwise falls through to edges", () => {
      const { viz, active, kept } = mountLayout();
      const onSelect = vi.fn();
      const onEdgeSelect = vi.fn();
      viz.setOnSelect(onSelect);
      viz.setOnEdgeSelect(onEdgeSelect);

      active.handleCanvasClick({ clientX: 55, clientY: 53 });
      expect(onSelect).toHaveBeenCalledWith(0);
      expect(onEdgeSelect).not.toHaveBeenCalled();

      onSelect.mockClear();
      active.handleCanvasClick({ clientX: 150, clientY: 52 });
      expect(onSelect).not.toHaveBeenCalled();
      expect(onEdgeSelect).toHaveBeenCalledWith(kept);
    });
  });

  describe("layout switching cost", () => {
    function mountWithEdge() {
      const viz = new JukeboxViz(createContainer());
      const beats = [0, 1].map((which) => ({
        which,
        start: which,
        duration: 1,
        neighbors: [] as unknown[],
      }));
      const edge = { src: beats[0], dest: beats[1], deleted: false, id: 1 };
      viz.setData({
        beats,
        beatVisits: [0, 0],
        beatColors: ["#111111", "#222222"],
        edges: [edge],
      } as any);
      const ctx = canvases[0].getContext("2d") as unknown as {
        stroke: ReturnType<typeof vi.fn>;
      };
      ctx.stroke.mockClear();
      return { viz, ctx };
    }

    it("draws the new layout's edges once across a full switch", () => {
      const { viz, ctx } = mountWithEdge();
      const GALAXY_INDEX = 2;
      const widthSets = () => canvases.slice(2).map((canvas) => canvas.width);

      viz.setActiveIndex(GALAXY_INDEX);
      viz.setVisible(true);
      viz.resizeNow();
      viz.setActiveIndex(GALAXY_INDEX);
      viz.setAnchorHighlightEnabled(false);

      expect(ctx.stroke).toHaveBeenCalledTimes(1);
      expect(widthSets()).toEqual([300, 300]);
    });

    function drawEdges(edgeCount: number) {
      const { viz, ctx } = mountWithEdge();
      const beats = Array.from({ length: 9 }, (_, which) => ({ which, start: which, duration: 1 }));
      const edges = Array.from({ length: edgeCount }, (_, i) => ({
        src: beats[i % 9],
        dest: beats[i % 9 === 8 ? 0 : 8],
        deleted: false,
        id: i,
      }));
      const mock = ctx as unknown as Record<string, ReturnType<typeof vi.fn>>;
      mock.lineTo.mockClear();
      mock.quadraticCurveTo.mockClear();
      viz.setData({ beats, beatVisits: beats.map(() => 0), beatColors: [], edges } as any);
      return {
        strokes: ctx.stroke.mock.calls.length,
        segments: mock.lineTo.mock.calls.length + mock.quadraticCurveTo.mock.calls.length,
      };
    }

    it("draws each edge once, in one stroke per source-beat layer", () => {
      expect(drawEdges(9)).toEqual({ strokes: 4, segments: 9 });
    });

    it("draws each sampled edge once above the edge cap", () => {
      expect(drawEdges(MAX_EDGES_BASE + 1)).toEqual({
        strokes: 4,
        segments: Math.ceil((MAX_EDGES_BASE + 1) / 2),
      });
    });

    it("releases the previous layout's canvas bitmaps", () => {
      const { viz } = mountWithEdge();
      const [firstBase, firstOverlay] = canvases;
      expect(firstBase.width).toBe(300);

      viz.setActiveIndex(1);

      expect(firstBase.width).toBe(0);
      expect(firstBase.height).toBe(0);
      expect(firstOverlay.width).toBe(0);
    });

    it("still redraws when the size really changes", () => {
      const { viz, ctx } = mountWithEdge();
      const active = (viz as any).activeViz;
      active.container.getBoundingClientRect = () => ({ width: 200, height: 200 });
      viz.resizeNow();
      expect(ctx.stroke).toHaveBeenCalledTimes(1);
      expect(canvases[0].width).toBe(200);
    });

    it("redraws when shown again after being hidden", () => {
      const { viz, ctx } = mountWithEdge();
      viz.setVisible(false);
      viz.setVisible(true);
      expect(ctx.stroke).toHaveBeenCalledTimes(1);
    });
  });

  it("tracks jump line updates", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    const inner = viz as unknown as {
      activeViz: {
        update: (index: number, jumped: boolean, prev: number | null) => void;
        jumpLine: { from: number; to: number; at: number } | null;
      } | null;
    };
    const data = {
      beats: [
        { which: 0, start: 0, duration: 1 },
        { which: 1, start: 1, duration: 1 },
      ],
      edges: [],
    };
    viz.setData(data as any);
    viz.update(1, true, 0);
    const jumpLine = inner.activeViz?.jumpLine;
    expect(jumpLine?.from).toBe(0);
    expect(jumpLine?.to).toBe(1);
  });

  it("stores selected edge", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    const edge = {
      src: { which: 0 },
      dest: { which: 1 },
      deleted: false,
    };
    viz.setSelectedEdge(edge as any);
    const inner = viz as unknown as { selectedEdge: unknown };
    expect(inner.selectedEdge).toBe(edge);
  });

  it("clears selected edge when clicking empty visualization space", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    const edge = {
      id: 7,
      src: { which: 0 },
      dest: { which: 1 },
      deleted: false,
    };
    viz.setData(
      {
        beats: [
          { which: 0, start: 0, duration: 1 },
          { which: 1, start: 1, duration: 1 },
        ],
        edges: [edge],
        lastBranchPoint: 0,
        anchorEdgeId: null,
      } as any
    );
    viz.setSelectedEdge(edge as any);
    const onEdgeSelect = vi.fn();
    viz.setOnEdgeSelect(onEdgeSelect);
    const active = (viz as any).activeViz;

    active.handleCanvasClick({
      clientX: -100,
      clientY: -100,
    } as MouseEvent);

    expect(onEdgeSelect).toHaveBeenCalledWith(null);
  });

  it("draws user-selected anchor highlight even when anchor highlighting is disabled", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    const edge = {
      id: 7,
      src: { which: 0 },
      dest: { which: 1 },
      deleted: false,
    };
    viz.setData(
      {
        beats: [
          { which: 0, start: 0, duration: 1 },
          { which: 1, start: 1, duration: 1 },
        ],
        edges: [edge],
        lastBranchPoint: 0,
        anchorEdgeId: 7,
        userAnchorEdgeId: 7,
      } as any
    );
    const active = (viz as any).activeViz;
    const drawEdge = vi.spyOn(active, "drawEdge");

    active.drawBase();

    expect(drawEdge).toHaveBeenCalledWith(
      expect.anything(),
      edge,
      "#ff2d2d",
      1.8,
    );
  });

  it("does not draw an anchor highlight for a deleted anchor edge", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    const edge = {
      id: 7,
      src: { which: 0 },
      dest: { which: 1 },
      deleted: true,
    };
    viz.setAnchorHighlightEnabled(true);
    viz.setData(
      {
        beats: [
          { which: 0, start: 0, duration: 1 },
          { which: 1, start: 1, duration: 1 },
        ],
        edges: [edge],
        lastBranchPoint: 0,
        anchorEdgeId: 7,
        userAnchorEdgeId: null,
      } as any
    );
    const active = (viz as any).activeViz;
    const drawEdge = vi.spyOn(active, "drawEdge");

    active.drawBase();

    expect(drawEdge).not.toHaveBeenCalled();
  });

  it("swaps visualization instances when active index changes", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    expect(canvases.length).toBe(2);
    const firstBase = canvases[0] as any;
    const firstOverlay = canvases[1] as any;

    viz.setActiveIndex(1);

    expect(firstBase.remove).toHaveBeenCalledTimes(1);
    expect(firstOverlay.remove).toHaveBeenCalledTimes(1);
    // Two from the first layout, plus base, overlay and tiles for classic.
    expect(canvases.length).toBe(5);
  });

  it("does not remount when active index is unchanged", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    const firstBase = canvases[0] as any;
    const firstOverlay = canvases[1] as any;

    viz.setActiveIndex(0);

    expect(firstBase.remove).not.toHaveBeenCalled();
    expect(firstOverlay.remove).not.toHaveBeenCalled();
    expect(canvases.length).toBe(2);
  });

  it("rehydrates stored state after switching visualizations", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);
    const edge = {
      id: 7,
      src: { which: 0 },
      dest: { which: 1 },
      deleted: false,
    };
    const data = {
      beats: [
        { which: 0, start: 0, duration: 1 },
        { which: 1, start: 1, duration: 1 },
      ],
      edges: [edge],
      lastBranchPoint: 0,
      anchorEdgeId: 7,
    };

    viz.setVisible(false);
    viz.setAnchorHighlightEnabled(true);
    viz.setSelectedEdge(edge as any);
    viz.setData(data as any);
    viz.update(1, true, 0);
    viz.setActiveIndex(1);

    const inner = viz as unknown as { activeViz: any };
    const active = inner.activeViz;
    expect(active).not.toBeNull();
    expect(active.data).toBe(data);
    expect(active.selectedEdge).toBe(edge);
    expect(active.currentIndex).toBe(1);
    expect(active.anchorHighlightEnabled).toBe(true);
    expect((active.baseCanvas as HTMLCanvasElement).style.display).toBe("none");
    expect((active.overlayCanvas as HTMLCanvasElement).style.display).toBe("none");
  });

  it("ignores invalid visualization indexes", () => {
    const container = createContainer();
    const viz = new JukeboxViz(container);

    viz.setActiveIndex(-1);
    viz.setActiveIndex(99);

    expect(canvases.length).toBe(2);
  });

  describe("upcoming jump glow", () => {
    let now = 1000;

    beforeEach(() => {
      now = 1000;
      vi.spyOn(performance, "now").mockImplementation(() => now);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function mountGlow() {
      const row = (data: { beats: unknown[] }) =>
        data.beats.map((_, i) => ({ x: 10 + 10 * i, y: 100 }));
      const viz = new JukeboxViz(createContainer(), { positioners: [row, row] });
      const beats = Array.from({ length: 20 }, (_, which) => ({
        which,
        start: which,
        duration: 1,
        neighbors: [] as unknown[],
      }));
      const upcoming = { id: 1, src: beats[10], dest: beats[2], deleted: false };
      const other = { id: 2, src: beats[10], dest: beats[5], deleted: false };
      const deleted = { id: 3, src: beats[15], dest: beats[3], deleted: true };
      const far = { id: 4, src: beats[19], dest: beats[1], deleted: false };
      beats[10].neighbors = [other, upcoming];
      beats[15].neighbors = [deleted];
      beats[19].neighbors = [far];
      viz.setData({
        beats,
        beatVisits: beats.map(() => 0),
        beatColors: [],
        edges: [upcoming, other, deleted, far],
      } as any);
      const active = (viz as any).activeViz;
      const drawEdge = vi.spyOn(active, "drawEdge");
      const setTimeoutSpy = vi.fn<(callback: () => void, ms: number) => number>(() => 1);
      (window as any).setTimeout = setTimeoutSpy;
      (window as any).clearTimeout = vi.fn();
      const litEdges = () => drawEdge.mock.calls.map((call) => call[1]);
      return { viz, active, beats, drawEdge, setTimeoutSpy, litEdges, upcoming, other };
    }

    it("eases the approach level from 0 at the reach to 1 at the jump", () => {
      expect(APPROACH_BEATS).toBe(12);
      expect(approachLevel(12)).toBe(0);
      expect(approachLevel(20)).toBe(0);
      expect(approachLevel(0)).toBe(1);
      expect(approachLevel(-1)).toBe(1);
      expect(approachLevel(6)).toBeCloseTo(0.25);
      let previous = -1;
      for (let beats = 12; beats >= 0; beats -= 0.5) {
        const level = approachLevel(beats);
        expect(level).toBeGreaterThanOrEqual(previous);
        previous = level;
      }
    });

    it("strokes only the upcoming edge in three widening layers as the playhead nears", () => {
      const { viz, drawEdge, litEdges, upcoming } = mountGlow();
      viz.update(6, false, null);
      viz.setUpcomingJump(10, 2);
      expect(litEdges()).toEqual([upcoming, upcoming, upcoming]);
      const level = approachLevel(4);
      const coreWidth = 1 + 2.5 * level;
      expect(drawEdge.mock.calls.map((call) => call[3])).toEqual([
        coreWidth * 4,
        coreWidth * 2,
        coreWidth,
      ]);
      expect(drawEdge.mock.calls[2][2]).toBe(
        `rgba(255, 212, 106, ${Math.sqrt(level)})`
      );
    });

    it("redraws only when the upcoming jump changes and restores the line cap", () => {
      const { viz, active, drawEdge, litEdges, upcoming } = mountGlow();
      viz.update(6, false, null);
      active.overlayCtx.lineCap = "square";
      viz.setUpcomingJump(10, 2);
      expect(litEdges()).toEqual([upcoming, upcoming, upcoming]);
      expect(active.overlayCtx.lineCap).toBe("square");
      drawEdge.mockClear();
      viz.setUpcomingJump(10, 2);
      expect(litEdges()).toEqual([]);
    });

    it("treats a zero-length beat as played through", () => {
      const { viz, beats, drawEdge, setTimeoutSpy } = mountGlow();
      beats[6].duration = 0;
      viz.update(6, false, null);
      viz.setUpcomingJump(10, 2);
      expect(drawEdge.mock.calls[2][3]).toBe(1 + 2.5 * approachLevel(3));
      expect(setTimeoutSpy).not.toHaveBeenCalled();
    });

    it("draws nothing with no upcoming jump, past the jump, out of reach or for a deleted edge", () => {
      const { viz, active, litEdges } = mountGlow();
      viz.update(6, false, null);
      viz.setUpcomingJump(null, null);
      active.drawOverlay();
      expect(litEdges()).toEqual([]);

      viz.setUpcomingJump(15, 3);
      expect(litEdges()).toEqual([]);

      viz.setUpcomingJump(10, 2);
      viz.update(11, false, null);
      active.drawEdge.mockClear();
      active.drawOverlay();
      expect(litEdges()).toEqual([]);

      viz.setUpcomingJump(19, 1);
      viz.update(0, false, null);
      active.drawEdge.mockClear();
      active.drawOverlay();
      expect(litEdges()).toEqual([]);
    });

    it("brightens through the beat by phase and stops redrawing at the beat end", () => {
      const { viz, drawEdge, setTimeoutSpy } = mountGlow();
      viz.update(8, false, null);
      viz.setUpcomingJump(10, 2);
      expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 50);
      const startWidth = drawEdge.mock.calls[2][3] as number;

      now += 500;
      drawEdge.mockClear();
      setTimeoutSpy.mockClear();
      (viz as any).activeViz.drawOverlay();
      expect(drawEdge.mock.calls[2][3]).toBeGreaterThan(startWidth);
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);

      now += 5000;
      setTimeoutSpy.mockClear();
      (viz as any).activeViz.drawOverlay();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
    });

    it("requests no redraw when nothing is lit, and one shared timer with the jump fade", () => {
      const { viz, setTimeoutSpy } = mountGlow();
      viz.update(6, false, null);
      expect(setTimeoutSpy).not.toHaveBeenCalled();

      viz.update(7, true, 2);
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
      const fadeDelay = setTimeoutSpy.mock.calls[0][1];
      expect(fadeDelay).toBeGreaterThan(50);

      setTimeoutSpy.mockClear();
      viz.setUpcomingJump(10, 2);
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
      expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 50);
    });

    it("clears on reset and carries over a layout switch", () => {
      const { viz, active, upcoming } = mountGlow();
      viz.update(6, false, null);
      viz.setUpcomingJump(10, 2);
      viz.reset();
      expect(active.upcomingJump).toBeNull();
      viz.setActiveIndex(1);
      expect((viz as any).activeViz.upcomingJump).toBeNull();
      viz.setActiveIndex(0);

      viz.update(6, false, null);
      viz.setUpcomingJump(10, 2);
      viz.setActiveIndex(1);
      const next = (viz as any).activeViz;
      expect(next).not.toBe(active);
      expect(next.upcomingJump).toEqual({ from: 10, to: 2 });
      const nextDrawEdge = vi.spyOn(next, "drawEdge");
      next.drawOverlay();
      expect(nextDrawEdge.mock.calls.map((call) => [call[0], call[1]])).toEqual([
        [next.overlayCtx, upcoming],
        [next.overlayCtx, upcoming],
        [next.overlayCtx, upcoming],
      ]);
      viz.setUpcomingJump(null, null);
      expect(next.upcomingJump).toBeNull();
    });
  });

  describe("custom anchor editing", () => {
    // Arc layout on a 300px canvas: beat i sits at x = 30 + 10 * i, y = 150.
    const beatX = (index: number) => 30 + 10 * index;

    function mountEditor() {
      const viz = new JukeboxViz(createContainer());
      viz.setData({
        beats: Array.from({ length: 25 }, (_, which) => ({
          which,
          start: which,
          duration: 1,
          neighbors: [],
          overlappingSegments: [],
        })),
        beatVisits: [],
        beatColors: [],
        edges: [],
        lastBranchPoint: -1,
        anchorEdgeId: null,
        userAnchorEdgeId: null,
      } as any);
      const onChange = vi.fn();
      const onCommit = vi.fn();
      viz.setOnAnchorEditChange(onChange);
      viz.setOnAnchorEditCommit(onCommit);
      viz.setAnchorEdit({ src: 20, dest: 5, active: "dest" });
      return { viz, active: (viz as any).activeViz, onChange, onCommit };
    }

    function pointer(x: number, pointerType = "mouse") {
      return { pointerId: 1, pointerType, clientX: x, clientY: 150, preventDefault: vi.fn() };
    }

    it("drags an end to the nearest beat and commits on release", () => {
      const { active, onChange, onCommit } = mountEditor();
      active.handlePointerDown(pointer(beatX(20)));
      active.handlePointerMove(pointer(beatX(22) + 3));
      active.handlePointerUp(pointer(beatX(22) + 3));
      expect(onChange).toHaveBeenLastCalledWith({ src: 22, dest: 5, active: "src" });
      expect(onCommit).toHaveBeenCalledWith({ src: 22, dest: 5, active: "src" });
    });

    it("stops a dragged end at the minimum gap", () => {
      const { active, onCommit } = mountEditor();
      active.handlePointerDown(pointer(beatX(20)));
      active.handlePointerMove(pointer(beatX(2)));
      active.handlePointerUp(pointer(beatX(2)));
      expect(onCommit).toHaveBeenCalledWith({ src: 9, dest: 5, active: "src" });
    });

    it("reverts the pair when the pointer is cancelled", () => {
      const { active, onChange, onCommit } = mountEditor();
      active.handlePointerDown(pointer(beatX(5), "touch"));
      active.handlePointerMove(pointer(beatX(0), "touch"));
      active.handlePointerCancel(pointer(beatX(0), "touch"));
      expect(onChange).toHaveBeenLastCalledWith({ src: 20, dest: 5, active: "dest" });
      expect(onCommit).not.toHaveBeenCalled();
    });

    it("ignores a press away from both handles", () => {
      const { active, onChange } = mountEditor();
      active.handlePointerDown(pointer(beatX(12)));
      expect(onChange).not.toHaveBeenCalled();
      expect(active.anchorDrag).toBeNull();
    });

    it("blocks page scroll only for a touch that starts on a handle", () => {
      const { active } = mountEditor();
      const onHandle = { touches: [{ clientX: beatX(20), clientY: 150 }], preventDefault: vi.fn() };
      const offHandle = { touches: [{ clientX: beatX(12), clientY: 150 }], preventDefault: vi.fn() };
      active.handleTouchStart(onHandle);
      active.handleTouchStart(offHandle);
      expect(onHandle.preventDefault).toHaveBeenCalled();
      expect(offHandle.preventDefault).not.toHaveBeenCalled();
    });

    it("ignores an echo of the pair it already shows", () => {
      const { viz, active } = mountEditor();
      const draw = vi.spyOn(active, "drawOverlay");
      viz.setAnchorEdit({ src: 20, dest: 5, active: "dest" });
      expect(draw).not.toHaveBeenCalled();
      viz.setAnchorEdit({ src: 21, dest: 5, active: "dest" });
      expect(draw).toHaveBeenCalledTimes(1);
    });

    it("suppresses click-to-seek while editing", () => {
      const { viz, active } = mountEditor();
      const onSelect = vi.fn();
      viz.setOnSelect(onSelect);
      active.handleCanvasClick({ clientX: beatX(12), clientY: 150 } as MouseEvent);
      expect(onSelect).not.toHaveBeenCalled();
    });

    it("reverts an unfinished drag on a layout switch and keeps editing", () => {
      const { viz, active, onChange } = mountEditor();
      active.handlePointerDown(pointer(beatX(20)));
      active.handlePointerMove(pointer(beatX(23)));
      viz.setActiveIndex(2);
      expect(onChange).toHaveBeenLastCalledWith({ src: 20, dest: 5, active: "dest" });
      expect((viz as any).activeViz.anchorEdit).toEqual({ src: 20, dest: 5, active: "dest" });
    });
  });
});
