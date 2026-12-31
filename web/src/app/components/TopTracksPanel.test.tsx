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
  previewSyncCode: vi.fn(),
  connectSyncCode: vi.fn(),
  combineSyncCode: vi.fn(async (): Promise<unknown> => null),
  createSyncCode: vi.fn(async () => "alpha-bravo-charlie"),
  stopFavoritesSync: vi.fn(),
}));

vi.mock("../track-select", () => ({ selectTrack: h.selectTrack }));
vi.mock("../playlist-actions", () => ({ addToPlaylist: h.addToPlaylist }));
vi.mock("../favorites-actions", () => ({
  selectFavorite: h.selectFavorite,
  removeFavoriteWithToast: h.removeFavoriteWithToast,
  refreshFavoritesFromSync: h.refreshFavoritesFromSync,
  previewSyncCode: h.previewSyncCode,
  connectSyncCode: h.connectSyncCode,
  combineSyncCode: h.combineSyncCode,
  createSyncCode: h.createSyncCode,
  stopFavoritesSync: h.stopFavoritesSync,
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
            jobId: id,
            title: "Song",
            artist: "Artist",
            duration: null,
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
            jobId: "a3f3c0dc73c6476c9db95c227f9206f2",
            title: "Saved Song",
            artist: "",
            duration: null,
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
            jobId: "a3f3c0dc73c6476c9db95c227f9206f2",
            title: "Alpha",
            artist: "Zed",
            duration: null,
          },
          {
            jobId: "fav2",
            title: "Beta",
            artist: "Ann",
            duration: null,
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
    expect(h.selectFavorite).toHaveBeenCalledWith("a3f3c0dc73c6476c9db95c227f9206f2");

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
            jobId: "fav1",
            title: "Alpha",
            artist: "Zed",
            duration: null,
          },
          {
            jobId: "fav2",
            title: "Beta",
            artist: "Ann",
            duration: null,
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
    h.createSyncCode.mockImplementationOnce(async () => {
      useAppStore.setState({ favoritesSyncCode: "alpha-bravo-charlie" });
      return "alpha-bravo-charlie";
    });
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

  it("hints that favorites are device-only until a sync code exists", () => {
    const hint = () => document.getElementById("favorites-device-only-hint");
    act(() => {
      useAppStore.setState({
        topSongsTab: "favorites",
        appConfig: { allow_favorites_sync: true } as never,
      });
    });
    render(<TopTracksPanel />);
    expect(hint()).toBeNull();

    act(() => {
      useAppStore.setState({
        favorites: [
          {
            jobId: "a3f3c0dc73c6476c9db95c227f9206f2",
            title: "Song",
            artist: "Artist",
            duration: null,
          },
        ],
      });
    });
    expect(hint()?.textContent).toBe(
      "Saved on this device only. Tap cloud_off to create a sync code and back up to the cloud.",
    );

    act(() => useAppStore.setState({ favoritesSyncCode: "alpha-bravo-charlie" }));
    expect(hint()).toBeNull();

    act(() =>
      useAppStore.setState({
        favoritesSyncCode: null,
        appConfig: { allow_favorites_sync: false } as never,
      }),
    );
    expect(hint()).toBeNull();
  });

  it("offers entering a code only while no code is active", () => {
    act(() => {
      useAppStore.setState({
        topSongsTab: "favorites",
        appConfig: { allow_favorites_sync: true } as never,
      });
    });
    render(<TopTracksPanel />);
    const enterItem = document.querySelector('[data-favorites-sync="enter"]')!;
    expect(enterItem.classList.contains("hidden")).toBe(false);
    act(() => useAppStore.setState({ favoritesSyncCode: "alpha-bravo-charlie" }));
    expect(enterItem.classList.contains("hidden")).toBe(true);
  });

  it("closes the code modal only when stopping sync is confirmed", async () => {
    act(() => {
      useAppStore.setState({
        topSongsTab: "favorites",
        appConfig: { allow_favorites_sync: true } as never,
        favoritesSyncCode: "alpha-bravo-charlie",
      });
    });
    render(<TopTracksPanel />);
    await userEvent.click(document.getElementById("favorites-sync-button")!);
    await userEvent.click(
      document.querySelector('[data-favorites-sync="create"]')!,
    );
    const modal = document.getElementById("favorites-sync-create-modal")!;
    const stopButton = document.getElementById("favorites-sync-create-button")!;
    expect(stopButton.textContent).toBe("Stop syncing on this device");
    expect(stopButton.classList.contains("danger-button")).toBe(true);

    const confirmModal = document.getElementById("favorites-stop-sync-modal")!;
    await userEvent.click(stopButton);
    expect(confirmModal.classList.contains("open")).toBe(true);
    expect(
      document.getElementById(confirmModal.getAttribute("aria-describedby")!)
        ?.textContent,
    ).toContain("You need the code to reconnect");
    await userEvent.click(
      document.getElementById("favorites-stop-sync-cancel")!,
    );
    expect(confirmModal.classList.contains("open")).toBe(false);
    expect(modal.classList.contains("open")).toBe(true);
    expect(h.stopFavoritesSync).not.toHaveBeenCalled();

    await userEvent.click(stopButton);
    await userEvent.click(
      document.getElementById("favorites-stop-sync-accept")!,
    );
    expect(h.stopFavoritesSync).toHaveBeenCalledOnce();
    expect(confirmModal.classList.contains("open")).toBe(false);
    expect(modal.classList.contains("open")).toBe(false);
    expect(h.createSyncCode).not.toHaveBeenCalled();
  });

  describe("entering a sync code", () => {
    const code = "alpha-bravo-charlie";
    const track = (id: string) => ({
      jobId: id,
      title: id,
      artist: "",
      duration: null,
    });
    const cloud = [track("cloud")];
    const isOpen = () =>
      document
        .getElementById("favorites-sync-enter-modal")!
        .classList.contains("open");
    const click = (id: string) =>
      userEvent.click(document.getElementById(id)!);
    const hint = () =>
      document.getElementById("favorites-sync-choice-hint")?.textContent;

    const preview = (localOnlyCount: number, room: number) => ({
      code,
      favorites: cloud,
      localOnly: Array.from({ length: localOnlyCount }, (_, i) =>
        track(`local-${i}`),
      ),
      room,
    });

    async function submitCode(
      localOnlyCount: number,
      room: number,
      lookup = Promise.resolve(preview(localOnlyCount, room)),
    ) {
      h.previewSyncCode.mockReturnValueOnce(lookup);
      act(() => {
        useAppStore.setState({
          topSongsTab: "favorites",
          appConfig: { allow_favorites_sync: true } as never,
        });
      });
      render(<TopTracksPanel />);
      await click("favorites-sync-button");
      await userEvent.click(
        document.querySelector('[data-favorites-sync="enter"]')!,
      );
      await userEvent.type(
        document.getElementById("favorites-sync-enter-input")!,
        code,
      );
      await click("favorites-sync-enter-button");
      expect(h.previewSyncCode).toHaveBeenCalledWith(code);
    }

    it("connects without a question when nothing would be lost", async () => {
      await submitCode(0, 10);
      await waitFor(() => expect(isOpen()).toBe(false));
      expect(h.connectSyncCode).toHaveBeenCalledWith(preview(0, 10));
      expect(h.combineSyncCode).not.toHaveBeenCalled();
    });

    it("combines both lists on request", async () => {
      await submitCode(2, 10);
      expect(hint()).toBe(
        "This device has 2 favorites that are not in the cloud. If you use only the cloud list, they are removed from this device.",
      );
      expect(h.connectSyncCode).not.toHaveBeenCalled();
      await click("favorites-sync-combine");
      await waitFor(() => expect(isOpen()).toBe(false));
      expect(h.combineSyncCode).toHaveBeenCalledWith(preview(2, 10));
    });

    it("uses only the cloud list on request", async () => {
      await submitCode(1, 10);
      await click("favorites-sync-use-cloud");
      expect(h.connectSyncCode).toHaveBeenCalledWith(preview(1, 10));
      expect(h.combineSyncCode).not.toHaveBeenCalled();
      expect(isOpen()).toBe(false);
    });

    it("ignores only the second click of a double-click on a choice", async () => {
      await submitCode(1, 10);
      for (const id of ["favorites-sync-use-cloud", "favorites-sync-combine"]) {
        fireEvent.click(document.getElementById(id)!, { detail: 2 });
      }
      expect(h.connectSyncCode).not.toHaveBeenCalled();
      expect(h.combineSyncCode).not.toHaveBeenCalled();
      // Keyboard activation reports a click count of 0.
      fireEvent.click(document.getElementById("favorites-sync-use-cloud")!, { detail: 0 });
      expect(h.connectSyncCode).toHaveBeenCalledOnce();
    });

    it("states how many favorites fit", async () => {
      await submitCode(12, 8);
      expect(hint()).toContain("Combining has room for 8 of them");
    });

    it("offers no combine when the cloud list is full", async () => {
      await submitCode(2, 0);
      expect(hint()).toContain("The cloud list is full");
      expect(document.getElementById("favorites-sync-combine")).toBeNull();
    });

    it("keeps the choice open when combining fails", async () => {
      h.combineSyncCode.mockRejectedValueOnce(new Error("offline"));
      await submitCode(1, 10);
      await click("favorites-sync-combine");
      expect(
        document.getElementById("favorites-sync-enter-status")?.textContent,
      ).toBe("Unable to sync favorites.");
      expect(isOpen()).toBe(true);
    });

    it.each([
      ["closes", () => click("favorites-sync-enter-close")],
      ["unmounts", async () => cleanup()],
    ])("ignores a lookup that finishes after the modal %s", async (_, leave) => {
      let finishLookup = (_value: ReturnType<typeof preview>) => {};
      const lookup = new Promise<ReturnType<typeof preview>>((resolve) => {
        finishLookup = resolve;
      });
      await submitCode(0, 10, lookup);
      await leave();
      await act(async () => finishLookup(preview(0, 10)));
      expect(h.connectSyncCode).not.toHaveBeenCalled();
    });

    it("asks again when less fits than the choice showed", async () => {
      h.combineSyncCode.mockResolvedValueOnce(preview(5, 2));
      await submitCode(5, 5);
      expect(hint()).not.toContain("Combining has room");
      await click("favorites-sync-combine");
      expect(isOpen()).toBe(true);
      expect(hint()).toContain("Combining has room for 2 of them");
    });

    it("stays open until combining finishes", async () => {
      let finishCombine = (_value: null) => {};
      h.combineSyncCode.mockReturnValueOnce(
        new Promise<null>((resolve) => {
          finishCombine = resolve;
        }),
      );
      await submitCode(1, 10);
      await click("favorites-sync-combine");
      await click("favorites-sync-enter-close");
      expect(isOpen()).toBe(true);
      await act(async () => finishCombine(null));
      expect(isOpen()).toBe(false);
    });

    it("returns to the focused code input when reopened", async () => {
      await submitCode(1, 10);
      await click("favorites-sync-enter-close");
      await click("favorites-sync-button");
      await userEvent.click(
        document.querySelector('[data-favorites-sync="enter"]')!,
      );
      expect(document.activeElement?.id).toBe("favorites-sync-enter-input");
    });
  });
});
