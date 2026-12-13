import type { Page } from "@playwright/test";
import { expect, test } from "./zero-cost-test";
import { seedStarterCanvas } from "./starter-canvas.fixture";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ json: { ok: true, data: null } }));
  await page.addInitScript(() => {
    localStorage.setItem("weftcanvas:onboarding:v1", "done");
    localStorage.setItem("weftcanvas:theme", "dark");
    localStorage.setItem("weftcanvas:theme-mode", "manual");
  });
});

const root = (page: Page) => page.locator("html");
const canvas = async (page: Page) => {
  await expect(page.locator(".wc-workspace")).toBeVisible();
  await expect(page.locator(".wc-canvas-entry-loader")).toHaveCount(0);
};

test("guest entry, workbench tabs and canvas share one live application and palette", async ({
  page,
}) => {
  await page.goto("/?view=login");
  await expect(page.locator(".wc-auth-panel")).toBeVisible();
  await root(page).evaluate((el) => el.setAttribute("data-qa-session", "first"));
  await expect(root(page)).toHaveAttribute("data-color-scheme", "graphite");
  const palette = page.getByRole("button", { name: "切换配色" });
  await palette.click();
  const schemes = page.getByRole("group", { name: "配色方案" });
  await expect(schemes.getByRole("button")).toHaveCount(6);
  await schemes.getByRole("button", { name: "鸢尾" }).click();
  await expect(palette).toBeFocused();
  await page.getByRole("button", { name: /游客访问/ }).click();
  await expect(page.locator(".wc-home")).toBeVisible();
  await expect(root(page)).toHaveAttribute("data-color-scheme", "iris");
  await page
    .getByRole("navigation", { name: "生成入口" })
    .getByRole("link", { name: "图片生成" })
    .click();
  const studio = page.locator(".wc-direct-studio");
  await expect(studio).toHaveAttribute("data-direct-modality", "image");
  await expect(root(page)).toHaveAttribute("data-color-scheme", "iris");
  for (const [label, mode] of [
    ["视频生成", "video"],
    ["音频生成", "audio"],
  ] as const) {
    await page.getByRole("tab", { name: label }).click();
    await expect(studio).toHaveAttribute("data-direct-modality", mode);
  }
  await page.getByRole("link", { name: "打开画布" }).click();
  await canvas(page);
  await expect(root(page)).toHaveAttribute("data-color-scheme", "iris");
  await page.getByLabel("项目菜单").click();
  await page.getByRole("link", { name: "返回项目首页" }).click();
  await expect(page.locator(".wc-home")).toBeVisible();
  await expect(root(page)).toHaveAttribute("data-qa-session", "first");
  await expect(root(page)).toHaveAttribute("data-color-scheme", "iris");
  await page.goBack();
  await canvas(page);
  await expect(page.getByLabel("项目菜单")).toHaveAttribute("aria-expanded", "false");
  await expect(root(page)).toHaveAttribute("data-qa-session", "first");
});

test("login holds one HD decoder, pauses, skips and advances without replaying a segment", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
  });
  await page.goto("/?view=login");
  const video = page.locator("video.wc-auth-film");
  await expect(video).toHaveCount(1);
  await expect(video).toHaveClass(/is-ready/);
  const info = await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight]);
  expect(info).toEqual([1920, 1080]);
  const src = await video.getAttribute("src");
  await page.getByRole("button", { name: "暂停背景" }).click();
  await expect(video).toHaveJSProperty("paused", true);
  await page.getByRole("button", { name: "下一段背景" }).click();
  await expect(video).not.toHaveAttribute("src", src!);
  await expect(video).toHaveCount(1);
  await expect(video).toHaveJSProperty("paused", true);
  await page.getByRole("button", { name: "继续播放背景" }).click();
  await expect(video).toHaveJSProperty("paused", false);
  const second = await video.getAttribute("src");
  await expect
    .poll(
      () => video.evaluate((v: HTMLVideoElement) => Number.isFinite(v.duration) && v.duration > 1),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);
  await video.evaluate((v: HTMLVideoElement) => {
    v.currentTime = v.duration - 0.15;
  });
  await expect(video).not.toHaveAttribute("src", second!, { timeout: 8000 });
  await expect(video).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(video).toHaveCount(0);
  await expect(page.locator(".wc-auth-film-poster")).toBeVisible();
});

