import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "../context";
import { useAppStore } from "../store";

vi.mock("../cache", () => ({
  readCachedTrack: vi.fn(),
  updateCachedTrack: vi.fn(),
  touchCachedTrack: vi.fn(() => Promise.resolve()),
}));
vi.mock("./status-ui", () => ({
  closeInfo: vi.fn(),
  closeTuning: vi.fn(),
  syncVolumeUI: vi.fn(),
  updateListenTimeDisplay: vi.fn(),
  updateTrackInfo: vi.fn(),
  updateVizVisibility: vi.fn(),
}));
vi.mock("./instrumental", () => ({
  maybePrepareInstrumentalMode: vi.fn(),
}));
vi.mock("./swing", () => ({ maybePrepareSwingMode: vi.fn() }));
vi.mock("./transport", () => ({ stopPlayback: vi.fn() }));
vi.mock("./wubmachine", () => ({
  maybePrepareWubMachine: vi.fn(),
  resetWubMachine: vi.fn(),
  setWubMachineAnalysis: vi.fn(),
}));
vi.mock("../tuning", async (importActual) => ({
  ...(await importActual<typeof import("../tuning")>()),
  resetAudioModeToOff: vi.fn(),
  syncTuningParamsState: vi.fn(),
}));
vi.mock("../playlist", async (importActual) => ({
  ...(await importActual<typeof import("../playlist")>()),
  savePlaylist: vi.fn(),
}));
vi.mock("../api", async (importActual) => ({
  ...(await importActual<typeof import("../api")>()),
  fetchAnalysis: vi.fn(),
  fetchAudio: vi.fn(),
  fetchJobBySource: vi.fn(),
  startYoutubeAnalysis: vi.fn(),
}));
vi.mock("../ui", async (importActual) => ({
  ...(await importActual<typeof import("../ui")>()),
  showToast: vi.fn(),
}));

import {
  fetchAnalysis,
  fetchAudio,
  fetchJobBySource,
  startYoutubeAnalysis,
} from "../api";
import { showToast } from "../ui";
import { readCachedTrack } from "../cache";
import { maybePrepareInstrumentalMode } from "./instrumental";
import { maybePrepareSwingMode } from "./swing";
import { updateTrackInfo, updateVizVisibility } from "./status-ui";
import {
  loadQueuedTrack,
  loadTrackByJobId,
  pollAnalysis,
  tryLoadCachedAudio,
  type PlaybackDeps,
} from "./track-load";

const initialStoreState = useAppStore.getState();
const readCachedTrackMock = vi.mocked(readCachedTrack);

type TestAppContext = AppContext & {
  autocanonizer: NonNullable<AppContext["autocanonizer"]>;
};

function createContext() {
  const decodedBuffer = { duration: 12 } as AudioBuffer;
  const context = {
    player: {
      decode: vi.fn(async () => {}),
      getBuffer: vi.fn(() => decodedBuffer),
      getContext: vi.fn(() => "audio-context"),
    },
    autocanonizer: { setAudio: vi.fn() },
  } as unknown as TestAppContext;
  return { context, decodedBuffer };
}

