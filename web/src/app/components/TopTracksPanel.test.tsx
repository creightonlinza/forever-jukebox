import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ADMIN_KEY_STORAGE_KEY } from "../admin";
import { dismissTrackReport, fetchReportedTracks } from "../api";
import { useAppStore } from "../store";
import { TopTracksPanel } from "./TopTracksPanel";

vi.mock("../api", () => ({
  fetchTopSongs: vi.fn(async () => [
    {
      id: "a3f3c0dc73c6476c9db95c227f9206f2",
      source_id: "abc123def45",
      source_provider: "youtube",
      title: "Song",
      artist: "Artist",
    },
  ]),
  fetchTrendingSongs: vi.fn(async () => []),
  fetchRecentSongs: vi.fn(async () => {
    throw new Error("boom");
  }),
  fetchReportedTracks: vi.fn(async () => [
    {
      id: "b4f3c0dc73c6476c9db95c227f9206f3",
      title: "Bad Song",
      artist: "Artist",
      source_provider: "youtube",
      reason: "bad_audio",
      reported_at: "2026-09-01T12:00:00.000000+00:00",
    },
  ]),
  dismissTrackReport: vi.fn(async () => {}),
}));

const h = vi.hoisted(() => ({
  selectTrack: vi.fn(),
  addToPlaylist: vi.fn(),
  selectFavorite: vi.fn(),
  removeFavoriteWithToast: vi.fn(),
  refreshFavoritesFromSync: vi.fn(async () => {}),
  enterSyncCode: vi.fn(async () => "replaced" as const),
  createSyncCode: vi.fn(async () => "alpha-bravo-charlie"),
}));

vi.mock("../track-select", () => ({ selectTrack: h.selectTrack }));
vi.mock("../playlist-actions", () => ({ addToPlaylist: h.addToPlaylist }));
vi.mock("../favorites-actions", () => ({
  selectFavorite: h.selectFavorite,
  removeFavoriteWithToast: h.removeFavoriteWithToast,
  refreshFavoritesFromSync: h.refreshFavoritesFromSync,
  enterSyncCode: h.enterSyncCode,
  createSyncCode: h.createSyncCode,
}));

