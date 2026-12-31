import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchFavoritesSync, updateFavoritesSync } from "./api";
import type { AppContext } from "./context";
import {
  clearFavoritesSyncCode,
  configureMaxFavorites,
  type FavoriteTrack,
} from "./favorites";
import { loadTrackByJobId, type PlaybackDeps } from "./playback";
import { setAppRuntime, setPlaybackDeps } from "./runtime";
import { useAppStore } from "./store";
import {
  combineSyncCode,
  connectSyncCode,
  previewSyncCode,
  refreshFavoritesFromSync,
  resetFavoritesActionsForTest,
  selectFavorite,
  stopFavoritesSync,
  toggleFavorite,
  updateFavorites,
} from "./favorites-actions";
import { DEFAULT_JUKEBOX_CONFIG } from "@forever-jukebox/shared";
import { syncTuningParamsState } from "./tuning";

vi.mock("./ui", () => ({ showToast: vi.fn() }));
// Keep the real canonicalizer (the drift check depends on it); stub only the
// engine-touching pieces.
vi.mock("./tuning", async (importActual) => ({
  ...(await importActual<typeof import("./tuning")>()),
  syncTuningParamsState: vi.fn(() => null),
}));
vi.mock("./api", () => ({
  fetchFavoritesSync: vi.fn(async () => []),
  createFavoritesSync: vi.fn(async () => ({})),
  updateFavoritesSync: vi.fn(async () => ({})),
}));
vi.mock("./playback", () => ({
  loadTrackByJobId: vi.fn(async () => true),
}));
vi.mock("./playback-ui", () => ({ setPlayMode: vi.fn() }));
vi.mock("./favorites", async (importActual) => ({
  ...(await importActual<typeof import("./favorites")>()),
  saveFavorites: vi.fn(),
  saveFavoritesSyncCode: vi.fn(),
  clearFavoritesSyncCode: vi.fn(),
}));

type FakeElement = {
  className: string;
  textContent: string;
  innerHTML: string;
  title: string;
  dataset: Record<string, string>;
  classList: {
    add: (token: string) => void;
    remove: (token: string) => void;
    toggle: (token: string, force?: boolean) => boolean;
    contains: (token: string) => boolean;
  };
  append: (...children: unknown[]) => void;
  setAttribute: (name: string, value: string) => void;
  addEventListener: (name: string, listener: EventListener) => void;
};

function createClassList() {
  const classes = new Set<string>();
  return {
    add: vi.fn((token: string) => {
      classes.add(token);
    }),
    remove: vi.fn((token: string) => {
      classes.delete(token);
    }),
    toggle: vi.fn((token: string, force?: boolean) => {
      const next = force ?? !classes.has(token);
      if (next) {
        classes.add(token);
      } else {
        classes.delete(token);
      }
      return next;
    }),
    contains: vi.fn((token: string) => classes.has(token)),
  };
}

function createFakeElement(): FakeElement {
  return {
    className: "",
    textContent: "",
    innerHTML: "",
    title: "",
    dataset: {},
    classList: createClassList(),
    append() {},
    setAttribute: vi.fn(),
    addEventListener: vi.fn(),
  };
}

const initialStoreState = useAppStore.getState();

function setupFavorites(favorites: FavoriteTrack[]) {
  const context = {
    defaultConfig: { ...DEFAULT_JUKEBOX_CONFIG },
  } as AppContext;
  setAppRuntime(context);
  useAppStore.setState(initialStoreState, true);
  useAppStore.setState({
    favorites,
    lastTrackId: "a3f3c0dc73c6476c9db95c227f9206f2",
    lastJobId: "a3f3c0dc73c6476c9db95c227f9206f2",
    lastSourceProvider: "youtube",
    trackTitle: "Song",
    trackArtist: "Artist",
    trackDurationSec: 123,
  });
}

function favorite(id: string): FavoriteTrack {
  return {
    uniqueSongId: id,
    title: id,
    artist: "",
    duration: null,
    sourceType: "youtube",
  };
}

async function flushMicrotasks(count = 5) {
  for (let idx = 0; idx < count; idx += 1) {
    await Promise.resolve();
  }
}

