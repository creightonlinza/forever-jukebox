import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "./context";
import type { PlaybackDeps } from "./playback";
import { emptyPlaylist } from "./playlist";
import { handleRouteChange } from "./routing";
import { useAppStore } from "./store";
import { setWindowUrl } from "./__tests__/test-utils";

vi.mock("./playback", () => ({
  loadTrackById: vi.fn(),
  loadTrackByJobId: vi.fn(),
  prepareCarriedAudioMode: vi.fn(),
}));

let playbackModule: typeof import("./playback");

function createContext(): AppContext {
  return {
    engine: {} as unknown as AppContext["engine"],
    player: {} as unknown as AppContext["player"],
    autocanonizer: {} as unknown as AppContext["autocanonizer"],
    wubmachine: {} as unknown as AppContext["wubmachine"],
    jukebox: { refresh: vi.fn() } as unknown as AppContext["jukebox"],
    cowbellOverlay: {} as unknown as AppContext["cowbellOverlay"],
    defaultConfig: {} as unknown as AppContext["defaultConfig"],
  };
}

function createDeps(): PlaybackDeps {
  return {};
}

const navigateToTabWithState = vi.fn();
const setActiveTab = vi.fn();

describe("routing", () => {
  beforeEach(async () => {
    setWindowUrl("http://localhost/");
    playbackModule = await import("./playback");
    vi.clearAllMocks();
    useAppStore.setState({
      navigateToTabWithState,
      setActiveTab,
      lastTrackId: null,
      tuningParams: null,
      analysisPollInFlight: false,
      loadingStep: null,
    });
  });

  it("sends a listen link without a job id to Top", async () => {
    for (const trackId of ["abc123def45", "soundcloud:user/track"]) {
      vi.clearAllMocks();
      setWindowUrl(`http://localhost/listen/${trackId}`);
      await handleRouteChange(createContext(), createDeps(), `/listen/${trackId}`);
      expect(playbackModule.loadTrackById).not.toHaveBeenCalled();
      expect(navigateToTabWithState).toHaveBeenCalledWith("top", { replace: true });
    }
  });

  it("loads job id from /listen", async () => {
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    setWindowUrl(`http://localhost/listen/${jobId}`);
    const context = createContext();
    const deps = createDeps();
    await handleRouteChange(context, deps, `/listen/${jobId}`);
    expect(playbackModule.loadTrackById).toHaveBeenCalledWith(
      context,
      deps,
      jobId,
      { preservePlaylist: true, preserveUrlTuning: false },
    );
  });

  it("keeps the tuning params of a job listen link", async () => {
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    setWindowUrl(`http://localhost/listen/${jobId}?jb=1`);
    useAppStore.setState({ tuningParams: "lg=1" });
    const context = createContext();
    const deps = createDeps();
    await handleRouteChange(context, deps, `/listen/${jobId}`);
    expect(useAppStore.getState().tuningParams).toBe("jb=1");
    expect(playbackModule.loadTrackById).toHaveBeenCalledWith(context, deps, jobId, {
      preservePlaylist: true,
      preserveUrlTuning: true,
    });
  });

  it("drops stale stored tuning for a job listen link without tuning", async () => {
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    setWindowUrl(`http://localhost/listen/${jobId}`);
    useAppStore.setState({ tuningParams: "lg=1" });
    await handleRouteChange(createContext(), createDeps(), `/listen/${jobId}`);
    expect(useAppStore.getState().tuningParams).toBeNull();
  });

  describe("a mode-only listen link", () => {
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    const entry = { id: jobId, sourceType: "youtube" as const, title: "", artist: "", duration: null };
    const saved = { uniqueSongId: jobId, sourceType: "youtube" as const, title: "", artist: "", duration: null, tuningParams: "jb=1" };

    async function openLink() {
      setWindowUrl(`http://localhost/listen/${jobId}?mode=autocanonizer`);
      useAppStore.setState({ playMode: "autocanonizer" });
      await handleRouteChange(createContext(), createDeps(), `/listen/${jobId}`);
      return useAppStore.getState().tuningParams;
    }

    afterEach(() => {
      useAppStore.setState({ playMode: "jukebox", playlist: emptyPlaylist(), favorites: [] });
    });

    it("keeps the tuning of the track's playlist entry", async () => {
      useAppStore.setState({
        playlist: { tracks: [{ ...entry, tuningParams: "thresh=50" }], currentIndex: -1 },
        favorites: [saved],
      });
      expect(await openLink()).toBe("thresh=50");
      expect(vi.mocked(playbackModule.loadTrackById).mock.calls[0][3]).toEqual({
        preservePlaylist: true,
        preserveUrlTuning: true,
      });
    });

    it("keeps a playlist entry's reset to the default tuning", async () => {
      useAppStore.setState({
        playlist: { tracks: [entry], currentIndex: -1 },
        favorites: [saved],
      });
      expect(await openLink()).toBeNull();
    });

    it("falls back to the tuning of the track's favorite", async () => {
      useAppStore.setState({ favorites: [saved] });
      expect(await openLink()).toBe("jb=1");
    });
  });

  it("loads the same job again after its load failed", async () => {
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    setWindowUrl(`http://localhost/listen/${jobId}`);
    useAppStore.setState({ lastTrackId: jobId });
    await handleRouteChange(createContext(), createDeps(), `/listen/${jobId}`);
    expect(playbackModule.loadTrackById).toHaveBeenCalledTimes(1);
  });

  it("keeps a job's load running while its analysis is polled", async () => {
    const jobId = "a3f3c0dc73c6476c9db95c227f9206f2";
    setWindowUrl(`http://localhost/listen/${jobId}`);
    useAppStore.setState({ lastTrackId: jobId, analysisPollInFlight: true });
    await handleRouteChange(createContext(), createDeps(), `/listen/${jobId}`);
    expect(playbackModule.loadTrackById).not.toHaveBeenCalled();
    expect(playbackModule.prepareCarriedAudioMode).toHaveBeenCalledTimes(1);
    expect(navigateToTabWithState).toHaveBeenCalledWith("play", {
      replace: true,
      trackId: jobId,
    });
  });

  it("keeps a bare /listen on Listen while a track without a job is in context", async () => {
    useAppStore.setState({ lastTrackId: "dQw4w9WgXcQ", lastJobId: null });
    await handleRouteChange(createContext(), createDeps(), "/listen");
    expect(navigateToTabWithState).toHaveBeenCalledWith("play", { replace: true });
    expect(playbackModule.loadTrackById).not.toHaveBeenCalled();

    vi.clearAllMocks();
    useAppStore.setState({ lastTrackId: null });
    await handleRouteChange(createContext(), createDeps(), "/listen");
    expect(navigateToTabWithState).toHaveBeenCalledWith("top", { replace: true });
  });

  it("routes to search tab", async () => {
    const context = createContext();
    const deps = createDeps();
    await handleRouteChange(context, deps, "/search");
    expect(navigateToTabWithState).toHaveBeenCalledWith("search", { replace: true });
  });

  it("routes /faq to FAQ tab without rewriting path", async () => {
    const context = createContext();
    const deps = createDeps();
    await handleRouteChange(context, deps, "/faq");
    expect(setActiveTab).toHaveBeenCalledWith("faq");
    expect(navigateToTabWithState).not.toHaveBeenCalledWith("faq", { replace: true });
  });

  it("routes /whats-new to FAQ tab without rewriting path", async () => {
    const context = createContext();
    const deps = createDeps();
    await handleRouteChange(context, deps, "/whats-new");
    expect(setActiveTab).toHaveBeenCalledWith("faq");
    expect(navigateToTabWithState).not.toHaveBeenCalledWith("faq", { replace: true });
  });
});