test("the mobile product tour is public and prepares a draft without running a model", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=landing");
  const tour = page.locator(".wc-entry-gate");
  await expect(tour).toBeVisible();
  await expect(tour.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator(".wc-auth-panel")).toHaveCount(0);
  await root(page).evaluate((el) => el.setAttribute("data-qa-session", "same-document"));
  const artwork = tour.getByRole("button", { name: "使用「极光之下」的示例提示词" });
  await artwork.scrollIntoViewIfNeeded();
  await expect
    .poll(() => artwork.locator("img").evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBeGreaterThan(0);
  const overflow = await root(page).evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBe(0);
  await artwork.click();
  await expect(page).toHaveURL(/\/generate\/video(?:[?]|$)/);
  await expect(page.locator(".wc-direct-studio textarea:visible").first()).toHaveValue(
    /绿蓝色极光/,
  );
  expect(new URL(page.url()).searchParams.get("autosubmit")).toBeNull();
  await expect(root(page)).toHaveAttribute("data-qa-session", "same-document");
  await page.goBack();
  await expect(tour).toBeVisible();
});

test("motion and data savers download only the first high-resolution still", async ({ page }) => {
  const movies: string[] = [];
  page.on("request", (req) => {
    if (/\/film\/.*\.(mp4|webm)/.test(req.url())) movies.push(req.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/?view=login");
  const poster = page.locator(".wc-auth-film-poster");
  await expect(poster).toBeVisible();
  await expect(poster).toHaveJSProperty("naturalWidth", 1920);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "connection", { value: { saveData: true } }),
  );
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.reload();
  await expect(poster).toBeVisible();
  await expect(page.locator("video.wc-auth-film")).toHaveCount(0);
  expect(movies).toEqual([]);
});

test("orbit applies all nine slots, restores a custom mix, and keeps independent edits", async ({
  page,
}) => {
  await seedStarterCanvas(page);
  await page.goto("/canvas");
  await canvas(page);
  await page.getByLabel("打开界面设置").click();
  await page.getByRole("button", { name: "鸢尾" }).click();
  await page.getByRole("button", { name: "应用星轨整套外观" }).click();
  const slots = [
    "color-scheme",
    "node-style",
    "chrome-style",
    "generation-effect",
    "edge-path-style",
    "edge-flow-style",
    "cursor-style",
  ];
  for (const slot of slots) await expect(root(page)).toHaveAttribute("data-" + slot, "orbit");
  await expect(page.locator(".wc-flow-shell")).toHaveAttribute("data-canvas-background", "orbit");
  await expect(page.locator(".wc-orbit-chart")).toBeVisible();
  await expect(page.locator('[data-node-port-style="orbit"]').first()).toBeAttached();
  await expect(page.locator(".wc-edge-renderer.is-orbit")).toHaveCount(2);
  await page.getByRole("button", { name: "恢复应用星轨前的外观" }).click();
  await expect(root(page)).toHaveAttribute("data-color-scheme", "iris");
  await expect(page.locator(".wc-registration-grid")).toBeVisible();
  await page.getByRole("button", { name: "应用星轨整套外观" }).click();
  await page.getByRole("button", { name: "石墨", exact: true }).click();
  await page.getByRole("button", { name: "点阵", exact: true }).click();
  await page.reload();
  await canvas(page);
  await expect(root(page)).toHaveAttribute("data-color-scheme", "graphite");
  await expect(page.getByTestId("canvas-zoom-dot-grid")).toBeVisible();
  for (const slot of slots.slice(1))
    await expect(root(page)).toHaveAttribute("data-" + slot, "orbit");
});

test("dragging at non-unit zoom moves the stroke and hit target together and is undoable", async ({
  page,
}) => {
  await seedStarterCanvas(page);
  await page.goto("/canvas");
  await canvas(page);
  const node = page.locator('[data-wc-node-id="starter-text"]');
  const edge = page.locator('.react-flow__edge[data-id="starter-edge-text"]');
  const stroke = edge.locator(".react-flow__edge-path");
  const hit = edge.locator(".react-flow__edge-interaction");
  await expect(stroke).toBeAttached();
  const before = await stroke.getAttribute("d");
  const box = (await node.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Cross XYFlow’s 2px click-vs-drag threshold before measuring displacement.
  await page.mouse.move(x + 3, y);
  await page.mouse.move(x + 93, y + 54, { steps: 10 });
  const moved = await stroke.getAttribute("d");
  expect(moved).not.toEqual(before);
  expect(await hit.getAttribute("d")).toBe(moved);
  const during = (await node.boundingBox())!;
  expect(during.x - box.x).toBeCloseTo(90, 0);
  await page.mouse.up();
  await expect(stroke).toHaveAttribute("d", moved!);
  await page.keyboard.press("Control+z");
  await expect(stroke).toHaveAttribute("d", before!);
  await expect(hit).toHaveAttribute("d", before!);
});

test("body drop previews and commits to the measured port, then undo removes only that link", async ({
  page,
}) => {
  await seedStarterCanvas(page);
  await page.goto("/?view=login");
  await page.evaluate(() => {
    const key = "weftcanvas:project-data:v1:e2e-starter-canvas";
    const board = JSON.parse(localStorage.getItem(key)!);
    board.edges = board.edges.filter((e: { source: string }) => e.source !== "starter-text");
    localStorage.setItem(key, JSON.stringify(board));
    localStorage.setItem(
      "weftcanvas:ui-preferences:v1",
      JSON.stringify({ edgePathStyle: "orbit", edgeFlowStyle: "orbit" }),
    );
  });
  await page.goto("/canvas");
  await canvas(page);
  const text = page.locator('[data-wc-node-id="starter-text"]');
  const image = page.locator('[data-wc-node-id="starter-image"]');
  await text.hover();
  const handle = text.locator(".wc-node-port-zone--right");
  await handle.hover();
  await page.mouse.down();
  const target = (await image.boundingBox())!;
  await page.mouse.move(target.x + target.width * 0.65, target.y + target.height / 2, {
    steps: 12,
  });
  const snap = page.locator(".wc-connection-preview.is-snapped");
  await expect(snap.locator(".wc-port-lock")).toBeAttached();
  const preview = await snap.locator(".wc-connection-preview-base").getAttribute("d");
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  const line = page.locator(
    '.react-flow__edge:not([data-id="starter-edge-config"]) .react-flow__edge-path',
  );
  await expect(line).toHaveAttribute("d", preview!);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
});

test("both video sources failing leaves a usable still, next control and login form", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
  });
  const requests: string[] = [];
  await page.route(/\/film\/.+\.(mp4|webm)$/, (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  await page.goto("/?view=login");
  await expect.poll(() => requests.length).toBe(2);
  await expect(page.locator(".wc-auth-film")).toHaveCount(0);
  const poster = page.locator(".wc-auth-film-poster:not(.is-incoming)");
  await expect(poster).toHaveJSProperty("naturalWidth", 1920);
  const src = await poster.getAttribute("src");
  await page.getByLabel("下一段背景").click();
  await expect(poster).not.toHaveAttribute("src", src!);
  await expect(page.locator('input[inputmode="email"]')).toBeEditable();
  await expect.poll(() => requests.length).toBe(4);
});

test("creation menu is reachable across the focus-mode edge, with pointer and keyboard", async ({
  page,
}) => {
  await page.goto("/canvas");
  await canvas(page);
  const add = page.getByRole("button", { name: "添加节点", exact: true });
  const menu = page.getByRole("menu", { name: "节点类型" });
  const world = page.locator(".wc-flow-shell > .react-flow");
  // A control focused by keyboard must not scroll the transformed world.
  await world.evaluate((el) => el.scrollTo(82, 203));
  await expect(world).toHaveJSProperty("scrollTop", 0);
  await add.focus();
  await page.keyboard.press("ArrowDown");
  await expect(add).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(add).toBeFocused();
  await expect(menu).toHaveCount(0);
  await page.mouse.click(854, 155);
  await page.keyboard.press("Tab");
  await expect(page.locator(".wc-workspace")).toHaveClass(/is-focus/);
  await page.mouse.move(10, 378);
  await expect(page.locator(".wc-workspace")).toHaveClass(/is-focus-reveal-left/);
  await add.hover();
  const tile = menu.getByRole("menuitem", { name: "添加图片节点" });
  await tile.hover();
  await expect(menu).toHaveCSS("opacity", "1");
  await tile.click();
  await expect(page.locator('.wc-node-wrap[data-node-kind="image"]')).toHaveCount(1);
  await expect(add).toHaveAttribute("aria-expanded", "false");
});

test("a pinned hand tool still saves a settled viewport without waiting for a mode change", async ({
  page,
}) => {
  await page.goto("/?view=login");
  await seedStarterCanvas(page);
  await page.goto("/canvas");
  await canvas(page);
  const viewport = () =>
    page.evaluate(() => {
      const id = localStorage.getItem("weftcanvas:active-project:v1")!;
      return JSON.parse(
        localStorage.getItem("weftcanvas:project-data:v1:" + encodeURIComponent(id))!,
      ).viewport;
    });
  const before = await viewport();
  const hand = page.getByLabel("平移画布", { exact: true });
  await hand.click();
  await page.mouse.move(802, 413);
  await page.mouse.down();
  await page.mouse.move(904, 462, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await viewport()).x - before.x)).toBeGreaterThan(85);
  await expect(page.locator(".wc-workspace")).toHaveClass(/is-space-pan/);
});