describe("favorites actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // clearAllMocks keeps implementations, so restore the factory default or a
    // per-test return value leaks into every test declared after it.
    vi.mocked(syncTuningParamsState).mockReturnValue(null);
    resetFavoritesActionsForTest();
    vi.stubGlobal("document", {
      createElement: vi.fn(() => createFakeElement()),
    });
    vi.stubGlobal("window", {
      location: { href: "http://localhost/" },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("merges queued deltas instead of dropping them while a sync is in flight", async () => {
    // Each update call returns a controllable promise so we can hold the
    // first sync "in flight" while further local edits queue up behind it.
    const resolvers: Array<(value: { favorites?: FavoriteTrack[] }) => void> =
      [];
    const updateCalls: FavoriteTrack[][] = [];
    vi.mocked(updateFavoritesSync).mockImplementation(
      (_code: string, favorites: FavoriteTrack[]) => {
        updateCalls.push(favorites);
        return new Promise<{ favorites?: FavoriteTrack[] }>((resolve) => {
          resolvers.push(resolve);
        });
      },
    );
    // Server is empty throughout; the merged local delta is what matters.
    vi.mocked(fetchFavoritesSync).mockResolvedValue([]);
    setupFavorites([]);
    useAppStore.setState({
      appConfig: { allow_favorites_sync: true } as never,
      favoritesSyncCode: "code",
      favorites: [],
    });

    const a = favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1");
    const b = favorite("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2");

    updateFavorites([a]); // starts sync #1 (adds A)
    await flushMicrotasks();
    updateFavorites([a, b]); // queue: add B
    updateFavorites([b]); // queue: remove A — must MERGE with add B

    expect(updateCalls).toHaveLength(1);

    // Resolve sync #1, echoing what it pushed; this flushes the queued delta.
    resolvers[0]({ favorites: updateCalls[0] });
    await flushMicrotasks();

    // The second sync must carry B (queued add survived the later remove-A);
    // pre-fix the third edit replaced the second and B was lost.
    expect(updateCalls).toHaveLength(2);
    const ids = updateCalls[1].map((item) => item.uniqueSongId);
    expect(ids).toContain(b.uniqueSongId);
    expect(ids).not.toContain(a.uniqueSongId);
  });

  function enableSync() {
    useAppStore.setState({
      appConfig: { allow_favorites_sync: true } as never,
      favoritesSyncCode: "code",
    });
  }

  it("stops syncing and keeps local favorites", () => {
    const a = favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1");
    setupFavorites([a]);
    enableSync();

    stopFavoritesSync();
    expect(useAppStore.getState().favoritesSyncCode).toBeNull();
    expect(clearFavoritesSyncCode).toHaveBeenCalledOnce();
    expect(useAppStore.getState().favorites).toEqual([a]);
  });

  it("drops queued edits when sync stops", async () => {
    const a = favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1");
    let finishSync = (_value: { favorites?: FavoriteTrack[] }) => {};
    vi.mocked(updateFavoritesSync).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSync = resolve;
        }),
    );
    vi.mocked(fetchFavoritesSync).mockResolvedValue([]);
    setupFavorites([]);
    enableSync();

    updateFavorites([a]);
    await flushMicrotasks();
    updateFavorites([]); // queued behind the running sync
    stopFavoritesSync();
    connectSyncCode({ code: "other", favorites: [a], localOnly: [], room: 0 });
    finishSync({ favorites: [a] });
    await flushMicrotasks();

    expect(updateFavoritesSync).toHaveBeenCalledOnce();
    expect(useAppStore.getState().favorites).toEqual([a]);
  });

  it("ignores a refresh that finishes after sync stops", async () => {
    const a = favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1");
    let finishFetch = (_items: FavoriteTrack[]) => {};
    vi.mocked(fetchFavoritesSync).mockReturnValueOnce(
      new Promise((resolve) => {
        finishFetch = resolve;
      }),
    );
    setupFavorites([a]);
    enableSync();

    const refresh = refreshFavoritesFromSync();
    stopFavoritesSync();
    finishFetch([]);
    await refresh;

    expect(useAppStore.getState().favorites).toEqual([a]);
  });

  describe("combining a sync code", () => {
    const shared = favorite("ccccccccccccccccccccccccccccccc3");
    const cloudOnly = favorite("fffffffffffffffffffffffffffffff6");
    const localA = favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1");
    const localB = favorite("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2");
    const cloudShared = { ...shared, tuningParams: "thresh=45" };
    const ids = (items: FavoriteTrack[]) =>
      items.map((item) => item.uniqueSongId).sort();

    beforeEach(() => {
      vi.mocked(fetchFavoritesSync).mockResolvedValue([cloudShared, cloudOnly]);
      vi.mocked(updateFavoritesSync).mockResolvedValue({} as never);
      setupFavorites([localA, localB, { ...shared, tuningParams: "thresh=30" }]);
    });

    afterEach(() => configureMaxFavorites(null));

    it("previews without changing the device or the cloud", async () => {
      const preview = await previewSyncCode(" Code ");
      expect(preview.code).toBe("code");
      expect(preview.localOnly).toEqual([localA, localB]);
      expect(preview.room).toBe(148);
      expect(updateFavoritesSync).not.toHaveBeenCalled();
      expect(useAppStore.getState().favoritesSyncCode).toBeNull();
      expect(useAppStore.getState().favorites).toHaveLength(3);
    });

    it("adds only missing favorites and keeps the cloud's tuning", async () => {
      await combineSyncCode(await previewSyncCode("code"));
      const pushed = vi.mocked(updateFavoritesSync).mock.calls[0][1];
      expect(ids(pushed)).toEqual(ids([localA, localB, shared, cloudOnly]));
      const { favorites, favoritesSyncCode } = useAppStore.getState();
      expect(ids(favorites)).toEqual(ids(pushed));
      expect(
        favorites.find((item) => item.uniqueSongId === shared.uniqueSongId)
          ?.tuningParams,
      ).toBe("thresh=45");
      expect(favoritesSyncCode).toBe("code");
    });

    it("never drops cloud favorites to fit the limit", async () => {
      configureMaxFavorites(3);
      await combineSyncCode(await previewSyncCode("code"));
      const pushed = vi.mocked(updateFavoritesSync).mock.calls[0][1];
      expect(ids(pushed)).toEqual(ids([localA, shared, cloudOnly]));
    });

    it("returns a new preview when more would be dropped than shown", async () => {
      configureMaxFavorites(4);
      const shown = await previewSyncCode("code");
      expect(shown.room).toBe(2);
      vi.mocked(fetchFavoritesSync).mockResolvedValue([
        cloudShared,
        cloudOnly,
        favorite("ddddddddddddddddddddddddddddddd4"),
      ]);
      expect((await combineSyncCode(shown))?.room).toBe(1);
      expect(updateFavoritesSync).not.toHaveBeenCalled();
      expect(useAppStore.getState().favoritesSyncCode).toBeNull();
      expect(useAppStore.getState().favorites).toHaveLength(3);
    });

    it("uses the cloud list but keeps a favorite added since the preview", async () => {
      const late = favorite("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee5");
      const shown = await previewSyncCode("code");
      updateFavorites([...useAppStore.getState().favorites, late]);
      connectSyncCode(shown);
      expect(ids(useAppStore.getState().favorites)).toEqual(
        ids([shared, cloudOnly, late]),
      );
    });

    it("keeps and syncs a favorite added while combining", async () => {
      const late = favorite("eeeeeeeeeeeeeeeeeeeeeeeeeeeeeee5");
      useAppStore.setState({
        appConfig: { allow_favorites_sync: true } as never,
      });
      const shown = await previewSyncCode("code");
      vi.mocked(updateFavoritesSync).mockImplementationOnce(async () => {
        updateFavorites([...useAppStore.getState().favorites, late]);
        return {} as never;
      });
      await combineSyncCode(shown);
      await flushMicrotasks();
      expect(ids(useAppStore.getState().favorites)).toContain(late.uniqueSongId);
      const lastPush = vi.mocked(updateFavoritesSync).mock.lastCall![1];
      expect(ids(lastPush)).toContain(late.uniqueSongId);
    });

    it("changes nothing on the device when the update fails", async () => {
      vi.mocked(updateFavoritesSync).mockRejectedValueOnce(new Error("offline"));
      const shown = await previewSyncCode("code");
      await expect(combineSyncCode(shown)).rejects.toThrow("offline");
      expect(useAppStore.getState().favoritesSyncCode).toBeNull();
      expect(useAppStore.getState().favorites).toHaveLength(3);
    });
  });

  it("keeps edits made after stopping while a sync is in flight", async () => {
    const a = favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1");
    const b = favorite("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2");
    let finishSync = (_value: { favorites?: FavoriteTrack[] }) => {};
    vi.mocked(updateFavoritesSync).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSync = resolve;
        }),
    );
    vi.mocked(fetchFavoritesSync).mockResolvedValue([]);
    setupFavorites([]);
    enableSync();
    updateFavorites([a]);
    await flushMicrotasks();
    stopFavoritesSync();
    updateFavorites([a, b]);
    finishSync({ favorites: [a] });
    await flushMicrotasks();

    expect(useAppStore.getState().favorites).toHaveLength(2);
  });

  it("syncs an in-place tuning edit as an update", async () => {
    const a = { ...favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1"), tuningParams: "thresh=30" };
    const updateCalls: FavoriteTrack[][] = [];
    vi.mocked(updateFavoritesSync).mockImplementation(
      (_code: string, favorites: FavoriteTrack[]) => {
        updateCalls.push(favorites);
        return Promise.resolve({ favorites });
      },
    );
    vi.mocked(fetchFavoritesSync).mockResolvedValue([a]);
    setupFavorites([a]);
    enableSync();

    updateFavorites([{ ...a, tuningParams: "thresh=45" }]);
    await flushMicrotasks();

    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0]).toHaveLength(1);
    expect(updateCalls[0][0].tuningParams).toBe("thresh=45");
    // The server echo must not clobber the edit back to the stale tuning.
    expect(useAppStore.getState().favorites[0].tuningParams).toBe("thresh=45");
  });

  it("re-adds an updated favorite the server no longer has", async () => {
    const a = { ...favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1"), tuningParams: "thresh=30" };
    const updateCalls: FavoriteTrack[][] = [];
    vi.mocked(updateFavoritesSync).mockImplementation(
      (_code: string, favorites: FavoriteTrack[]) => {
        updateCalls.push(favorites);
        return Promise.resolve({ favorites });
      },
    );
    vi.mocked(fetchFavoritesSync).mockResolvedValue([]);
    setupFavorites([a]);
    enableSync();

    updateFavorites([{ ...a, tuningParams: "thresh=45" }]);
    await flushMicrotasks();

    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].map((item) => item.uniqueSongId)).toEqual([
      a.uniqueSongId,
    ]);
    expect(useAppStore.getState().favorites).toHaveLength(1);
  });

  it("folds a queued update into a still-pending add", async () => {
    const resolvers: Array<(value: { favorites?: FavoriteTrack[] }) => void> =
      [];
    const updateCalls: FavoriteTrack[][] = [];
    vi.mocked(updateFavoritesSync).mockImplementation(
      (_code: string, favorites: FavoriteTrack[]) => {
        updateCalls.push(favorites);
        return new Promise<{ favorites?: FavoriteTrack[] }>((resolve) => {
          resolvers.push(resolve);
        });
      },
    );
    vi.mocked(fetchFavoritesSync).mockResolvedValue([]);
    setupFavorites([]);
    enableSync();
    useAppStore.setState({ favorites: [] });

    const a = favorite("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa1");
    const b = favorite("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb2");

    updateFavorites([a]); // starts sync #1 (adds A)
    await flushMicrotasks();
    updateFavorites([a, b]); // queue: add B
    updateFavorites([a, { ...b, tuningParams: "jb=1" }]); // queue: edit B

    resolvers[0]({ favorites: updateCalls[0] });
    await flushMicrotasks();

    expect(updateCalls).toHaveLength(2);
    const pushedB = updateCalls[1].filter(
      (item) => item.uniqueSongId === b.uniqueSongId,
    );
    expect(pushedB).toHaveLength(1);
    expect(pushedB[0].tuningParams).toBe("jb=1");
  });

  it("updates a drifted favorite in place instead of removing it", async () => {
    const tuned = {
      ...favorite("a3f3c0dc73c6476c9db95c227f9206f2"),
      tuningParams: "thresh=30",
    };
    setupFavorites([tuned]);
    useAppStore.setState({
      analysisLoaded: true,
      playMode: "jukebox",
      tuningParams: "thresh=45",
    });
    vi.mocked(syncTuningParamsState).mockReturnValue("thresh=45");

    toggleFavorite();
    await flushMicrotasks();

    const favorites = useAppStore.getState().favorites;
    expect(favorites).toHaveLength(1);
    expect(favorites[0].uniqueSongId).toBe(tuned.uniqueSongId);
    expect(favorites[0].tuningParams).toBe("thresh=45");
  });

  it("saves only the play mode outside jukebox", async () => {
    const tuned = { ...favorite("a3f3c0dc73c6476c9db95c227f9206f2"), tuningParams: "jb=1" };
    setupFavorites([tuned]);
    useAppStore.setState({ analysisLoaded: true, playMode: "autocanonizer" });

    toggleFavorite();
    await flushMicrotasks();

    expect(useAppStore.getState().favorites).toEqual([{ ...tuned, playMode: "autocanonizer" }]);
  });

  it("keeps a stored audio mode this device cannot play on a play mode change", async () => {
    const tuningParams = "thresh=42&am=instrumental";
    setupFavorites([
      { ...favorite("a3f3c0dc73c6476c9db95c227f9206f2"), tuningParams, playMode: "autocanonizer" },
    ]);
    useAppStore.setState({ analysisLoaded: true, playMode: "jukebox" });
    vi.mocked(syncTuningParamsState).mockReturnValueOnce("thresh=42");

    toggleFavorite();
    await flushMicrotasks();

    expect(useAppStore.getState().favorites).toEqual([
      expect.objectContaining({ playMode: undefined, tuningParams }),
    ]);
  });

  it("saves the live tuning with a favorite added outside jukebox mode", async () => {
    setupFavorites([]);
    useAppStore.setState({ analysisLoaded: true, playMode: "wubmachine" });
    vi.mocked(syncTuningParamsState).mockReturnValueOnce("jb=1");

    toggleFavorite();
    await flushMicrotasks();

    expect(useAppStore.getState().favorites).toEqual([
      expect.objectContaining({ playMode: "wubmachine", tuningParams: "jb=1" }),
    ]);
  });

  it("still removes a favorite whose tuning matches", async () => {
    const a = {
      ...favorite("a3f3c0dc73c6476c9db95c227f9206f2"),
      tuningParams: "jb=1&thresh=45",
    };
    setupFavorites([a]);
    useAppStore.setState({
      analysisLoaded: true,
      playMode: "jukebox",
      // Same tuning spelled differently: equivalent, so the tap removes.
      tuningParams: "thresh=45&jb=1",
    });

    toggleFavorite();
    await flushMicrotasks();

    expect(useAppStore.getState().favorites).toHaveLength(0);
  });

  describe("selecting a favorite", () => {
    beforeEach(() => {
      setPlaybackDeps({} as PlaybackDeps);
    });

    it("removes a job-id favorite whose job no longer exists", () => {
      const missing = favorite("5efa4421f5924eee8aac43d997e9aa5a");
      const kept = favorite("a3f3c0dc73c6476c9db95c227f9206f2");
      setupFavorites([missing, kept]);
      useAppStore.setState({ navigateToTabWithState: vi.fn() });
      vi.mocked(loadTrackByJobId).mockImplementationOnce(
        async (_context, _deps, _jobId, options) => {
          options?.onJobMissing?.();
          return false;
        },
      );

      selectFavorite(missing.uniqueSongId, "youtube");

      expect(useAppStore.getState().favorites).toEqual([kept]);
    });

    it("loads the tuning of an autocanonizer favorite", () => {
      const tuned = {
        ...favorite("a3f3c0dc73c6476c9db95c227f9206f2"),
        tuningParams: "jb=1",
        playMode: "autocanonizer" as const,
      };
      setupFavorites([tuned]);
      useAppStore.setState({
        navigateToTabWithState: vi.fn(),
        playMode: "autocanonizer",
      });

      selectFavorite(tuned.uniqueSongId, "youtube");

      expect(useAppStore.getState().tuningParams).toBe("jb=1");
    });
  });
});
