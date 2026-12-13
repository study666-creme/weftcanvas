import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, baseURL }) => {
  const local = new URL(baseURL!);
  test.skip(!["127.0.0.1", "localhost", "[::1]"].includes(local.hostname), "仅运行本地资源测试");
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== local.origin) return route.abort("blockedbyclient");
    if (url.pathname === "/api/v1/auth/session") {
      return route.fulfill({ json: { ok: true, data: null } });
    }
    if (url.pathname === "/api/v1/announcements") {
      return route.fulfill({ json: { ok: true, data: [] } });
    }
    if (url.pathname.startsWith("/api/")) return route.abort("blockedbyclient");
    return route.continue();
  });
});

async function openWhale(page: Page) {
  await page.goto("/canvas?companion=whale");
  const button = page.locator(".wc-agent-companion");
  const model = button.locator(".wc-whale-model");
  const atlas = model.locator("img.wc-whale-atlas");
  await expect(button).toHaveAttribute("data-whale-mode", "head");
  await expect(model).toHaveCount(1);
  await expect(model).toHaveAttribute("data-face", "idle");
  await expect(model).toHaveAttribute("data-blink", /^(true|false)$/);
  await expect(atlas).toHaveCount(1);
  await expect(atlas).toHaveAttribute("src", "/agent/whale-girl/poses-ink.webp");
  await expect(atlas).toBeVisible();
  await expect(atlas).toHaveJSProperty("naturalWidth", 680);
  await expect(atlas).toHaveJSProperty("naturalHeight", 1456);
  await expect(button.locator(".wc-whale-eyes, canvas")).toHaveCount(0);
  await button.hover();
  return { button, model, atlas };
}

test("右键投喂切换鼓腮表情，头部和全身复用同一张鲸鱼娘图集", async ({ page }) => {
  const { button, model, atlas } = await openWhale(page);
  const original = await atlas.evaluateHandle((node) => node);
  await button.click({ button: "right" });
  await expect(model).toHaveAttribute("data-face", "feed");
  await expect(button).toHaveAttribute("data-whale-mode", "full");
  expect(await atlas.evaluate((node, before) => node === before, original)).toBe(true);
  await original.dispose();
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect(button).toHaveAttribute("data-whale-mode", "head");
  await expect(model).toHaveAttribute("data-face", "idle");
});

