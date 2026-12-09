import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { useAppStore } from "../../store";
import { AudioVisualizer, barCountForWidth, buildBarBinRanges } from "./AudioVisualizer";

const h = vi.hoisted(() => ({
  acquireAnalyser: vi.fn(),
  release: vi.fn(),
  getByteFrequencyData: vi.fn(),
}));

vi.mock("@forever-jukebox/shared/audio/analysisTap", () => ({
  acquireAnalyser: h.acquireAnalyser,
}));

vi.mock("../../runtime", () => ({
  getAppContext: vi.fn(() => ({
    player: { getContext: () => ({ sampleRate: 48000 }) },
  })),
}));

describe("buildBarBinRanges", () => {
  it("returns one non-overlapping, ascending range per bar within bounds", () => {
    const ranges = buildBarBinRanges(40, 1024, 48000);
    expect(ranges).toHaveLength(40);
    for (let i = 0; i < ranges.length; i += 1) {
      const [start, end] = ranges[i];
      expect(start).toBeLessThanOrEqual(end);
      expect(end).toBeLessThan(1024);
      if (i > 0) {
        expect(start).toBeGreaterThan(ranges[i - 1][1]);
      }
    }
  });

  it("gives higher bars wider bin spans on the log scale", () => {
    const ranges = buildBarBinRanges(40, 1024, 48000);
    const lowSpan = ranges[1][1] - ranges[1][0];
    const highSpan = ranges[38][1] - ranges[38][0];
    expect(highSpan).toBeGreaterThan(lowSpan);
  });

});

describe("barCountForWidth", () => {
  it("gives one bar per 16 px within 24 to 64 bars", () => {
    expect(barCountForWidth(375)).toBe(24);
    expect(barCountForWidth(800)).toBe(50);
    expect(barCountForWidth(1920)).toBe(64);
  });
});

describe("AudioVisualizer", () => {
  let hidden = false;

  const setHidden = (value: boolean) => {
    hidden = value;
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  };

  beforeEach(() => {
    vi.clearAllMocks();
    hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    h.acquireAnalyser.mockImplementation(() => ({
      analyser: {
        frequencyBinCount: 1024,
        smoothingTimeConstant: 0.8,
        getByteFrequencyData: h.getByteFrequencyData,
      },
      release: h.release,
    }));
    act(() => {
      useAppStore.setState({
        activeTabId: "play",
        audioLoaded: true,
        analysisLoaded: true,
        audioModePreparing: false,
        loadingShown: false,
        isFullscreen: false,
        isRunning: true,
        playMode: "jukebox",
        audioVisualizerEnabled: false,
      });
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does not mount or acquire the analyser while disabled", () => {
    const { container } = render(<AudioVisualizer visible />);
    expect(container.querySelector("canvas")).toBeNull();
    expect(h.acquireAnalyser).not.toHaveBeenCalled();
  });

  it("acquires on mount and releases when disabled or the tab changes", () => {
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true });
    });
    const { container } = render(<AudioVisualizer visible />);
    expect(container.querySelector("canvas#audio-visualizer")).not.toBeNull();
    expect(h.acquireAnalyser).toHaveBeenCalledTimes(1);
    act(() => {
      useAppStore.setState({ activeTabId: "search" });
    });
    expect(container.querySelector("canvas")).toBeNull();
    expect(h.release).toHaveBeenCalledTimes(1);
    act(() => {
      useAppStore.setState({ activeTabId: "play" });
    });
    expect(h.acquireAnalyser).toHaveBeenCalledTimes(2);
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: false });
    });
    expect(h.release).toHaveBeenCalledTimes(2);
  });

  it("stays mounted in viz fullscreen", () => {
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true });
    });
    const { container } = render(<AudioVisualizer visible />);
    act(() => {
      useAppStore.setState({ isFullscreen: true });
    });
    expect(container.querySelector("canvas#audio-visualizer")).not.toBeNull();
    expect(h.acquireAnalyser).toHaveBeenCalledTimes(1);
    expect(h.release).not.toHaveBeenCalled();
  });

  it("reads the analyser into one reused buffer each frame", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn((callback: FrameRequestCallback) => {
        frames.push(callback);
        return frames.length;
      }),
    );
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true });
    });
    render(<AudioVisualizer visible />);
    frames[0](0);
    frames[1](16);
    frames[2](33);
    // The 16 ms frame is skipped by the 30 fps cap.
    expect(h.getByteFrequencyData).toHaveBeenCalledTimes(2);
    const [first] = h.getByteFrequencyData.mock.calls[0];
    const [second] = h.getByteFrequencyData.mock.calls[1];
    expect(first).toBeInstanceOf(Uint8Array);
    expect(first.length).toBe(1024);
    expect(second).toBe(first);
  });

  it("mounts only in jukebox mode", () => {
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true, playMode: "autocanonizer" });
    });
    const { container } = render(<AudioVisualizer visible />);
    expect(container.querySelector("canvas")).toBeNull();
    act(() => {
      useAppStore.setState({ playMode: "jukebox" });
    });
    expect(h.acquireAnalyser).toHaveBeenCalledTimes(1);
    act(() => {
      useAppStore.setState({ playMode: "wubmachine" });
    });
    expect(h.release).toHaveBeenCalledTimes(1);
  });

  it("releases half a second after pause and keeps the canvas mounted", () => {
    vi.useFakeTimers();
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true });
    });
    const { container } = render(<AudioVisualizer visible />);
    act(() => {
      useAppStore.setState({ isRunning: false });
    });
    expect(h.release).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    vi.useRealTimers();
    expect(h.release).toHaveBeenCalledTimes(1);
    expect(cancelAnimationFrame).toHaveBeenCalled();
    expect(container.querySelector("canvas#audio-visualizer")).not.toBeNull();
    act(() => {
      useAppStore.setState({ isRunning: true });
    });
    expect(h.acquireAnalyser).toHaveBeenCalledTimes(2);
  });

  it("does not mount while the viz is hidden", () => {
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true });
    });
    const { container } = render(<AudioVisualizer visible={false} />);
    expect(container.querySelector("canvas")).toBeNull();
    expect(h.acquireAnalyser).not.toHaveBeenCalled();
  });

  it("does not mount under prefers-reduced-motion", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true });
    });
    const { container } = render(<AudioVisualizer visible />);
    expect(container.querySelector("canvas")).toBeNull();
    expect(h.acquireAnalyser).not.toHaveBeenCalled();
  });

  it("releases while the document is hidden and reacquires when visible", () => {
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: true });
    });
    render(<AudioVisualizer visible />);
    expect(h.acquireAnalyser).toHaveBeenCalledTimes(1);
    setHidden(true);
    expect(h.release).toHaveBeenCalledTimes(1);
    expect(cancelAnimationFrame).toHaveBeenCalled();
    setHidden(false);
    expect(h.acquireAnalyser).toHaveBeenCalledTimes(2);
  });
});
