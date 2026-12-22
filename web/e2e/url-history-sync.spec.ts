import { expect, test, type Page } from "@playwright/test";
import {
  expectToast,
  getFixtureTrack,
  getSecondFixtureTrack,
  loadTrackByDeepLink,
  waitForTrackLoaded,
} from "./helpers";

async function expectThreshold(page: Page, value: string) {
  await page.locator("#tuning").click();
  await expect(page.locator("#threshold")).toHaveValue(value);
  await page.keyboard.press("Escape");
}

test.describe("listen URL, history and tuning stay in step", () => {
  test("Back through two loaded tracks reloads the earlier one", async ({
    page,
    request,
    baseURL,
  }) => {
    const a = await getFixtureTrack(request, baseURL!);
    const b = await getSecondFixtureTrack(request, baseURL!);
    await page.goto("/");
    await page.locator(`a[data-track-id="${a.id}"]`).click();
    await waitForTrackLoaded(page);
    await page.locator('[data-tab-button="top"]').click();
    await page.locator(`a[data-track-id="${b.id}"]`).click();
    await waitForTrackLoaded(page);
    await expect(page.locator("#viz-now-playing")).toContainText(b.title!);
    // Tuning URL writes keep the entry key that route sync uses on Back/Forward.
    expect(await page.evaluate(() => window.history.state?.key)).toBeTruthy();

    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/listen/${a.id}$`));
    await expect(page.locator("#viz-now-playing")).toContainText(a.title!);
  });

  test("tuning from the URL applies when the analysis lands off Listen", async ({
    page,
    request,
    baseURL,
  }) => {
    const a = await getFixtureTrack(request, baseURL!);
    let released = false;
    await page.route(`**/api/analysis/${a.id}`, (route) =>
      released
        ? route.continue()
        : route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({ id: a.id, status: "processing", progress: 40 }),
          }),
    );
    await page.goto(`/listen/${a.id}?thresh=55`);
    await expect(page.getByRole("progressbar")).toBeVisible();
    await page.locator('[data-tab-button="top"]').click();
    await expect(page).toHaveURL(/\/$/);
    released = true;
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(/\/$/);

    await page.locator('[data-tab-button="play"]').click();
    await waitForTrackLoaded(page);
    await expect(page).toHaveURL(/[?&]thresh=55/);
    await expectThreshold(page, "55");
  });

  test("Back after a playlist skip keeps the earlier track's tuning", async ({
    page,
    request,
    baseURL,
  }) => {
    const a = await getFixtureTrack(request, baseURL!);
    const b = await getSecondFixtureTrack(request, baseURL!);
    await loadTrackByDeepLink(page, a.id, "?thresh=55");
    await page.locator('[data-tab-button="top"]').click();
    const row = page.locator(`a[data-track-id="${b.id}"]`).locator("..");
    await row.hover();
    await row.locator(".playlist-add-button").click();
    await expectToast(page, "Added to playlist");
    await page.locator('[data-tab-button="play"]').click();
    await expect(page).toHaveURL(/[?&]thresh=55/);
    await page.locator("#playlist-next").click();
    await expect(page).toHaveURL(new RegExp(`/listen/${b.id}`));
    await waitForTrackLoaded(page);

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/listen/${a.id}\\?thresh=55$`));
    await expect(page.locator("#viz-now-playing")).toContainText(a.title!);
    await waitForTrackLoaded(page);
    await expectThreshold(page, "55");
  });

  test("Back to a job that is still downloading keeps its load running", async ({
    page,
    request,
    baseURL,
  }) => {
    const a = await getFixtureTrack(request, baseURL!);
    await page.route(`**/api/analysis/${a.id}`, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ id: a.id, status: "downloading", progress: 10 }),
      }),
    );
    await page.goto(`/listen/${a.id}`);
    await expect(page.getByRole("progressbar")).toBeVisible();
    await page.locator('[data-tab-button="top"]').click();
    await page.waitForTimeout(3_500);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/listen/${a.id}$`));
    const count = page.locator(".loading-progress__count");
    await expect(count).toBeVisible();
    const seconds = Number(/(\d+)s$/.exec((await count.textContent()) ?? "")?.[1]);
    expect(seconds).toBeGreaterThanOrEqual(3);
  });

  for (const mode of ["autocanonizer", "wubmachine"]) {
    test(`Back and Forward off Listen keep ${mode} and its playback`, async ({
      page,
      request,
      baseURL,
    }) => {
      test.slow(); // the Wub Machine remix renders first
      const a = await getFixtureTrack(request, baseURL!);
      const select = page.locator("#play-mode-select");
      const playTab = page.locator('[data-tab-button="play"]');
      await page.goto("/");
      await select.selectOption(mode);
      await page.locator(`a[data-track-id="${a.id}"]`).click();
      await waitForTrackLoaded(page);
      await expect(page).toHaveURL(new RegExp(`\\?mode=${mode}$`));
      await expect(page.locator("#viz-play")).toBeEnabled({ timeout: 45_000 });
      await page.locator("#viz-play").click();

      await page.goBack();
      await expect(page).toHaveURL(/\/$/);
      await expect(playTab).toHaveClass(/is-playing/);
      await expect(select).toHaveValue(mode);

      await page.goForward();
      await expect(page).toHaveURL(new RegExp(`\\?mode=${mode}$`));
      await page.locator("#hero-title-home").click();
      await expect(page).toHaveURL(/\/$/);
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`\\?mode=${mode}$`));
      await page.goForward();
      await expect(page).toHaveURL(/\/$/);
      await expect(playTab).toHaveClass(/is-playing/);
      await expect(select).toHaveValue(mode);
    });
  }
});
