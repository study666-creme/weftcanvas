import { expect, test } from "@playwright/test";

test("the HTML response paints a dark startup screen before JavaScript runs", async ({ page }) => {
  await page.route(/\/(?:src\/main\.tsx|assets\/index-[^/]+\.js)(?:\?.*)?$/, (route) =>
    route.abort(),
  );
  await page.goto("/canvas");

  const bootstrap = page.locator(".wc-bootstrap-screen");
  await expect(bootstrap).toBeVisible();
  await expect(bootstrap.getByRole("progressbar", { name: "画布启动进度" })).toBeVisible();
  await expect(bootstrap.getByRole("heading", { name: "正在打开画布" })).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(
    "rgb(255, 255, 255)",
  );
});

test("restricted browser storage cannot leave the canvas on a blank screen", async ({ page }) => {
  await page.addInitScript(() => {
    const deny = () => {
      throw new DOMException("Storage disabled", "SecurityError");
    };
    Object.defineProperty(Storage.prototype, "getItem", { configurable: true, value: deny });
    Object.defineProperty(Storage.prototype, "setItem", { configurable: true, value: deny });
  });

  await page.goto("/canvas");
  await expect(page.locator(".wc-workspace")).toBeVisible({ timeout: 6_000 });
  await expect(page.locator(".wc-startup-error")).toHaveCount(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).not.toBe(
    "rgb(255, 255, 255)",
  );
});

test("a failed workspace chunk shows a recoverable startup state", async ({ page }) => {
  await page.route(
    /\/(?:src\/components\/canvas-workspace\.tsx|assets\/canvas-route-[^/]+\.js)(?:\?.*)?$/,
    (route) => route.abort(),
  );
  await page.goto("/canvas");

  const startupError = page.locator(".wc-startup-error");
  await expect(startupError).toBeVisible();
  await expect(startupError.getByRole("button", { name: "重新载入" })).toBeVisible();
});

for (const { name, viewport } of [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "mobile", viewport: { width: 390, height: 844 } },
]) {
  test(`canvas entry loader is composed and short on ${name}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    // Capture in the page: on a warm route the loader can complete before
    // three separate Playwright geometry round-trips return.
    await page.addInitScript(() => {
      const sample = () => {
        const loader = document.querySelector<HTMLElement>(".wc-canvas-entry-loader");
        const progress = loader?.querySelector<HTMLElement>(
          '[role="progressbar"][aria-label="画布进入进度"]',
        );
        const title = loader?.querySelector("h1");
        if (!loader || !progress || !title) return;
        const heading = title.getBoundingClientRect();
        const track = progress.getBoundingClientRect();
        if (!heading.height || !track.height) return;
        const start = performance.now();
        const metrics = {
          verticalGap: track.top - heading.bottom,
          overflowX: loader.scrollWidth - loader.clientWidth,
          overflowY: loader.scrollHeight - loader.clientHeight,
          duration: 0,
        };
        document.documentElement.dataset.loaderCheck = JSON.stringify(metrics);
        observer.disconnect();
        const finish = () => {
          if (document.querySelector(".wc-canvas-entry-loader")) requestAnimationFrame(finish);
          else {
            metrics.duration = performance.now() - start;
            document.documentElement.dataset.loaderCheck = JSON.stringify(metrics);
          }
        };
        requestAnimationFrame(finish);
      };
      const observer = new MutationObserver(sample);
      observer.observe(document, { childList: true, subtree: true });
    });
    await page.goto("/canvas");
    const root = page.locator("html");
    await expect(root).toHaveAttribute("data-loader-check", /verticalGap/);
    await page.screenshot({ path: testInfo.outputPath(`canvas-entry-loader-${name}.png`) });
    await expect(page.locator(".wc-canvas-entry-loader")).toHaveCount(0, { timeout: 4_000 });
    const metrics = async () => JSON.parse((await root.getAttribute("data-loader-check"))!);
    await expect.poll(async () => (await metrics()).duration).toBeGreaterThan(0);
    const dimensions = await metrics();
    expect(dimensions.overflowX).toBe(0);
    expect(dimensions.overflowY).toBe(0);
    expect(dimensions.verticalGap).toBeGreaterThan(0);
    expect(dimensions.duration).toBeLessThan(3_500);
    await expect(page.locator(".wc-workspace")).toBeVisible();
    await expect(page.locator(".wc-app")).not.toHaveClass(/wc-app--canvas-loading/);
  });
}