describe("tryLoadCachedAudio", () => {
  beforeEach(() => {
    useAppStore.setState(initialStoreState, true);
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("loads cached audio on a hit and takes the fast path", async () => {
    const { context, decodedBuffer } = createContext();
    const audio = new ArrayBuffer(8);
    readCachedTrackMock.mockResolvedValue({ audio, jobId: "job-xyz" } as never);
    useAppStore.setState({
      audioLoaded: false,
      audioLoadInFlight: true,
      lastJobId: null,
    });

    const result = await tryLoadCachedAudio(context, "track-1");

    expect(result).toBe(true);
    expect(readCachedTrackMock).toHaveBeenCalledWith("track-1");
    expect(context.player.decode).toHaveBeenCalledWith(audio);
    // Restores the cached job id and marks the track loaded.
    expect(useAppStore.getState().lastJobId).toBe("job-xyz");
    expect(context.autocanonizer.setAudio).toHaveBeenCalledWith(
      decodedBuffer,
      "audio-context",
    );
    expect(useAppStore.getState().audioLoaded).toBe(true);
    expect(useAppStore.getState().audioLoadInFlight).toBe(false);
    // Swing prep runs on the cached buffer; viz/info refresh.
    expect(maybePrepareSwingMode).toHaveBeenCalledWith(context);
    expect(maybePrepareInstrumentalMode).toHaveBeenCalledWith(context);
    expect(updateVizVisibility).toHaveBeenCalled();
    expect(updateTrackInfo).toHaveBeenCalledWith(context);
  });

  it("falls back to lastJobId=null when the cache entry has no job id", async () => {
    const { context } = createContext();
    readCachedTrackMock.mockResolvedValue({
      audio: new ArrayBuffer(4),
    } as never);
    useAppStore.setState({ lastJobId: "stale" });

    await tryLoadCachedAudio(context, "track-1");

    expect(useAppStore.getState().lastJobId).toBeNull();
  });

  it("returns false on a cache miss without touching the player", async () => {
    const { context } = createContext();
    readCachedTrackMock.mockResolvedValue(null as never);

    const result = await tryLoadCachedAudio(context, "track-1");

    expect(result).toBe(false);
    expect(context.player.decode).not.toHaveBeenCalled();
    expect(useAppStore.getState().audioLoaded).toBe(false);
  });

  it("returns false when the entry exists but has no audio", async () => {
    const { context } = createContext();
    readCachedTrackMock.mockResolvedValue({ jobId: "job" } as never);

    const result = await tryLoadCachedAudio(context, "track-1");

    expect(result).toBe(false);
    expect(context.player.decode).not.toHaveBeenCalled();
  });

  it("returns false and swallows when the cache read throws", async () => {
    const { context } = createContext();
    readCachedTrackMock.mockRejectedValue(new Error("idb failure"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await tryLoadCachedAudio(context, "track-1");

    expect(result).toBe(false);
    expect(useAppStore.getState().audioLoaded).toBe(false);
    warn.mockRestore();
  });
});

// Every property is a no-op function that returns another stub.
function deepStub(): never {
  const stub: object = new Proxy(() => stub, {
    get: (_target, key) => (key === "then" ? undefined : stub),
  });
  return stub as never;
}

describe("loadTrackByJobId", () => {
  const jobId = "5efa4421f5924eee8aac43d997e9aa5a";

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true);
    vi.clearAllMocks();
    readCachedTrackMock.mockResolvedValue(null as never);
  });

  it("reports a missing job when the API has no such job", async () => {
    vi.mocked(fetchAnalysis).mockResolvedValue(null);
    const onJobMissing = vi.fn();

    const loaded = await loadTrackByJobId(deepStub(), deepStub() as PlaybackDeps, jobId, {
      onJobMissing,
    });

    expect(loaded).toBe(false);
    expect(onJobMissing).toHaveBeenCalledOnce();
  });

  it("does not report a missing job when the request fails otherwise", async () => {
    vi.mocked(fetchAnalysis).mockRejectedValue(new Error("Request failed (500)"));
    const onJobMissing = vi.fn();

    const loaded = await loadTrackByJobId(deepStub(), deepStub() as PlaybackDeps, jobId, {
      onJobMissing,
    });

    expect(loaded).toBe(false);
    expect(onJobMissing).not.toHaveBeenCalled();
  });
});

describe("playlist entries queued from search", () => {
  const jobId = "5efa4421f5924eee8aac43d997e9aa5a";
  const queued = {
    id: "yt-new",
    sourceType: "youtube" as const,
    title: "Spotify Song",
    artist: "Spotify Artist",
    duration: 200,
    queued: true as const,
  };
  const other = { id: "job-other", sourceType: "youtube" as const, title: "Other", artist: "", duration: null };

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true);
    vi.clearAllMocks();
    readCachedTrackMock.mockResolvedValue(null as never);
    vi.mocked(fetchJobBySource).mockResolvedValue(null);
    // Ends the poll loop on its first read.
    vi.mocked(fetchAnalysis).mockResolvedValue({ id: jobId, status: "failed", error: "Video unavailable" } as never);
    useAppStore.setState({ playlist: { tracks: [other, queued], currentIndex: 1 } });
  });

  it("creates the job with the spotify title and stores its id in the entry", async () => {
    vi.mocked(startYoutubeAnalysis).mockResolvedValue({
      id: jobId,
      status: "downloading",
      source_provider: "youtube",
    } as never);

    const loaded = await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    expect(loaded).toBe(true);
    expect(fetchJobBySource).toHaveBeenCalledWith("youtube", "yt-new");
    expect(startYoutubeAnalysis).toHaveBeenCalledWith({
      youtube_id: "yt-new",
      title: "Spotify Song",
      artist: "Spotify Artist",
    });
    const { playlist } = useAppStore.getState();
    expect(playlist.currentIndex).toBe(1);
    expect(playlist.tracks.map((track) => track.id)).toEqual(["job-other", jobId]);
    expect(playlist.tracks[1].title).toBe("Spotify Song");
    expect(playlist.tracks[1].queued).toBeUndefined();
    expect(fetchAnalysis).toHaveBeenCalledWith(jobId, expect.anything());
  });

  it("uses the existing job without creating one", async () => {
    vi.mocked(fetchJobBySource).mockResolvedValue({ id: jobId, status: "downloading" } as never);

    await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    expect(startYoutubeAnalysis).not.toHaveBeenCalled();
  });

  it("leaves the URL alone when the user left the Listen tab during the lookup", async () => {
    const navigateToTrackWithState = vi.fn();
    useAppStore.setState({ navigateToTrackWithState });
    vi.mocked(fetchJobBySource).mockImplementation(async () => {
      useAppStore.setState({ activeTabId: "search" });
      return { id: jobId, status: "downloading", source_provider: "youtube" } as never;
    });

    await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    expect(navigateToTrackWithState).not.toHaveBeenCalled();
    expect(useAppStore.getState().lastJobId).toBe(jobId);
  });

  it("takes the tuning of a favorite saved for the job", async () => {
    vi.mocked(fetchJobBySource).mockResolvedValue({ id: jobId, status: "downloading" } as never);
    useAppStore.setState({
      favorites: [
        { uniqueSongId: jobId, title: "", artist: "", duration: null, sourceType: "youtube", tuningParams: "jb=1" },
      ],
    });

    await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    const { playlist, tuningParams } = useAppStore.getState();
    expect(tuningParams).toBe("jb=1");
    expect(playlist.tracks[1].tuningParams).toBe("jb=1");
  });

  it("stores the id of a job that already exists for the video", async () => {
    vi.mocked(fetchJobBySource).mockResolvedValue({
      id: jobId,
      status: "downloading",
      source_provider: "youtube",
    } as never);

    await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    expect(startYoutubeAnalysis).not.toHaveBeenCalled();
    const { playlist } = useAppStore.getState();
    expect(playlist.tracks[1].id).toBe(jobId);
    expect(playlist.tracks[1].queued).toBeUndefined();
  });

  it("keeps the entry queued when its job already failed", async () => {
    vi.mocked(fetchJobBySource).mockResolvedValue({
      id: jobId,
      status: "failed",
      error: "Video unavailable",
    } as never);

    const loaded = await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    expect(loaded).toBe(false);
    expect(useAppStore.getState().playlist.tracks[1]).toEqual(queued);
  });

  it("fails the load and keeps the entry when the job cannot be created", async () => {
    vi.mocked(startYoutubeAnalysis).mockRejectedValue(new Error("YouTube is unavailable"));

    const loaded = await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    expect(loaded).toBe(false);
    expect(useAppStore.getState().playlist.tracks[1].id).toBe("yt-new");
    expect(useAppStore.getState().analysisStatusText()).toContain("YouTube is unavailable");
  });

  it("merges the entry with a playlist entry for the same job", async () => {
    useAppStore.setState({
      playMode: "autocanonizer",
      playlist: {
        tracks: [{ ...other, id: jobId, tuningParams: "jb=1", playMode: "autocanonizer" as const }, queued],
        currentIndex: 1,
      },
    });
    vi.mocked(startYoutubeAnalysis).mockResolvedValue({ id: jobId, status: "downloading" } as never);

    await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    const { playlist } = useAppStore.getState();
    expect(playlist.tracks.map((track) => track.id)).toEqual([jobId]);
    expect(playlist.currentIndex).toBe(0);
    expect(playlist.tracks[0].tuningParams).toBe("jb=1");
    expect(playlist.tracks[0].playMode).toBe("autocanonizer");
    expect(useAppStore.getState().tuningParams).toBe("jb=1");
  });

  it("plays a merged jukebox entry with its stored tuning", async () => {
    useAppStore.setState({
      playlist: { tracks: [{ ...other, id: jobId, tuningParams: "jb=1" }, queued], currentIndex: 1 },
    });
    vi.mocked(startYoutubeAnalysis).mockResolvedValue({ id: jobId, status: "downloading" } as never);

    await loadQueuedTrack(deepStub(), deepStub() as PlaybackDeps, queued);

    expect(useAppStore.getState().playlist.tracks[0].tuningParams).toBe("jb=1");
    expect(useAppStore.getState().tuningParams).toBe("jb=1");
  });
});

