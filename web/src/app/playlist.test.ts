import { beforeEach, describe, expect, it } from "vitest";
import {
  PLAYLIST_MAX_TRACKS,
  PLAYLIST_STORAGE_KEY,
  activatePlaylistTrack,
  addPlaylistTrack,
  canMovePlaylistNext,
  canMovePlaylistPrevious,
  emptyPlaylist,
  getResumeIndex,
  hasInactiveSavedPlaylist,
  loadPlaylist,
  movePlaylistTrack,
  normalizePlaylistSourceType,
  playlistTrackKey,
  removePlaylistTrack,
  replaceActivePlaylistTrack,
  replacedPlaylistTrackTitle,
  savePlaylist,
  type PlaylistTrack,
} from "./playlist";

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

const jobA = "a".repeat(32);
const jobB = "b".repeat(32);

function track(
  id: string,
  sourceType: PlaylistTrack["sourceType"] = "youtube",
): PlaylistTrack {
  return {
    id,
    sourceType,
    title: `Track ${id}`,
    artist: "Artist",
    duration: null,
  };
}

describe("playlist", () => {
  beforeEach(() => {
    setLocalStorage();
  });

  it("uses source type and trimmed id for duplicate keys", () => {
    expect(playlistTrackKey(track(" abc "))).toBe("youtube:abc");
    expect(playlistTrackKey(track("abc", "upload"))).toBe("upload:abc");
  });

  it("initializes from the current track and added track", () => {
    const result = addPlaylistTrack(emptyPlaylist(), track("current"), track("next"));

    expect(result.status).toBe("added");
    expect(result.playlist.currentIndex).toBe(0);
    expect(result.playlist.tracks.map((item) => item.id)).toEqual([
      "current",
      "next",
    ]);
  });

  it("treats a missing current track as invalid (unreachable via UI)", () => {
    const result = addPlaylistTrack(emptyPlaylist(), null, track("next"));

    expect(result.status).toBe("invalid");
    expect(result.playlist.tracks).toEqual([]);
  });

  it("rejects invalid tracks separately from duplicates", () => {
    const result = addPlaylistTrack(emptyPlaylist(), track("current"), track(""));

    expect(result.status).toBe("invalid");
    expect(result.playlist.tracks).toEqual([]);
  });

  it("blocks duplicates and max size", () => {
    let playlist = {
      tracks: [track("0"), track("1")],
      currentIndex: 0,
    };
    const duplicate = addPlaylistTrack(playlist, track("0"), track(" 1 "));
    expect(duplicate.status).toBe("duplicate");

    playlist = {
      tracks: Array.from({ length: PLAYLIST_MAX_TRACKS }, (_, index) =>
        track(`${index}`),
      ),
      currentIndex: 0,
    };
    const full = addPlaylistTrack(playlist, track("0"), track("extra"));
    expect(full.status).toBe("full");
  });

  it("activates tracks and reports adjacent availability", () => {
    let playlist = {
      tracks: [track("0"), track("1"), track("2")],
      currentIndex: -1,
    };
    expect(hasInactiveSavedPlaylist(playlist)).toBe(true);

    playlist = activatePlaylistTrack(playlist, 1);
    expect(playlist.currentIndex).toBe(1);
    expect(canMovePlaylistPrevious(playlist)).toBe(true);
    expect(canMovePlaylistNext(playlist)).toBe(true);

    playlist = activatePlaylistTrack(playlist, 2);
    expect(canMovePlaylistNext(playlist)).toBe(false);
  });

  it("replaces the active track and removes an older duplicate", () => {
    const playlist = {
      tracks: [track("a"), track("b"), track("c")],
      currentIndex: 1,
    };
    const next = replaceActivePlaylistTrack(playlist, track("a"));

    expect(next.currentIndex).toBe(0);
    expect(next.tracks.map((item) => item.id)).toEqual(["a", "c"]);
  });

  it("names the track a replace would drop only in an active multi-track playlist", () => {
    const playlist = { tracks: [track("a"), track("b")], currentIndex: 1 };
    expect(replacedPlaylistTrackTitle(playlist, track("c"))).toBe("Track b");
    expect(replacedPlaylistTrackTitle(playlist, track("b"))).toBeNull();
    expect(replacedPlaylistTrackTitle(playlist, track("b", "upload"))).toBeNull();
    expect(replacedPlaylistTrackTitle({ ...playlist, currentIndex: -1 }, track("c"))).toBeNull();
    expect(replacedPlaylistTrackTitle({ tracks: [track("a")], currentIndex: 0 }, track("c"))).toBeNull();
  });

  it("keeps the queued mark through save and restore", () => {
    setLocalStorage();
    savePlaylist({ tracks: [track(jobA), { ...track("yt-b"), queued: true }], currentIndex: 0 });
    const restored = loadPlaylist();
    expect(restored.tracks.map((item) => item.queued)).toEqual([undefined, true]);
  });

  it("drops saved entries without a job id unless they are queued", () => {
    setLocalStorage();
    const tracks = [track("yt-a"), track(jobA), track(jobB)];
    savePlaylist({ tracks, currentIndex: 1 });
    expect(loadPlaylist()).toMatchObject({ tracks: [{ id: jobA }, { id: jobB }], resumeIndex: 0 });
    savePlaylist({ tracks, currentIndex: 2 });
    expect(loadPlaylist().resumeIndex).toBe(1);
  });

  it("normalizes unknown source providers to youtube", () => {
    expect(normalizePlaylistSourceType("bandcamp")).toBe("bandcamp");
    expect(normalizePlaylistSourceType("spotify")).toBe("youtube");
    expect(normalizePlaylistSourceType(null)).toBe("youtube");
  });

  it("removes non-current tracks and adjusts current index", () => {
    const playlist = {
      tracks: [track("a"), track("b"), track("c")],
      currentIndex: 2,
    };
    const next = removePlaylistTrack(playlist, 0);

    expect(next.currentIndex).toBe(1);
    expect(next.tracks.map((item) => item.id)).toEqual(["b", "c"]);
  });

  it("does not remove current track and keeps a single remaining track", () => {
    const playlist = {
      tracks: [track("a"), track("b")],
      currentIndex: 0,
    };

    expect(removePlaylistTrack(playlist, 0)).toBe(playlist);
    expect(removePlaylistTrack(playlist, 1)).toEqual({
      tracks: [track("a")],
      currentIndex: 0,
    });
  });

  it("moves a track down and keeps the current track playing", () => {
    const playlist = {
      tracks: [track("a"), track("b"), track("c"), track("d")],
      currentIndex: 2,
    };
    const next = movePlaylistTrack(playlist, 0, 3);

    expect(next.tracks.map((item) => item.id)).toEqual(["b", "c", "d", "a"]);
    expect(next.tracks[next.currentIndex].id).toBe("c");
  });

  it("moves a track up and keeps the current track playing", () => {
    const playlist = {
      tracks: [track("a"), track("b"), track("c"), track("d")],
      currentIndex: 1,
    };
    const next = movePlaylistTrack(playlist, 3, 0);

    expect(next.tracks.map((item) => item.id)).toEqual(["d", "a", "b", "c"]);
    expect(next.tracks[next.currentIndex].id).toBe("b");
  });

  it("moves the current track itself", () => {
    const playlist = {
      tracks: [track("a"), track("b"), track("c")],
      currentIndex: 0,
    };
    const next = movePlaylistTrack(playlist, 0, 2);

    expect(next.tracks.map((item) => item.id)).toEqual(["b", "c", "a"]);
    expect(next.currentIndex).toBe(2);
  });

  it("keeps the resume entry on its track in an inactive playlist", () => {
    const playlist = {
      tracks: [track("a"), track("b"), track("c")],
      currentIndex: -1,
      resumeIndex: 1,
    };
    const next = movePlaylistTrack(playlist, 2, 0);

    expect(next.tracks.map((item) => item.id)).toEqual(["c", "a", "b"]);
    expect(next.currentIndex).toBe(-1);
    expect(getResumeIndex(next)).toBe(2);
  });

  it("ignores moves that are out of range or in place", () => {
    const playlist = {
      tracks: [track("a"), track("b")],
      currentIndex: 0,
    };

    expect(movePlaylistTrack(playlist, 1, 1)).toBe(playlist);
    expect(movePlaylistTrack(playlist, -1, 0)).toBe(playlist);
    expect(movePlaylistTrack(playlist, 0, 2)).toBe(playlist);
    expect(movePlaylistTrack(playlist, 0.5, 1)).toBe(playlist);
  });

  it("adjusts the resume index when removing from an inactive playlist", () => {
    const playlist = {
      tracks: [track("a"), track("b"), track("c")],
      currentIndex: -1,
      resumeIndex: 2,
    };

    expect(removePlaylistTrack(playlist, 0)).toEqual({
      tracks: [track("b"), track("c")],
      currentIndex: -1,
      resumeIndex: 1,
    });
    expect(removePlaylistTrack(playlist, 2)).toEqual({
      tracks: [track("a"), track("b")],
      currentIndex: -1,
    });
  });

  it("saves, restores as inactive with the last position, and ignores malformed payloads", () => {
    const playlist = {
      tracks: [track(jobA), track(jobB)],
      currentIndex: 1,
    };

    savePlaylist(playlist);
    expect(JSON.parse(localStorage.getItem(PLAYLIST_STORAGE_KEY)!)).toEqual({
      tracks: playlist.tracks,
      lastIndex: 1,
    });
    expect(loadPlaylist()).toEqual({
      tracks: playlist.tracks,
      currentIndex: -1,
      resumeIndex: 1,
    });

    localStorage.setItem(PLAYLIST_STORAGE_KEY, "{nope");
    expect(loadPlaylist()).toEqual(emptyPlaylist());
  });

  it("restores single-track playlists and defaults the resume index", () => {
    localStorage.setItem(
      PLAYLIST_STORAGE_KEY,
      JSON.stringify({ tracks: [track(jobA)] }),
    );
    expect(loadPlaylist()).toEqual({
      tracks: [track(jobA)],
      currentIndex: -1,
      resumeIndex: 0,
    });

    localStorage.setItem(
      PLAYLIST_STORAGE_KEY,
      JSON.stringify({ tracks: [track(jobA), track(jobB)], lastIndex: 5 }),
    );
    expect(loadPlaylist().resumeIndex).toBe(0);
  });

  it("clears saved playlists with no valid tracks", () => {
    const store = setLocalStorage();
    localStorage.setItem(
      PLAYLIST_STORAGE_KEY,
      JSON.stringify({ tracks: [{ id: "", sourceType: "youtube" }] }),
    );

    expect(loadPlaylist()).toEqual(emptyPlaylist());
    expect(store.has(PLAYLIST_STORAGE_KEY)).toBe(false);

    savePlaylist(emptyPlaylist());
    expect(store.has(PLAYLIST_STORAGE_KEY)).toBe(false);
  });

  it("reports the resume index only for inactive in-range playlists", () => {
    const tracks = [track("a"), track("b")];
    expect(getResumeIndex({ tracks, currentIndex: -1, resumeIndex: 1 })).toBe(1);
    expect(getResumeIndex({ tracks, currentIndex: 0, resumeIndex: 1 })).toBeNull();
    expect(getResumeIndex({ tracks, currentIndex: -1, resumeIndex: 2 })).toBeNull();
    expect(getResumeIndex({ tracks, currentIndex: -1 })).toBeNull();
  });
});