describe("TopTracksPanel", () => {
  beforeEach(() => {
    localStorage.removeItem(ADMIN_KEY_STORAGE_KEY);
    act(() => {
      useAppStore.setState({
        activeTabId: "top",
        topSongsTab: "top",
        favorites: [],
        favoritesSyncCode: null,
        favoritesSort: { key: "title", direction: "asc" },
        appConfig: null,
      });
      useAppStore.getState().resetTopSongsCache();
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("hides the reported subtab without an admin key", () => {
    render(<TopTracksPanel />);
    expect(document.querySelector('[data-top-subtab="reported"]')).toBeNull();
    expect(document.getElementById("reported-songs")).toBeNull();
  });

  it("lists reported tracks for admins and dismisses a report", async () => {
    localStorage.setItem(ADMIN_KEY_STORAGE_KEY, "secret");
    const user = userEvent.setup();
    render(<TopTracksPanel />);
    expect(fetchReportedTracks).not.toHaveBeenCalled();

    await user.click(
      document.querySelector<HTMLElement>('[data-top-subtab="reported"]')!,
    );
    const link = await screen.findByText("Bad Song — Artist");
    expect(fetchReportedTracks).toHaveBeenCalledWith("secret");
    const item = link.closest("li")!;
    expect(item.textContent).toContain(
      "Bad audio (poor quality, cut off, or incomplete)",
    );
    expect(item.textContent).toContain(
      new Date("2026-09-01T12:00:00.000000+00:00").toLocaleDateString(),
    );
    expect(item.querySelector(".playlist-add-button")).toBeNull();

    await user.click(link);
    expect(h.selectTrack).toHaveBeenCalledWith(
      "b4f3c0dc73c6476c9db95c227f9206f3",
      expect.objectContaining({ title: "Bad Song" }),
    );

    await user.click(item.querySelector<HTMLElement>(".reported-dismiss")!);
    expect(dismissTrackReport).toHaveBeenCalledWith(
      "b4f3c0dc73c6476c9db95c227f9206f3",
      "secret",
    );
    await waitFor(() => {
      expect(screen.queryByText("Bad Song — Artist")).toBeNull();
    });
    expect(document.getElementById("reported-songs")?.textContent).toBe(
      "No reported tracks.",
    );
  });

  it("loads the top list lazily and renders job-id links", async () => {
    render(<TopTracksPanel />);
    const link = await screen.findByText("Song — Artist");
    expect(link.getAttribute("href")).toBe(
      "/listen/a3f3c0dc73c6476c9db95c227f9206f2",
    );
    await userEvent.click(link);
    expect(h.selectTrack).toHaveBeenCalledWith(
      "a3f3c0dc73c6476c9db95c227f9206f2",
      expect.objectContaining({
        id: "a3f3c0dc73c6476c9db95c227f9206f2",
        sourceType: "youtube",
        title: "Song",
      }),
    );
  });

  it("carries a favorite's saved tuning on its top list row", async () => {
    const id = "a3f3c0dc73c6476c9db95c227f9206f2";
    act(() => {
      useAppStore.setState({
        favorites: [
          {
            uniqueSongId: id,
            title: "Song",
            artist: "Artist",
            duration: null,
            sourceType: "youtube",
            tuningParams: "jb=1",
          },
        ],
      });
    });
    render(<TopTracksPanel />);
    await waitFor(() => expect(document.querySelector("#top-songs a")).not.toBeNull());
    const list = within(document.querySelector<HTMLElement>("#top-songs")!);
    const link = list.getByRole("link", { hidden: true });
    expect(link.querySelector(".favorite-tune-icon")).not.toBeNull();
    expect(link.getAttribute("href")).toBe(`/listen/${id}?jb=1`);

    const tuned = expect.objectContaining({ id, tuningParams: "jb=1" });
    await userEvent.click(link);
    expect(h.selectTrack).toHaveBeenCalledWith(id, tuned);
    await userEvent.click(list.getByLabelText("Add Song to playlist"));
    expect(h.addToPlaylist).toHaveBeenCalledWith(tuned, "top");
  });

  it("adds rows to the playlist", async () => {
    render(<TopTracksPanel />);
    await screen.findByText("Song — Artist");
    await userEvent.click(screen.getByLabelText("Add Song to playlist"));
    expect(h.addToPlaylist).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a3f3c0dc73c6476c9db95c227f9206f2" }),
      "top",
    );
    expect(h.selectTrack).not.toHaveBeenCalled();
  });

  it("updates the title and refresh control per subtab", async () => {
    render(<TopTracksPanel />);
    const title = document.getElementById("top-list-title");
    const refresh = document.getElementById("top-list-refresh");
    expect(title?.textContent).toBe("Top 25");
    expect(refresh?.getAttribute("aria-label")).toBe("Refresh Top 25");
    act(() => {
      useAppStore.setState({ topSongsTab: "recent" });
    });
    expect(title?.textContent).toBe("Last 25 Played");
    expect(refresh?.getAttribute("aria-label")).toBe("Refresh Last 25 Played");
    expect(refresh?.classList.contains("hidden")).toBe(false);
    act(() => {
      useAppStore.setState({ topSongsTab: "favorites" });
    });
    // The favorites title carries a count badge ("<count> / <max>") next to
    // the label, so assert the label and the badge separately.
    expect(title?.textContent).toContain("Favorites");
    expect(title?.querySelector(".favorites-count")?.textContent).toBe(
      "0 / 150",
    );
    expect(refresh?.classList.contains("hidden")).toBe(true);
  });

  it("shows an error message when a list fails to load", async () => {
    render(<TopTracksPanel />);
    act(() => {
      useAppStore.setState({ topSongsTab: "recent" });
    });
    await waitFor(() => {
      expect(
        document.getElementById("recent-songs")?.textContent,
      ).toContain("Recent plays unavailable:");
    });
  });

  it("refreshes the active list on demand", async () => {
    const api = await import("../api");
    render(<TopTracksPanel />);
    await screen.findByText("Song — Artist");
    expect(api.fetchTopSongs).toHaveBeenCalledTimes(1);
    await userEvent.click(document.getElementById("top-list-refresh")!);
    await waitFor(() => {
      expect(api.fetchTopSongs).toHaveBeenCalledTimes(2);
    });
  });

  it("keeps loaded list data across unmount and remount", async () => {
    const api = await import("../api");
    const { unmount } = render(<TopTracksPanel />);
    await screen.findByText("Song — Artist");
    unmount();

    render(<TopTracksPanel />);
    expect(screen.getByText("Song — Artist")).toBeTruthy();
    expect(api.fetchTopSongs).toHaveBeenCalledTimes(1);
  });

  it("leaves modified clicks on track links to the browser", async () => {
    localStorage.setItem(ADMIN_KEY_STORAGE_KEY, "secret");
    act(() => {
      useAppStore.setState({
        favorites: [
          {
            uniqueSongId: "a3f3c0dc73c6476c9db95c227f9206f2",
            title: "Saved Song",
            artist: "",
            duration: null,
            sourceType: "youtube" as const,
          },
        ],
      });
    });
    render(<TopTracksPanel />);
    const isIntercepted = (link: HTMLElement, init: MouseEventInit) => {
      let intercepted = false;
      // Cancel after React handles the click; jsdom cannot navigate.
      const onWindowClick = (event: Event) => {
        intercepted = event.defaultPrevented;
        event.preventDefault();
      };
      window.addEventListener("click", onWindowClick, { once: true });
      fireEvent.click(link, init);
      return intercepted;
    };
    const top = await screen.findByText("Song — Artist");
    act(() => useAppStore.setState({ topSongsTab: "reported" }));
    const reported = await screen.findByText("Bad Song — Artist");
    act(() => useAppStore.setState({ topSongsTab: "favorites" }));
    const favorite = screen.getByText("Saved Song");
    for (const link of [top, reported, favorite]) {
      expect(link.isConnected).toBe(true);
      for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
        expect(isIntercepted(link, init)).toBe(false);
      }
    }
    expect(fireEvent.keyDown(favorite, { key: "Enter", ctrlKey: true })).toBe(true);
    expect(h.selectTrack).not.toHaveBeenCalled();
    expect(h.selectFavorite).not.toHaveBeenCalled();
  });

  it("renders, filters, sorts and removes favorites", async () => {
    act(() => {
      useAppStore.setState({
        topSongsTab: "favorites",
        favorites: [
          {
            uniqueSongId: "a3f3c0dc73c6476c9db95c227f9206f2",
            title: "Alpha",
            artist: "Zed",
            duration: null,
            sourceType: "youtube",
          },
          {
            uniqueSongId: "fav2",
            title: "Beta",
            artist: "Ann",
            duration: null,
            sourceType: "youtube",
            tuningParams: "jb=1",
            playMode: "autocanonizer",
          },
        ],
      });
    });
    render(<TopTracksPanel />);
    const rows = () =>
      Array.from(document.querySelectorAll(".favorite-row")).map(
        (row) => row.querySelector("a")?.textContent?.trim(),
      );
    expect(rows()).toEqual(["Alpha", "Beta tune"]);
    const links = Array.from(document.querySelectorAll(".favorite-row a"));
    expect(links.map((link) => link.getAttribute("href")?.split("?")[0] ?? null)).toEqual([
      expect.stringMatching(/\/listen\/a3f3c0dc73c6476c9db95c227f9206f2$/),
      expect.stringMatching(/\/listen\/fav2$/),
    ]);

    // sort by title desc
    await userEvent.click(screen.getByText("Title"));
    expect(rows()).toEqual(["Beta tune", "Alpha"]);

    // filter
    await userEvent.type(
      screen.getByLabelText("Search favorites"),
      "alpha",
    );
    expect(rows()).toEqual(["Alpha"]);
    await userEvent.clear(screen.getByLabelText("Search favorites"));

    // select a row
    await userEvent.click(screen.getByText("Alpha"));
    expect(h.selectFavorite).toHaveBeenCalledWith(
      "a3f3c0dc73c6476c9db95c227f9206f2",
      "youtube",
    );

    // remove
    await userEvent.click(
      screen.getByLabelText("Remove Alpha from Favorites"),
    );
    expect(h.removeFavoriteWithToast).toHaveBeenCalledWith("a3f3c0dc73c6476c9db95c227f9206f2");
  });

  it("keeps the favorites sort across unmount and remount", async () => {
    act(() => {
      useAppStore.setState({
        topSongsTab: "favorites",
        favorites: [
          {
            uniqueSongId: "fav1",
            title: "Alpha",
            artist: "Zed",
            duration: null,
            sourceType: "youtube",
          },
          {
            uniqueSongId: "fav2",
            title: "Beta",
            artist: "Ann",
            duration: null,
            sourceType: "youtube",
          },
        ],
      });
    });
    const rows = () =>
      Array.from(document.querySelectorAll(".favorite-row")).map(
        (row) => row.querySelector("a")?.textContent?.trim(),
      );
    const { unmount } = render(<TopTracksPanel />);
    await userEvent.click(screen.getByText("Artist"));
    expect(rows()).toEqual(["Beta", "Alpha"]);
    unmount();

    render(<TopTracksPanel />);
    expect(rows()).toEqual(["Beta", "Alpha"]);
  });

  it("shows sync controls only on favorites with sync allowed", async () => {
    act(() => {
      useAppStore.setState({
        topSongsTab: "favorites",
        appConfig: { allow_favorites_sync: true } as never,
        favoritesSyncCode: null,
      });
    });
    render(<TopTracksPanel />);
    const syncButton = document.getElementById("favorites-sync-button")!;
    expect(syncButton.classList.contains("hidden")).toBe(false);
    expect(syncButton.querySelector(".favorites-sync-icon")?.textContent).toBe(
      "cloud_off",
    );

    await userEvent.click(syncButton);
    const menu = document.getElementById("favorites-sync-menu")!;
    expect(menu.classList.contains("hidden")).toBe(false);
    // no code yet: refresh hidden, create labelled "Create sync code"
    expect(
      menu
        .querySelector('[data-favorites-sync="refresh"]')
        ?.classList.contains("hidden"),
    ).toBe(true);
    expect(
      menu.querySelector('[data-favorites-sync="create"]')?.textContent,
    ).toBe("Create sync code");

    // open the create modal and create a code
    await userEvent.click(menu.querySelector('[data-favorites-sync="create"]')!);
    const createModal = document.getElementById("favorites-sync-create-modal")!;
    expect(createModal.classList.contains("open")).toBe(true);
    await userEvent.click(
      document.getElementById("favorites-sync-create-button")!,
    );
    await waitFor(() => {
      expect(
        document.getElementById("favorites-sync-create-output")?.textContent,
      ).toBe("alpha-bravo-charlie");
    });
  });

  it("submits a sync code through the enter modal", async () => {
    act(() => {
      useAppStore.setState({
        topSongsTab: "favorites",
        appConfig: { allow_favorites_sync: true } as never,
        favoritesSyncCode: "old-code-here",
      });
    });
    render(<TopTracksPanel />);
    await userEvent.click(document.getElementById("favorites-sync-button")!);
    await userEvent.click(
      document.querySelector('[data-favorites-sync="enter"]')!,
    );
    const enterModal = document.getElementById("favorites-sync-enter-modal")!;
    expect(enterModal.classList.contains("open")).toBe(true);
    await userEvent.type(
      document.getElementById("favorites-sync-enter-input")!,
      "alpha-bravo-charlie",
    );
    await userEvent.click(
      document.getElementById("favorites-sync-enter-button")!,
    );
    await waitFor(() => {
      expect(h.enterSyncCode).toHaveBeenCalledWith(
        "alpha-bravo-charlie",
      );
      expect(enterModal.classList.contains("open")).toBe(false);
    });
  });
});