describe("replacing the active playlist entry", () => {
  const jobId = "5efa4421f5924eee8aac43d997e9aa5a";
  const a = { id: "job-a", sourceType: "youtube" as const, title: "Song A", artist: "", duration: null };
  const b = { id: "job-b", sourceType: "youtube" as const, title: "Song B", artist: "", duration: null };

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true);
    vi.clearAllMocks();
    readCachedTrackMock.mockResolvedValue(null as never);
    vi.mocked(fetchAnalysis).mockResolvedValue(null);
  });

  it("names the replaced track in a playlist of two or more", async () => {
    useAppStore.setState({ playlist: { tracks: [a, b], currentIndex: 0 } });

    await loadTrackByJobId(deepStub(), deepStub() as PlaybackDeps, jobId);

    expect(useAppStore.getState().playlist.tracks.map((track) => track.id)).toEqual([jobId, "job-b"]);
    expect(showToast).toHaveBeenCalledWith("Replaced Song A in playlist", { icon: "swap_horiz" });
  });

  it("stays quiet for a single-track playlist", async () => {
    useAppStore.setState({ playlist: { tracks: [a], currentIndex: 0 } });

    await loadTrackByJobId(deepStub(), deepStub() as PlaybackDeps, jobId);

    expect(showToast).not.toHaveBeenCalled();
  });
});

