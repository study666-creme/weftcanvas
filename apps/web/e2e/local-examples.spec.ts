import { expect, test } from "./zero-cost-test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: { ok: false } }));
  await page.addInitScript(() => {
    localStorage.setItem("weftcanvas:onboarding:v1", "done");
  });
});

test("sample workflows restore their media locally without login or generation", async ({
  page,
}) => {
  const exampleRequests: string[] = [];
  page.on("request", (request) => {
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith(".zip")) exampleRequests.push(pathname);
  });
  await page.goto("/");
  const sample = (name: string) => page.getByRole("button", { name: `打开示例 ${name}` });
  await expect(sample("海上末班车")).toBeVisible();
  await expect(sample("追光档案")).toBeVisible();
  expect(exampleRequests).toEqual([]);

  const nodes = page.locator(".react-flow__node-weftcanvas");
  const edges = page.locator(".react-flow__edge");
  const active = () => page.evaluate(() => localStorage.getItem("weftcanvas:active-project:v1"));
  const loadedImages = () =>
    nodes
      .locator("img")
      .evaluateAll(
        (images: HTMLImageElement[]) =>
          images.filter((img) => img.currentSrc.startsWith("blob:") && img.naturalWidth > 0).length,
      );

  await sample("海上末班车").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/canvas/);
  await expect(nodes).toHaveCount(6);
  await expect(edges).toHaveCount(6);
  await expect.poll(loadedImages).toBeGreaterThanOrEqual(3);
  const coast = await active();
  expect(coast).toBeTruthy();

  await page.goto("/");
  await sample("追光档案").click();
  await expect(page).toHaveURL(/\/canvas/);
  await expect(nodes).toHaveCount(6);
  await expect(edges).toHaveCount(6);
  await expect.poll(loadedImages).toBeGreaterThanOrEqual(4);
  const orbit = await active();
  expect(orbit).toBeTruthy();
  expect(orbit).not.toBe(coast);
  await page.reload();
  await expect(nodes).toHaveCount(6);
  await expect.poll(loadedImages).toBeGreaterThanOrEqual(4);
  expect(await active()).toBe(orbit);
  expect(exampleRequests).toEqual([
    "/examples/coast.weftcanvas-backup.zip",
    "/examples/orbit.weftcanvas-backup.zip",
  ]);
});

test("a missing backup keeps the shelf recoverable", async ({ page }) => {
  await page.route("**/examples/coast.weftcanvas-backup.zip", (route) =>
    route.fulfill({ status: 404 }),
  );
  await page.goto("/");
  const sample = page.getByRole("button", { name: "打开示例 海上末班车" });
  await sample.click();
  await expect(page.getByText("示例暂时无法打开，请重试")).toBeVisible();
  await expect(sample).toBeEnabled();
  await expect(page.locator(".react-flow__node")).toHaveCount(0);
  await page.unroute("**/examples/coast.weftcanvas-backup.zip");
  await sample.click();
  await expect(page.locator(".react-flow__node")).toHaveCount(6);
});
