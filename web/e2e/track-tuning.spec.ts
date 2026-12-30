import { expect, test, type Page } from "@playwright/test";
import {
  expectToast,
  fetchAppConfig,
  getFixtureTrack,
  getSecondFixtureTrack,
  loadTrackByDeepLink,
  waitForTrackLoaded,
  type TopTrack,
} from "./helpers";

const TUNING = "?jb=1&thresh=42&am=nightcore";

const listenUrl = (track: TopTrack, search = "") =>
  new RegExp(`/listen/${track.id}${search.replace("?", "\\?")}$`);

async function expectLoaded(page: Page, track: TopTrack, search = "") {
  await expect(page).toHaveURL(listenUrl(track, search));
  await waitForTrackLoaded(page);
  await expect(page.locator("#viz-now-playing")).toContainText(track.title!);
}

async function setMode(page: Page, mode: string) {
  const select = page.locator("#play-mode-select");
  // The Wub Machine locks the select while its remix renders.
  await expect(select).toBeEnabled({ timeout: 90_000 });
  await select.selectOption(mode);
}

async function pickFromTop(page: Page, track: TopTrack) {
  await page.locator('[data-tab-button="top"]').click();
  await page.locator(`#top-songs a[data-track-id="${track.id}"]`).click();
}

async function addToPlaylistFromTop(page: Page, track: TopTrack) {
  await page.locator('[data-tab-button="top"]').click();
  const row = page.locator("#top-songs .top-list-item", {
    has: page.locator(`a[data-track-id="${track.id}"]`),
  });
  await row.hover();
  await row.locator(".playlist-add-button").click();
  await expectToast(page, "Added to playlist");
  await page.locator('[data-tab-button="play"]').click();
}

test.describe("a track keeps its tuning in every play mode", () => {
  let a: TopTrack;
  let b: TopTrack;

  test.beforeEach(async ({ request, baseURL }) => {
    a = await getFixtureTrack(request, baseURL!);
    b = await getSecondFixtureTrack(request, baseURL!);
  });

  for (const mode of ["autocanonizer", "wubmachine"]) {
    test(`${mode} carries tuning through a reload and back to jukebox`, async ({ page }) => {
      test.slow(); // the Wub Machine remix renders first
      await loadTrackByDeepLink(page, a.id, TUNING);
      await setMode(page, mode);
      await expect(page).toHaveURL(listenUrl(a, `?mode=${mode}`));
      await page.reload();
      await expectLoaded(page, a, `?mode=${mode}`);

      await setMode(page, "jukebox");
      await expect(page).toHaveURL(listenUrl(a, TUNING));
      await expect(page.locator("#viz-now-playing")).toContainText("(nightcore)");
      await page.locator("#tuning").click();
      await expect(page.locator("#threshold")).toHaveValue("42");
    });
  }

  test("a tuning reset stays cleared after a reload in autocanonizer", async ({ page }) => {
    await loadTrackByDeepLink(page, a.id, "?thresh=42");
    await page.locator("#favorite-toggle").click();
    await expectToast(page, "Added to Favorites");
    await page.locator("#tuning").click();
    await page.locator("#tuning-reset").click();
    await setMode(page, "autocanonizer");
    await page.reload();
    await expectLoaded(page, a, "?mode=autocanonizer");
    await setMode(page, "jukebox");
    await expect(page).toHaveURL(listenUrl(a));
  });

  test("playlist prev/next keeps changes made to a favorited entry", async ({ page }) => {
    await loadTrackByDeepLink(page, a.id);
    await page.locator("#favorite-toggle").click();
    await expectToast(page, "Added to Favorites");
    await loadTrackByDeepLink(page, a.id, TUNING);
    await setMode(page, "autocanonizer");
    await addToPlaylistFromTop(page, b);
    await page.locator("#playlist-next").click();
    await expectLoaded(page, b);
    await page.locator("#playlist-previous").click();
    await expectLoaded(page, a, "?mode=autocanonizer");
    await setMode(page, "jukebox");
    await expect(page).toHaveURL(listenUrl(a, TUNING));
  });

  test("browser Back keeps a tuning edit on the playlist entry it leaves", async ({ page }) => {
    await loadTrackByDeepLink(page, a.id, TUNING);
    await addToPlaylistFromTop(page, b);
    await page.locator("#playlist-next").click();
    await expectLoaded(page, b);
    await page.locator("#playlist-previous").click();
    await expectLoaded(page, a, TUNING);
    await page.locator("#tuning").click();
    await page.locator("#tuning-reset").click();
    await expect(page).toHaveURL(listenUrl(a, "?am=nightcore"));
    await page.goBack();
    await expectLoaded(page, b);
    await page.locator("#playlist-previous").click();
    await expectLoaded(page, a, "?am=nightcore");
  });

  test("Swing carried by an autocanonizer favorite renders after a switch to jukebox", async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto("/");
    await page.evaluate((track) => {
      const favorite = { uniqueSongId: track.id, title: track.title, artist: "", duration: null, sourceType: "youtube" };
      localStorage.setItem(
        "fj-favorites",
        JSON.stringify([{ ...favorite, tuningParams: "am=swing", playMode: "autocanonizer" }]),
      );
    }, a);
    await page.goto(`/listen/${a.id}?mode=autocanonizer`);
    await expectLoaded(page, a, "?mode=autocanonizer");
    await setMode(page, "jukebox");
    await expect(page.getByRole("progressbar", { name: "Preparing Swing mode" })).toBeVisible();
    await expect(page.locator("#play-status")).toHaveClass(/\bhidden\b/, { timeout: 180_000 });
    await expect(page).toHaveURL(listenUrl(a, "?am=swing"));
    await page.locator("#viz-play").click();
    await expect(page.locator("#viz-play")).toHaveAttribute("aria-label", "Pause");
  });
});