test("点击鲸鱼娘打开画布 Agent 并显示配套头像，收起后恢复头部", async ({ page }) => {
  const { button } = await openWhale(page);
  const drawer = page.getByRole("dialog", { name: "画布 Agent" });
  await expect(drawer).toBeHidden();
  await button.click();
  await expect(drawer).toBeVisible();
  await expect(button).toHaveAttribute("data-whale-mode", "full");
  const portrait = drawer.locator('img[src="/agent/whale-girl/portrait-ink.webp"]');
  await expect(portrait).toBeVisible();
  await expect
    .poll(() => portrait.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await drawer.getByRole("button", { name: "收起 Agent" }).click();
  await expect(drawer).toBeHidden();
  await expect(button).toHaveAttribute("data-whale-mode", "head");
});

test.describe("鲸鱼娘侧脸", () => {
  test.use({ deviceScaleFactor: 2, reducedMotion: "no-preference" });

  test("左右转头与眨眼只切换整格，保持脸部比例", async ({ page }, testInfo) => {
    const { button, model, atlas } = await openWhale(page);
    const box = (await button.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const column = () =>
      atlas.evaluate((img) => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(img).transform);
        return (-matrix.m41 / img.clientWidth) * 5;
      });
    await expect(model).toHaveAttribute("data-blink", "true");
    const clip = { x: x - 76, y: 0, width: 152, height: 108 };
    for (const [name, offset, col] of [
      ["left", -245, 0],
      ["center", 0, 2],
      ["right", 245, 4],
    ] as const) {
      await page.mouse.move(x + offset, y + 90);
      await expect.poll(column).toBeCloseTo(col);
      await page.screenshot({ path: testInfo.outputPath(name + ".png"), clip });
      if (name === "center") {
        await page.screenshot({ path: testInfo.outputPath("canvas.png") });
      }
    }
    // 停在最右边闭眼的那一帧。只有纵向偏移变一行，横向仍是同一整列。
    const closed = await atlas.evaluate((img) => {
      const animation = img
        .getAnimations()
        .find((item) => item instanceof CSSAnimation && item.animationName === "wc-whale-blink")!;
      animation.pause();
      animation.currentTime = Number(animation.effect!.getTiming().duration) * 0.955;
      return getComputedStyle(img).translate;
    });
    expect(closed).toContain("-12.5%");
    expect(await column()).toBeCloseTo(4);
    await page.screenshot({ path: testInfo.outputPath("blink.png"), clip });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(model).toHaveAttribute("data-blink", "false");
    await expect.poll(column).toBeCloseTo(2);
  });

  test("贴在抽屉边缘时露出完整双眼，侧脸也有独立的闭眼帧", async ({ page }, testInfo) => {
    const { button, model } = await openWhale(page);
    await page.getByLabel("切换主题").click();
    await expect(page.locator(".wc-app")).toHaveAttribute("data-theme", "light");
    await button.click();
    const drawer = page.getByRole("dialog", { name: "画布 Agent" });
    await expect(drawer).toBeVisible();
    await expect(button).toHaveAttribute("data-whale-mode", "full");
    await button.dragTo(drawer, { targetPosition: { x: 90, y: 320 } });
    await expect(button).toHaveClass(/is-peeking/);
    await expect(model).toHaveAttribute("data-face", "side");
    await expect(model).toHaveAttribute("data-blink", "true");
    const wall = (await drawer.boundingBox())!.x;
    const box = (await model.boundingBox())!;
    expect((wall - box.x) / box.width).toBeGreaterThan(0.62);
    await page.screenshot({
      path: testInfo.outputPath("peek.png"),
      clip: { x: wall - 142, y: box.y - 30, width: 194, height: 138 },
    });
  });
});

test("拖动鲸鱼娘时切换惊慌表情，松开后留在落点且不误开抽屉", async ({ page }) => {
  const { button, model } = await openWhale(page);
  const start = await button.boundingBox();
  if (!start) throw new Error("鲸鱼娘按钮不可见");
  const x = start.x + start.width / 2;
  const y = start.y + start.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  try {
    await page.mouse.move(x - 160, y + 180, { steps: 8 });
    await expect(button).toHaveClass(/is-dragging/);
    await expect(model).toHaveAttribute("data-face", "shock");
  } finally {
    await page.mouse.up();
  }
  await expect(model).toHaveAttribute("data-face", "idle");
  await expect
    .poll(async () => (await button.boundingBox())?.y ?? 0)
    .toBeGreaterThan(start.y + 140);
  await expect(page.getByRole("dialog", { name: "画布 Agent" })).toBeHidden();
});

test("减少动态效果时鲸鱼娘不自动眨眼或播放常驻动画", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  const { button, model } = await openWhale(page);
  await expect(model).toHaveAttribute("data-blink", "false");
  // Sample changes, not just a single frame between two blinks.
  const changes = await model.evaluateHandle((node) => {
    let blinked = false;
    const observer = new MutationObserver(() => {
      if (node.getAttribute("data-blink") === "true") blinked = true;
    });
    observer.observe(node, { attributes: true, attributeFilter: ["data-blink"] });
    return () => {
      observer.disconnect();
      return blinked;
    };
  });
  await page.clock.fastForward(15_000);
  expect(await changes.evaluate((stop) => stop())).toBe(false);
  await changes.dispose();
  const ambient = await button.evaluate((element) =>
    element
      .getAnimations({ subtree: true })
      .filter((animation) => animation.effect?.getTiming().iterations === Infinity)
      .map((animation) =>
        animation instanceof CSSAnimation ? animation.animationName : animation.id,
      ),
  );
  expect(ambient).toEqual([]);
});