describe("job deep links into a saved playlist", () => {
  const jobA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const jobB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const entry = (id: string) => ({
    id,
    sourceType: "youtube" as const,
    title: id,
    artist: "",
    duration: null,
  });

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true);
    vi.clearAllMocks();
    readCachedTrackMock.mockResolvedValue(null as never);
    vi.mocked(fetchAnalysis).mockResolvedValue(null);
  });

  it("activates the matching youtube-sourced entry in place", async () => {
    useAppStore.setState({
      playlist: { tracks: [entry(jobA), entry(jobB)], currentIndex: -1, resumeIndex: 0 },
    });

    await loadTrackByJobId(deepStub(), deepStub() as PlaybackDeps, jobA, {
      preservePlaylist: true,
    });

    const { playlist } = useAppStore.getState();
    expect(playlist.tracks.map((track) => track.id)).toEqual([jobA, jobB]);
    expect(playlist.currentIndex).toBe(0);
  });
});

describe("audio decode failure loop guards", () => {
  const jobId = "86448fa8f67e463e9c337c0a22ba198f";
  const completeResponse = {
    id: jobId,
    status: "complete",
    progress: 100,
    result: {
      sections: [],
      bars: [],
      beats: [],
      tatums: [],
      segments: [],
      track: { title: "Waters of Nazareth", artist: "Justice", duration: 265 },
    },
  };

  function createContextWithDecode(decode: ReturnType<typeof vi.fn>): AppContext {
    const base = deepStub() as Record<string, unknown>;
    const player = {
      decode,
      getBuffer: vi.fn(() => null),
      getContext: vi.fn(() => null),
    };
    return new Proxy(
      { player },
      {
        get(target, prop) {
          if (prop in target) {
            return target[prop as keyof typeof target];
          }
          return base[prop as string];
        },
      },
    ) as unknown as AppContext;
  }

  beforeEach(() => {
    useAppStore.setState(initialStoreState, true);
    vi.clearAllMocks();
    readCachedTrackMock.mockResolvedValue(null as never);
  });

  it("stops immediately instead of polling forever when audio decoding fails on load", async () => {
    const decodeError = new Error("Unable to decode audio data");
    const context = createContextWithDecode(vi.fn().mockRejectedValue(decodeError));
    vi.mocked(fetchAnalysis).mockResolvedValue(completeResponse as never);
    vi.mocked(fetchAudio).mockResolvedValue(new ArrayBuffer(16));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const loaded = await loadTrackByJobId(context, deepStub() as PlaybackDeps, jobId);

    expect(loaded).toBe(false);
    // Analysis and audio are fetched once; no infinite pollAnalysis loop starts.
    expect(fetchAnalysis).toHaveBeenCalledTimes(1);
    expect(fetchAudio).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().analysisStatusText()).toContain(
      "Unable to decode audio data",
    );
    warn.mockRestore();
  });

  it("exits pollAnalysis immediately when a completed track fails to decode", async () => {
    const decodeError = new Error("Unable to decode audio data");
    const context = createContextWithDecode(vi.fn().mockRejectedValue(decodeError));
    vi.mocked(fetchAnalysis).mockResolvedValue(completeResponse as never);
    vi.mocked(fetchAudio).mockResolvedValue(new ArrayBuffer(16));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await pollAnalysis(context, deepStub() as PlaybackDeps, jobId);

    expect(fetchAnalysis).toHaveBeenCalledTimes(1);
    expect(fetchAudio).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().analysisPollInFlight).toBe(false);
    expect(useAppStore.getState().analysisStatusText()).toContain(
      "Unable to decode audio data",
    );
    warn.mockRestore();
  });

  it("exits pollAnalysis when audio fails to decode during analysis", async () => {
    const decodeError = new Error("Unable to decode audio data");
    const context = createContextWithDecode(vi.fn().mockRejectedValue(decodeError));
    vi.mocked(fetchAnalysis).mockResolvedValue({
      id: jobId,
      status: "processing",
      progress: 50,
    } as never);
    vi.mocked(fetchAudio).mockResolvedValue(new ArrayBuffer(16));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await pollAnalysis(context, deepStub() as PlaybackDeps, jobId);

    expect(fetchAnalysis).toHaveBeenCalledTimes(1);
    expect(fetchAudio).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().analysisStatusText()).toContain(
      "Unable to decode audio data",
    );
    warn.mockRestore();
  });

  it("caps transient audio fetch retries once analysis is complete", async () => {
    vi.useFakeTimers();
    const hadWindow = "window" in globalThis;
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = globalThis;
    const context = createContextWithDecode(vi.fn());
    vi.mocked(fetchAnalysis).mockResolvedValue(completeResponse as never);
    vi.mocked(fetchAudio).mockRejectedValue(new Error("Audio missing (404)"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const pollPromise = pollAnalysis(context, deepStub() as PlaybackDeps, jobId);
      await vi.runAllTimersAsync();
      await pollPromise;

      expect(fetchAudio).toHaveBeenCalledTimes(3);
      expect(useAppStore.getState().analysisPollInFlight).toBe(false);
      expect(useAppStore.getState().analysisStatusText()).toContain(
        "Audio missing (404)",
      );
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
      if (hadWindow) {
        (globalThis as { window?: unknown }).window = prevWindow;
      } else {
        delete (globalThis as { window?: unknown }).window;
      }
    }
  });
});
