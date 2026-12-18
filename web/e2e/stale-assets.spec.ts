import { expect, test, type Page } from "@playwright/test";

// index.html reloads once when an /assets file fails to load, so a page cached
// before a deploy picks up the current build instead of rendering blank.

function addMissingScript(page: Page) {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const script = document.createElement("script");
        script.src = `/assets/missing-${Date.now()}.js`;
        script.onerror = () => resolve();
        document.head.append(script);
      }),
  );
}

test("a missing /assets script reloads the page once", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#app")).not.toBeEmpty();

  const reloaded = page.waitForEvent("load");
  void addMissingScript(page).catch(() => {});
  await reloaded;
  await expect(page.locator("#app")).not.toBeEmpty();
  const marker = await page.evaluate(() =>
    sessionStorage.getItem("fj-asset-reload"),
  );
  expect(Number(marker)).toBeGreaterThan(0);

  let loads = 0;
  page.on("load", () => loads++);
  await addMissingScript(page);
  await page.waitForTimeout(500);
  expect(loads).toBe(0);
});
