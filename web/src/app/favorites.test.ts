import { describe, expect, it, beforeEach } from "vitest";
import {
  addFavorite,
  configureMaxFavorites,
  favoriteDisplayArtist,
  favoriteTuningParams,
  filterFavorites,
  isFavorite,
  loadFavorites,
  clearFavoritesSyncCode,
  loadFavoritesSyncCode,
  maxFavorites,
  removeFavorite,
  saveFavorites,
  saveFavoritesSyncCode,
  sortFavoritesForDisplay,
} from "./favorites";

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

const jobId = (digit: string) => digit.repeat(32);

describe("favorites", () => {
  beforeEach(() => {
    setLocalStorage();
    configureMaxFavorites(null);
  });

  it("defaults max favorites to 150", () => {
    expect(maxFavorites()).toBe(150);
  });

  it("loads and saves favorites with sorting", () => {
    const items = [
      {
        uniqueSongId: jobId("2"),
        title: "B",
        artist: "C",
        duration: 1,
        sourceType: "youtube" as const,
        tuningParams: "jb=1&d=2",
      },
      {
        uniqueSongId: jobId("1"),
        title: "A",
        artist: "Z",
        duration: 2,
        sourceType: "youtube" as const,
      },
    ];
    saveFavorites(items);
    const loaded = loadFavorites();
    expect(loaded[0].uniqueSongId).toBe(jobId("1"));
    expect(loaded[1].uniqueSongId).toBe(jobId("2"));
    expect(loaded[1].tuningParams).toBe("jb=1&d=2");
  });

  it("drops saved favorites without a job id", () => {
    const saved = (uniqueSongId: string) => ({
      uniqueSongId,
      title: "Song",
      artist: "",
      duration: null,
      sourceType: "youtube" as const,
    });
    saveFavorites([saved("abc123def45"), saved(jobId("1"))]);
    expect(loadFavorites().map((item) => item.uniqueSongId)).toEqual([jobId("1")]);
  });

  it("enforces favorite limit and handles duplicates", () => {
    const base = Array.from({ length: maxFavorites() }, (_, i) => ({
      uniqueSongId: `${i}`,
      title: `Track ${i}`,
      artist: "Artist",
      duration: null,
      sourceType: "youtube" as const,
    }));
    const result = addFavorite(base, base[0]);
    expect(result.status).toBe("duplicate");
    const extra = {
      uniqueSongId: "extra",
      title: "Extra",
      artist: "Artist",
      duration: null,
      sourceType: "youtube" as const,
    };
    const limited = addFavorite(base, extra);
    expect(limited.status).toBe("limit");
  });

  it("applies a configured favorite limit", () => {
    configureMaxFavorites(2);
    const items = [
      {
        uniqueSongId: jobId("1"),
        title: "A",
        artist: "Artist",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: jobId("2"),
        title: "B",
        artist: "Artist",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: jobId("3"),
        title: "C",
        artist: "Artist",
        duration: null,
        sourceType: "youtube" as const,
      },
    ];

    saveFavorites(items);
    expect(loadFavorites()).toHaveLength(2);
    expect(
      addFavorite(loadFavorites(), {
        uniqueSongId: jobId("4"),
        title: "D",
        artist: "Artist",
        duration: null,
        sourceType: "youtube",
      }).status,
    ).toBe("limit");
  });

  it("removes favorites", () => {
    const items = [
      {
        uniqueSongId: "1",
        title: "A",
        artist: "B",
        duration: 1,
        sourceType: "youtube" as const,
      },
    ];
    const next = removeFavorite(items, "1");
    expect(next.length).toBe(0);
  });

  it("filters favorites by title, artist, id, and source", () => {
    const items = [
      {
        uniqueSongId: "yt-123",
        title: "Midnight City",
        artist: "M83",
        duration: 1,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "bandcamp:abc",
        title: "Roads",
        artist: "Portishead",
        duration: 2,
        sourceType: "bandcamp" as const,
      },
      {
        uniqueSongId: "upload-job",
        title: "Local Mix",
        artist: "Unknown",
        duration: null,
        sourceType: "upload" as const,
      },
    ];

    expect(filterFavorites(items, "city").map((item) => item.uniqueSongId)).toEqual([
      "yt-123",
    ]);
    expect(filterFavorites(items, "PORTIS").map((item) => item.uniqueSongId)).toEqual([
      "bandcamp:abc",
    ]);
    expect(filterFavorites(items, "  yt-123  ").map((item) => item.uniqueSongId)).toEqual([
      "yt-123",
    ]);
    expect(filterFavorites(items, "upload").map((item) => item.uniqueSongId)).toEqual([
      "upload-job",
    ]);
    expect(filterFavorites(items, "")).toBe(items);
  });

  it("sorts favorites for display by title", () => {
    const items = [
      {
        uniqueSongId: "2",
        title: "Beta",
        artist: "A",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "1",
        title: "Alpha",
        artist: "Z",
        duration: null,
        sourceType: "youtube" as const,
      },
    ];

    expect(
      sortFavoritesForDisplay(items, { key: "title", direction: "asc" }).map(
        (item) => item.uniqueSongId,
      ),
    ).toEqual(["1", "2"]);
    expect(
      sortFavoritesForDisplay(items, { key: "title", direction: "desc" }).map(
        (item) => item.uniqueSongId,
      ),
    ).toEqual(["2", "1"]);
  });

  it("sorts favorites for display by artist", () => {
    const items = [
      {
        uniqueSongId: "1",
        title: "Track A",
        artist: "Zed",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "2",
        title: "Track B",
        artist: "Alpha",
        duration: null,
        sourceType: "youtube" as const,
      },
    ];

    expect(
      sortFavoritesForDisplay(items, { key: "artist", direction: "asc" }).map(
        (item) => item.uniqueSongId,
      ),
    ).toEqual(["2", "1"]);
    expect(
      sortFavoritesForDisplay(items, { key: "artist", direction: "desc" }).map(
        (item) => item.uniqueSongId,
      ),
    ).toEqual(["1", "2"]);
  });

  it("treats missing and unknown artists as blank for display sorting", () => {
    const items = [
      {
        uniqueSongId: "known",
        title: "Known",
        artist: "M83",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "unknown",
        title: "Beta",
        artist: "Unknown",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "missing",
        title: "Alpha",
        artist: "",
        duration: null,
        sourceType: "youtube" as const,
      },
    ];

    expect(items.map((item) => favoriteDisplayArtist(item))).toEqual(["M83", "", ""]);
    expect(
      sortFavoritesForDisplay(items, { key: "artist", direction: "asc" }).map(
        (item) => item.uniqueSongId,
      ),
    ).toEqual(["missing", "unknown", "known"]);
  });

  it("uses deterministic fallback sorting for matching display values", () => {
    const items = [
      {
        uniqueSongId: "b",
        title: "Same",
        artist: "Same",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "a",
        title: "Same",
        artist: "Same",
        duration: null,
        sourceType: "youtube" as const,
      },
    ];

    expect(
      sortFavoritesForDisplay(items, { key: "title", direction: "asc" }).map(
        (item) => item.uniqueSongId,
      ),
    ).toEqual(["a", "b"]);
  });

  it("filters before applying display sort", () => {
    const items = [
      {
        uniqueSongId: "1",
        title: "Midnight City",
        artist: "M83",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "2",
        title: "City Lights",
        artist: "Portishead",
        duration: null,
        sourceType: "youtube" as const,
      },
      {
        uniqueSongId: "3",
        title: "Roads",
        artist: "Portishead",
        duration: null,
        sourceType: "bandcamp" as const,
      },
    ];

    const visible = filterFavorites(items, "city");

    expect(
      sortFavoritesForDisplay(visible, { key: "artist", direction: "desc" }).map(
        (item) => item.uniqueSongId,
      ),
    ).toEqual(["2", "1"]);
  });

  it("checks favorite presence", () => {
    expect(isFavorite([], "1")).toBe(false);
  });

  it("preserves tuning params from favorites", () => {
    const items = [
      {
        uniqueSongId: jobId("1"),
        title: "A",
        artist: "B",
        duration: 1,
        sourceType: "youtube" as const,
        tuningParams: "ah=1",
      },
      {
        uniqueSongId: jobId("2"),
        title: "B",
        artist: "C",
        duration: 1,
        sourceType: "youtube" as const,
        tuningParams: "jb=1&ah=1&d=2,8",
      },
    ];
    saveFavorites(items);
    const loaded = loadFavorites();
    expect(loaded.find((item) => item.uniqueSongId === jobId("1"))?.tuningParams).toBe("ah=1");
    expect(loaded.find((item) => item.uniqueSongId === jobId("2"))?.tuningParams).toBe("jb=1&ah=1&d=2,8");
  });

  it("finds saved tuning by job id", () => {
    const saved = (uniqueSongId: string, tuningParams: string | null) => ({
      uniqueSongId,
      title: "Song",
      artist: "",
      duration: null,
      sourceType: "youtube" as const,
      tuningParams,
    });

    expect(favoriteTuningParams([saved("job-1", "jb=1")], "job-1")).toBe("jb=1");
    expect(favoriteTuningParams([saved("job-1", null)], "job-1")).toBeNull();
    expect(favoriteTuningParams([saved("job-2", "jb=1")], "job-1")).toBeNull();
  });

  it("handles sync code normalization", () => {
    saveFavoritesSyncCode("  AbC ");
    expect(loadFavoritesSyncCode()).toBe("abc");
    clearFavoritesSyncCode();
    expect(loadFavoritesSyncCode()).toBeNull();
  });
});
