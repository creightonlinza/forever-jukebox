import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VISUALIZATION_LABELS } from "../../constants";
import { useAppStore } from "../../store";
import { VizTop } from "./VizTop";

const h = vi.hoisted(() => ({
  setActiveVisualization: vi.fn(),
  setCanonizerFinish: vi.fn(),
  setPlayMode: vi.fn(),
  trackEvent: vi.fn(),
  getCount: vi.fn(() => 6),
}));

vi.mock("../../playback-ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../playback-ui")>()),
  setActiveVisualization: h.setActiveVisualization,
  setCanonizerFinish: h.setCanonizerFinish,
  setPlayMode: h.setPlayMode,
}));
vi.mock("../../analytics", () => ({
  trackEvent: h.trackEvent,
}));
vi.mock("../../runtime", () => ({
  getAppContext: vi.fn(() => ({ jukebox: { getCount: h.getCount } })),
}));

describe("VizTop", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    h.getCount.mockReturnValue(6);
    act(() => {
      useAppStore.setState({
        playMode: "jukebox",
        activeVizIndex: 1,
        audioLoaded: true,
        analysisLoaded: true,
        audioModePreparing: false,
      });
    });
  });

  afterEach(() => {
    cleanup();
    useAppStore.setState({ audioVisualizerEnabled: false });
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("toggles the spectrum from the equalizer button and persists it", async () => {
    localStorage.clear();
    act(() => {
      useAppStore.setState({ audioVisualizerEnabled: false });
    });
    render(<VizTop />);
    const toggle = document.getElementById("audio-visualizer-toggle")!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await userEvent.click(toggle);
    expect(useAppStore.getState().audioVisualizerEnabled).toBe(true);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(localStorage.getItem("fj-audio-visualizer-enabled")).toBe("1");
  });

  it("hides the spectrum toggle under prefers-reduced-motion", () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    render(<VizTop />);
    expect(document.getElementById("audio-visualizer-toggle")).toBeNull();
  });

  it("hides the spectrum toggle outside jukebox mode", () => {
    act(() => {
      useAppStore.setState({ playMode: "autocanonizer" });
    });
    render(<VizTop />);
    expect(document.getElementById("audio-visualizer-toggle")).toBeNull();
  });

  it("reports the visualization label, not the index, on switch", async () => {
    render(<VizTop />);
    await userEvent.selectOptions(document.getElementById("viz-select")!, "2");

    expect(h.trackEvent).toHaveBeenCalledWith("select_viz", { viz: "Galaxy" });
    expect(h.setActiveVisualization).toHaveBeenCalledWith(2);
  });

  it("falls back to the index for visualizations beyond the label list", async () => {
    const index = VISUALIZATION_LABELS.length;
    h.getCount.mockReturnValue(index + 2);
    render(<VizTop />);
    await userEvent.selectOptions(document.getElementById("viz-select")!, String(index));

    expect(h.trackEvent).toHaveBeenCalledWith("select_viz", { viz: String(index) });
  });

  it("does not report while the selector is disabled", async () => {
    act(() => {
      useAppStore.setState({ audioLoaded: false });
    });
    render(<VizTop />);
    const select = document.getElementById("viz-select") as HTMLSelectElement;

    expect(select.disabled).toBe(true);
    expect(h.trackEvent).not.toHaveBeenCalled();
  });
});