test.describe("a favorited track picked outside Favorites loads its saved tuning", () => {
  let a: TopTrack;
  let b: TopTrack;

  test.beforeEach(async ({ page, request, baseURL }) => {
    a = await getFixtureTrack(request, baseURL!);
    b = await getSecondFixtureTrack(request, baseURL!);
    await loadTrackByDeepLink(page, a.id, TUNING);
    await page.locator("#favorite-toggle").click();
    await expectToast(page, "Added to Favorites");
    await pickFromTop(page, b);
    await expectLoaded(page, b);
  });

  test("from Top in jukebox", async ({ page }) => {
    await page.locator('[data-tab-button="top"]').click();
    const link = page.locator(`#top-songs a[data-track-id="${a.id}"]`);
    await expect(link.locator(".favorite-tune-icon")).toBeVisible();
    await expect(link).toHaveAttribute("href", `/listen/${a.id}${TUNING}`);
    await link.click();
    await expectLoaded(page, a, TUNING);
    await expect(page.locator("#favorite-toggle")).toHaveAttribute("aria-label", "Remove from Favorites");
  });

  test("from Top in autocanonizer, which stays selected", async ({ page }) => {
    await setMode(page, "autocanonizer");
    await pickFromTop(page, a);
    await expectLoaded(page, a, "?mode=autocanonizer");
    await setMode(page, "jukebox");
    await expect(page).toHaveURL(listenUrl(a, TUNING));
  });

  test("still after the star saves only the mode outside jukebox", async ({ page }) => {
    await loadTrackByDeepLink(page, a.id);
    await setMode(page, "autocanonizer");
    await page.locator("#favorite-toggle").click();
    await expectToast(page, "Favorite updated");
    await pickFromTop(page, b);
    await expectLoaded(page, b, "?mode=autocanonizer");
    await setMode(page, "jukebox");
    await pickFromTop(page, a);
    await expectLoaded(page, a, TUNING);
  });

  test("from search", async ({ page }) => {
    await page.route("**/api/search/spotify*", (route) =>
      route.fulfill({ json: { items: [{ id: "sp-1", name: "E2E Tuned", artist: "E2E", duration: 200 }] } }),
    );
    await page.route("**/api/jobs/by-track*", async (route) =>
      route.fulfill({ response: await page.request.get(`/api/analysis/${a.id}`) }),
    );
    await page.locator('[data-tab-button="search"]').click();
    await page.locator("#search-input").fill("e2e");
    await page.locator("#search-input").press("Enter");
    await page.locator("#search-results .search-select").first().click();
    await expectLoaded(page, a, TUNING);
  });

  test("from a pasted link in autocanonizer, which stays selected", async ({ page, request, baseURL }) => {
    const config = await fetchAppConfig(request, baseURL!);
    test.skip(!config.allow_user_url, "URL uploads disabled");
    await page.route("**/api/analysis/url", async (route) =>
      route.fulfill({ response: await page.request.get(`/api/analysis/${a.id}`) }),
    );
    await setMode(page, "autocanonizer");
    await page.locator('[data-tab-button="search"]').click();
    await page.locator('[data-search-subtab="upload"]').click();
    await page.locator("#upload-youtube-input").fill("https://www.youtube.com/watch?v=abc123def45");
    await page.locator("#upload-youtube-button").click();
    await expectLoaded(page, a, "?mode=autocanonizer");
    await setMode(page, "jukebox");
    await expect(page).toHaveURL(listenUrl(a, TUNING));
    await expect(page.locator("#viz-now-playing")).toContainText("(nightcore)");
  });
});
