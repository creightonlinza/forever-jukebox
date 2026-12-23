import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppRoot } from "./AppRoot";
import { useAppStore } from "../store";
import { tabFromPathname } from "../tabs";
import { handleWindowBlur } from "../playback-ui";
import { navigate } from "../history";
import { loadUrl } from "../__tests__/test-utils";

const h = vi.hoisted(() => ({
  attachViz: vi.fn(),
  handleRoute: vi.fn(),
  applyTheme: vi.fn(),
  jukebox: {
    getCount: vi.fn(() => 6),
    resizeActive: vi.fn(),
    resizeNow: vi.fn(),
    setSelectedEdge: vi.fn(),
  },
  autocanonizer: {
    resizeNow: vi.fn(),
  },
  engine: {
    setForceBranch: vi.fn(),
  },
  fetchTopSongs: vi.fn(async () => []),
  fetchTrendingSongs: vi.fn(async () => []),
  fetchRecentSongs: vi.fn(async () => []),
  getCachedAudioBytes: vi.fn(async () => 0),
  selectPlayMode: vi.fn(),
}));

vi.mock("../runtime", () => ({
  attachViz: h.attachViz,
  getAppContext: vi.fn(() => ({
    jukebox: h.jukebox,
    autocanonizer: h.autocanonizer,
    engine: h.engine,
  })),
  getAttachedAppContext: vi.fn(() => ({
    jukebox: h.jukebox,
    autocanonizer: h.autocanonizer,
    engine: h.engine,
  })),
  getVizPanel: vi.fn(() => null),
  handleRoute: h.handleRoute,
}));

vi.mock("../theme", () => ({
  applyTheme: h.applyTheme,
}));

vi.mock("../playback-ui", () => ({
  handleKeydown: vi.fn(),
  handleKeyup: vi.fn(),
  handleWindowBlur: vi.fn(),
  selectPlayMode: h.selectPlayMode,
}));

vi.mock("../api", () => ({
  fetchTopSongs: h.fetchTopSongs,
  fetchTrendingSongs: h.fetchTrendingSongs,
  fetchRecentSongs: h.fetchRecentSongs,
}));

vi.mock("../cache", () => ({
  getCachedAudioBytes: h.getCachedAudioBytes,
  clearCachedAudio: vi.fn(async () => {}),
}));

const initialStoreState = useAppStore.getState();

function renderApp(initialPath = "/") {
  act(() => {
    useAppStore.getState().setActiveTab(tabFromPathname(initialPath));
  });
  loadUrl(initialPath);
  render(<AppRoot />);
}

describe("AppRoot tab lifecycle", () => {
  beforeEach(() => {
    act(() => {
      useAppStore.setState(initialStoreState, true);
      useAppStore.getState().resetTopSongsCache();
    });
    // A value no route produces, so title assertions prove the sync ran.
    document.title = "pre-sync";
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    document.body.className = "";
  });

  it("unmounts inactive regular tabs while keeping Listen mounted", async () => {
    renderApp("/");
    const listenPanel = document.querySelector('[data-tab-panel="play"]');
    const vizLayer = document.getElementById("viz-layer");

    expect(document.querySelector('[data-tab-panel="top"]')).not.toBeNull();
    expect(document.querySelector('[data-tab-panel="search"]')).toBeNull();
    expect(listenPanel?.classList.contains("hidden")).toBe(true);

    act(() => {
      useAppStore.getState().selectTab("search");
    });
    await waitFor(() => {
      expect(window.location.pathname).toBe("/search");
      expect(document.querySelector('[data-tab-panel="top"]')).toBeNull();
      expect(document.querySelector('[data-tab-panel="search"]')).not.toBeNull();
    });
    expect(document.querySelector('[data-tab-panel="play"]')).toBe(listenPanel);
    expect(document.getElementById("viz-layer")).toBe(vizLayer);

    act(() => {
      useAppStore.getState().selectTab("play");
    });
    await waitFor(() => {
      expect(window.location.pathname).toBe("/listen");
      expect(document.querySelector('[data-tab-panel="search"]')).toBeNull();
      expect(
        document
          .querySelector('[data-tab-panel="play"]')
          ?.classList.contains("hidden"),
      ).toBe(false);
    });
    expect(document.querySelector('[data-tab-panel="play"]')).toBe(listenPanel);
    expect(document.getElementById("viz-layer")).toBe(vizLayer);
  });

  it("releases pointer focus only on the Listen tab", () => {
    renderApp("/listen");
    const button = document.body.appendChild(document.createElement("button"));
    try {
      button.focus();
      fireEvent.click(button, { detail: 1 });
      expect(document.activeElement).toBe(document.body);

      button.focus();
      fireEvent.click(button, { detail: 0 });
      expect(document.activeElement).toBe(button);

      act(() => {
        useAppStore.getState().setActiveTab("top");
      });
      fireEvent.click(button, { detail: 1 });
      expect(document.activeElement).toBe(button);
    } finally {
      button.remove();
    }
  });

  it("syncs the browser title from route and track state", async () => {
    renderApp("/");
    await waitFor(() => {
      expect(document.title).toBe("Forever Jukebox");
    });

    act(() => {
      useAppStore.getState().selectTab("search");
    });
    await waitFor(() => {
      expect(document.title).toBe("Search | Forever Jukebox");
    });

    act(() => {
      useAppStore.getState().selectTab("play");
    });
    await waitFor(() => {
      expect(document.title).toBe("Listen | Forever Jukebox");
    });

    act(() => {
      useAppStore.setState({ trackTitle: "Song", trackArtist: "Artist" });
    });
    await waitFor(() => {
      expect(document.title).toBe("Song - Artist | Forever Jukebox");
    });

    act(() => {
      navigate("/whats-new");
    });
    await waitFor(() => {
      expect(document.title).toBe("What's New | Forever Jukebox");
    });
  });

  it("resets playback modifiers when the tab is hidden", () => {
    renderApp("/");

    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(handleWindowBlur).not.toHaveBeenCalled();

    Object.defineProperty(document, "hidden", {
      value: true,
      configurable: true,
    });
    try {
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
    } finally {
      Reflect.deleteProperty(document, "hidden");
    }
    expect(handleWindowBlur).toHaveBeenCalledTimes(1);
  });

  it("switches play mode from the header on any tab", async () => {
    renderApp("/");
    const select = document.querySelector<HTMLSelectElement>(
      ".hero #play-mode-select",
    )!;
    expect(select.value).toBe(useAppStore.getState().playMode);
    await userEvent.selectOptions(select, "autocanonizer");
    expect(h.selectPlayMode).toHaveBeenCalledWith("autocanonizer");
  });

  it("locks the header mode select while an audio mode prepares", () => {
    renderApp("/");
    const select = document.querySelector<HTMLSelectElement>(
      ".hero #play-mode-select",
    )!;
    expect(select.disabled).toBe(false);
    act(() => {
      useAppStore.setState({ audioModePreparing: true });
    });
    expect(select.disabled).toBe(true);
    act(() => {
      useAppStore.setState({ audioModePreparing: false });
    });
  });

  it("opens global settings from the header gear", async () => {
    renderApp("/");
    const button = document.getElementById("settings-open");
    expect(button?.getAttribute("aria-label")).toBe("Open settings");

    await userEvent.click(button!);

    expect(useAppStore.getState().settingsModalOpen).toBe(true);
    expect(document.getElementById("settings-modal")?.className).toBe(
      "modal open",
    );
  });
});
