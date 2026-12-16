import { expect, test } from "@playwright/test";
import {
  expectToast,
  getNthFixtureTrack,
  getSecondFixtureTrack,
  loadFirstTopTrack,
  loadTrackByDeepLink,
  waitForTrackLoaded,
} from "./helpers";

test.describe("playlists", () => {
  test("build a playlist, navigate it via the modal and prev/next", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    await loadFirstTopTrack(page);

    // playlist controls hidden before any playlist exists
    await expect(page.locator("#playlist-open")).toHaveClass(/is-hidden/);

    // add a second track from the top list (current track auto-seeds)
    await page.locator('[data-tab-button="top"]').click();
    const secondRow = page
      .locator(`a[data-track-id="${second.id}"]`)
      .locator("..");
    // add buttons are hover-revealed (and only rendered clickable once a
    // track is loaded, via body.playlist-add-enabled)
    await secondRow.hover();
    await secondRow.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");

    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("fj-playlist") ?? "{}"),
    );
    expect(stored.tracks).toHaveLength(2);

    // adding the same track again is a duplicate
    await secondRow.hover();
    await secondRow.locator(".playlist-add-button").click();
    await expectToast(page, "Already in playlist");

    // listen tab: controls visible, modal lists both tracks
    await page.locator('[data-tab-button="play"]').click();
    const open = page.locator("#playlist-open");
    await expect(open).not.toHaveClass(/is-hidden/);
    await expect(open).toHaveAttribute("title", "Playlist (1/2)");
    await expect(page.locator("#playlist-previous")).toBeDisabled();
    await expect(page.locator("#playlist-next")).toBeEnabled();

    await open.click();
    const modal = page.locator("#playlist-modal");
    await expect(modal).toHaveClass(/\bopen\b/);
    const items = page.locator(".playlist-item");
    await expect(items).toHaveCount(2);
    await expect(items.first()).toHaveClass(/is-current/);
    await expect(
      items.first().locator(".playlist-select"),
    ).toBeDisabled();

    // select track 2 → closes modal, loads it
    await items.nth(1).locator(".playlist-select").click();
    await expect(modal).not.toHaveClass(/\bopen\b/);
    await expect(page).toHaveURL(new RegExp(second.id));
    await waitForTrackLoaded(page);
    await expect(open).toHaveAttribute("title", "Playlist (2/2)");
    await expect(page.locator("#playlist-next")).toBeDisabled();

    // prev goes back to track 1
    await page.locator("#playlist-previous").click();
    await waitForTrackLoaded(page);
    await expect(open).toHaveAttribute("title", "Playlist (1/2)");
  });

  test("playlist skips preserve active playback in both directions", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    const firstId = await loadFirstTopTrack(page);

    await page.locator('[data-tab-button="top"]').click();
    const secondRow = page
      .locator(`a[data-track-id="${second.id}"]`)
      .locator("..");
    await secondRow.hover();
    await secondRow.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");

    await page.locator('[data-tab-button="play"]').click();
    await page.locator("#viz-play").click();
    await expect(page.locator("#viz-play")).toHaveAttribute(
      "aria-label",
      "Pause",
    );

    await page.locator("#playlist-next").click();
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(new RegExp(second.id));
    await expect(page.locator("#viz-play")).toHaveAttribute(
      "aria-label",
      "Pause",
    );

    await page.locator("#playlist-previous").click();
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(new RegExp(firstId));
    await expect(page.locator("#viz-play")).toHaveAttribute(
      "aria-label",
      "Pause",
    );
  });

  test("playlist preserves per-track play mode across prev/next", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    await loadFirstTopTrack(page);

    // Put the current (first) track into autocanonizer, then seed a playlist
    // with a second, plain (jukebox) track. The current track auto-seeds at
    // index 0, capturing its autocanonizer mode.
    await page.locator("#play-mode-select").selectOption("autocanonizer");
    await expect(page).toHaveURL(/[?&]mode=autocanonizer/);

    await page.locator('[data-tab-button="top"]').click();
    const secondRow = page
      .locator(`a[data-track-id="${second.id}"]`)
      .locator("..");
    await secondRow.hover();
    await secondRow.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");

    await page.locator('[data-tab-button="play"]').click();

    // next → the plain track loads in jukebox (no stored mode → default)
    await page.locator("#playlist-next").click();
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(new RegExp(second.id));
    await expect(page.locator("#play-mode-select")).toHaveValue("jukebox");
    await expect(page).not.toHaveURL(/[?&]mode=autocanonizer/);

    // prev → the autocanonizer track loads back in autocanonizer
    await page.locator("#playlist-previous").click();
    await waitForTrackLoaded(page);
    await expect(page.locator("#play-mode-select")).toHaveValue("autocanonizer");
    await expect(page).toHaveURL(/[?&]mode=autocanonizer/);
  });

  test("playlist applies saved favorite tuning and extras when skipping to that track", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);

    await loadTrackByDeepLink(
      page,
      second.id,
      "?jb=1&thresh=42&am=daycore",
    );
    await expect(page.locator("#viz-now-playing")).toContainText("(daycore)");
    await page.locator("#favorite-toggle").click();
    await expectToast(page, "Added to Favorites");
    const favorites = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("fj-favorites") ?? "[]"),
    );
    expect(favorites[0].tuningParams).toContain("jb=1");
    expect(favorites[0].tuningParams).toContain("thresh=42");
    expect(favorites[0].tuningParams).toContain("am=daycore");

    await loadFirstTopTrack(page);
    await page.locator('[data-tab-button="top"]').click();
    await page.locator('[data-top-subtab="favorites"]').click();
    const favoriteRow = page.locator(".favorite-row").first();
    await expect(favoriteRow.locator(".favorite-tune-icon")).toBeAttached();
    await favoriteRow.hover();
    await favoriteRow.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");

    await page.locator('[data-tab-button="play"]').click();
    await page.locator("#playlist-next").click();
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(new RegExp(second.id));
    await expect(page).toHaveURL(/[?&]jb=1/);
    await expect(page).toHaveURL(/[?&]thresh=42/);
    await expect(page).toHaveURL(/[?&]am=daycore/);
    await expect(page.locator("#viz-now-playing")).toContainText("(daycore)");
  });

  test("playlist modal: Escape closes, remove disabled for current, clear keeps current", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    const third = await getNthFixtureTrack(request, baseURL!, 2);
    await loadFirstTopTrack(page);
    await page.locator('[data-tab-button="top"]').click();
    // three tracks: removal below 2 closes the modal, so a 3-track list is
    // the smallest that keeps it open after a removal
    for (const track of [second, third]) {
      const row = page
        .locator(`a[data-track-id="${track.id}"]`)
        .locator("..");
      await row.hover();
      await row.locator(".playlist-add-button").click();
      await expectToast(page, "Added to playlist");
    }
    await page.locator('[data-tab-button="play"]').click();
    await page.locator("#playlist-open").click();
    const modal = page.locator("#playlist-modal");
    await expect(modal).toHaveClass(/\bopen\b/);

    await page.keyboard.press("Escape");
    await expect(modal).not.toHaveClass(/\bopen\b/);

    await page.locator("#playlist-open").click();
    const items = page.locator(".playlist-item");
    await expect(items).toHaveCount(3);
    await expect(items.first().locator(".playlist-remove")).toBeDisabled();
    await items.nth(2).locator(".playlist-remove").click();
    await expect(items).toHaveCount(2);

    // clearing closes the modal, hides the controls and keeps only the
    // playing track so it can be resumed later
    await page.locator("#playlist-clear").click();
    await expect(modal).not.toHaveClass(/\bopen\b/);
    await expect(page.locator("#playlist-open")).toHaveClass(/is-hidden/);
    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("fj-playlist") ?? "{}"),
    );
    expect(stored.tracks).toHaveLength(1);
    expect(stored.lastIndex).toBe(0);
  });

  test("removing below two tracks keeps the current track and hides playlist UI", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    await loadFirstTopTrack(page);
    await page.locator('[data-tab-button="top"]').click();
    const row = page
      .locator(`a[data-track-id="${second.id}"]`)
      .locator("..");
    await row.hover();
    await row.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");

    await page.locator('[data-tab-button="play"]').click();
    await page.locator("#playlist-open").click();
    const items = page.locator(".playlist-item");
    await expect(items).toHaveCount(2);
    await items.nth(1).locator(".playlist-remove").click();
    await expect(page.locator("#playlist-modal")).not.toHaveClass(/\bopen\b/);
    await expect(page.locator("#playlist-open")).toHaveClass(/is-hidden/);
    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("fj-playlist") ?? "{}"),
    );
    expect(stored.tracks).toHaveLength(1);
    expect(stored.lastIndex).toBe(0);
  });

  test("saved playlist resurfaces after reload via the status-row button", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    await loadFirstTopTrack(page);
    await page.locator('[data-tab-button="top"]').click();
    const secondRow = page
      .locator(`a[data-track-id="${second.id}"]`)
      .locator("..");
    // add buttons are hover-revealed (and only rendered clickable once a
    // track is loaded, via body.playlist-add-enabled)
    await secondRow.hover();
    await secondRow.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");

    // fresh load with no track: the saved playlist offer appears
    await page.goto("/listen");
    await expect(page).toHaveURL(/\/$/);
    await page.locator('[data-tab-button="play"]').click();
    const saved = page.locator("#saved-playlist");
    await expect(saved).not.toHaveClass(/\bhidden\b/);
    // the continue shortcut resumes at the last position (the first track)
    const cont = page.locator("#continue-listening");
    await expect(cont).not.toHaveClass(/\bhidden\b/);
    await expect(cont).toContainText("Continue listening");
    await saved.click();
    await expect(page.locator("#playlist-modal")).toHaveClass(/\bopen\b/);
    await expect(page.locator(".playlist-item")).toHaveCount(2);
    await page.keyboard.press("Escape");

    await cont.click();
    await waitForTrackLoaded(page);
    await expect(page.locator("#playlist-open")).toHaveAttribute(
      "title",
      "Playlist (1/2)",
    );
  });

  test("a single track resurfaces after reload via continue listening", async ({
    page,
  }) => {
    const trackId = await loadFirstTopTrack(page);
    const stored = await page.evaluate(() =>
      JSON.parse(localStorage.getItem("fj-playlist") ?? "{}"),
    );
    expect(stored.tracks).toHaveLength(1);
    expect(stored.tracks[0].id).toBe(trackId);

    await page.goto("/listen");
    await expect(page).toHaveURL(/\/$/);
    await page.locator('[data-tab-button="play"]').click();
    await expect(page.locator("#saved-playlist")).toHaveClass(/\bhidden\b/);
    const cont = page.locator("#continue-listening");
    await expect(cont).not.toHaveClass(/\bhidden\b/);
    await expect(cont).toContainText(stored.tracks[0].title);
    await cont.click();
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(new RegExp(`/listen/${trackId}`));
    // playlist UI stays hidden for a single track
    await expect(page.locator("#playlist-open")).toHaveClass(/is-hidden/);
  });

  test("playlist add buttons stay hidden until a track is loaded", async ({
    page,
  }) => {
    // Without a loaded track, body.playlist-add-enabled is absent and CSS
    // keeps every add button display:none — so the "Load a track before
    // starting a playlist." toast is unreachable through the UI. Pin the
    // hidden state instead.
    await page.goto("/");
    const row = page.locator("#top-songs .top-list-item").first();
    await expect(row).toBeVisible();
    expect(
      await page.evaluate(() =>
        document.body.classList.contains("playlist-add-enabled"),
      ),
    ).toBe(false);
    await row.hover();
    await expect(
      row.locator(".playlist-add-button"),
    ).toBeHidden();
  });

  test("adds search results without switching; a queued track analyzes on play", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    const firstId = await loadFirstTopTrack(page);
    await page.route("**/api/search/spotify*", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          items: [
            { id: "sp-1", name: "E2E Analyzed", artist: "E2E", duration: 200, job_id: second.id, source_provider: "youtube" },
            { id: "sp-2", name: "E2E Queued", artist: "E2E Artist", duration: 200 },
          ],
        }),
      }),
    );
    await page.route("**/api/search/youtube*", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ items: [{ id: "e2eQueued01", title: "E2E Queued video", duration: 200 }] }),
      }),
    );
    // The queued track's job cannot be created: the switch fails and is recoverable.
    const analysisPosts: unknown[] = [];
    await page.route("**/api/analysis/youtube", (route) => {
      analysisPosts.push(route.request().postDataJSON());
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ detail: "YouTube is unavailable. Please try again." }),
      });
    });

    await page.locator('[data-tab-button="search"]').click();
    await page.locator("#search-input").fill("e2e");
    await page.locator("#search-input").press("Enter");
    const rows = page.locator("#search-results .search-item");
    await expect(rows).toHaveCount(2);

    // A result with a job is added directly; playback and results stay.
    await rows.nth(0).hover();
    await rows.nth(0).locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");
    await expect(rows).toHaveCount(2);

    // A result without a job opens the YouTube matches; adding one resets search.
    await rows.nth(1).hover();
    await rows.nth(1).locator(".playlist-add-button").click();
    await expect(page.locator("#search-hint")).toHaveText("Step 2: Choose the closest YouTube match.");
    await rows.first().hover();
    await rows.first().locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");
    await expect(page.locator("#search-input")).toHaveValue("");
    await expect(page.locator("#search-results")).toHaveText("Search results will appear here.");
    await expect(page).toHaveURL(/\/search$/);
    expect(analysisPosts).toHaveLength(0);

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("fj-playlist") ?? "{}"));
    expect(stored.tracks.map((track: { id: string }) => track.id)).toEqual([firstId, second.id, "e2eQueued01"]);
    expect(stored.tracks[2]).toMatchObject({ title: "E2E Queued", artist: "E2E Artist", sourceType: "youtube", queued: true });

    // Playing the queued entry creates its job with the Spotify title and artist.
    await page.locator('[data-tab-button="play"]').click();
    await page.locator("#playlist-open").click();
    await page.locator(".playlist-item").nth(2).locator(".playlist-select").click();
    await expect(page.locator("#analysis-status")).toContainText("YouTube is unavailable", { timeout: 30_000 });
    expect(analysisPosts).toEqual([{ youtube_id: "e2eQueued01", title: "E2E Queued", artist: "E2E Artist" }]);
    // A track without a job keeps its source id out of the URL.
    await expect(page).toHaveURL(/\/listen(\?|$)/);

    // The error screen links back to the playlist; the failed entry can be removed.
    const playlistButton = page.locator("#saved-playlist");
    await expect(playlistButton).toHaveText("Playlist");
    await playlistButton.click();
    const items = page.locator(".playlist-item");
    await expect(items.nth(0)).toHaveClass(/is-current/);
    await items.nth(2).locator(".playlist-remove").click();
    await expect(items).toHaveCount(2);
    // The current entry's load failed with the switch, so it can be picked again.
    await items.nth(0).locator(".playlist-select").click();
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(new RegExp(`/listen/${firstId}`));
  });

  test("playing another track in a playlist names the replaced entry", async ({
    page,
    request,
    baseURL,
  }) => {
    const second = await getSecondFixtureTrack(request, baseURL!);
    const third = await getNthFixtureTrack(request, baseURL!, 2);
    await loadFirstTopTrack(page);
    await page.locator('[data-tab-button="top"]').click();
    const secondRow = page.locator(`a[data-track-id="${second.id}"]`).locator("..");
    await secondRow.hover();
    await secondRow.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");

    const firstTitle = await page.evaluate(
      () => JSON.parse(localStorage.getItem("fj-playlist") ?? "{}").tracks[0].title,
    );
    await page.locator(`a[data-track-id="${third.id}"]`).click();
    await expectToast(page, `Replaced ${firstTitle} in playlist`);
  });
});
