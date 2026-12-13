import { expect, test, type Page } from "@playwright/test";

import { seedStarterCanvas } from "./starter-canvas.fixture";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/auth/session", (route) =>
    route.fulfill({ json: { ok: true, data: null } }),
  );
});

function companion(page: Page) {
  return page.locator(".wc-agent-companion");
}

function nodeById(page: Page, id: string) {
  return page.locator(`.react-flow__node[data-id="${id}"]`);
}

const promptShell = (page: Page) => page.locator(".wc-node-prompt-shell");

// 必须在真实点击前开始采样；只测终点看不到过渡首帧落在未布局的输入框上。
// 用中心 x、顶边 y：展开全身时按钮高度会变，但头顶不应跟着跳动。
async function traceFlight(page: Page, name: string, action: () => Promise<void>) {
  const read = await page.evaluateHandle(() => {
    function sample() {
      const rect =
        document.querySelector(".wc-agent-companion")?.getBoundingClientRect() ?? new DOMRect();
      const panel = document.querySelector(".wc-node-prompt-shell")?.getBoundingClientRect();
      return {
        time: performance.now(),
        x: rect.left + rect.width / 2,
        y: rect.top,
        height: rect.height,
        corner: panel && { x: panel.left + panel.width * 0.94, y: panel.top },
      };
    }
    const frames = [sample()];
    let stop = Infinity;
    const done = new Promise<typeof frames>((resolve) => {
      function tick() {
        frames.push(sample());
        if (performance.now() < stop) requestAnimationFrame(tick);
        else resolve(frames);
      }
      requestAnimationFrame(tick);
    });
    return () => {
      // 留出一次面板重新测量的时间，防止飞行结束后才跳到正确位置。
      stop = performance.now() + 1_200;
      return done;
    };
  });
  await action();
  const frames = await read.evaluate((finish) => finish());
  await read.dispose();
  await test.info().attach(name, { body: JSON.stringify(frames), contentType: "application/json" });
  return frames;
}

type Flight = Awaited<ReturnType<typeof traceFlight>>;
type Point = { x: number; y: number };
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function checkFlight(frames: Flight, reduced: boolean, home?: Point) {
  const start = frames[0]!;
  const end = frames.at(-1)!;
  expect(
    frames.every((p) => p.height > 0),
    "途中不消失",
  ).toBe(true);
  if (home) {
    expect(end.corner).toBeUndefined();
    expect(distance(end, home)).toBeLessThan(3);
  } else {
    expect(end.corner).toBeDefined();
    expect(Math.abs(end.x - end.corner!.x)).toBeLessThan(6);
    expect(end.y).toBeLessThan(end.corner!.y);
    expect(end.y + end.height).toBeGreaterThan(end.corner!.y);
  }

  const length = distance(start, end);
  expect(length, "目标必须确实改变").toBeGreaterThan(150);
  if (reduced) {
    // 起点可以等面板完成布局，但不应在其他位置短暂停留或逐帧滑行。
    const ready = frames.findIndex((p) =>
      end.corner ? p.corner && distance(p.corner, end.corner) < 3 : !p.corner,
    );
    const moved = frames.findIndex((p) => distance(p, start) > 5);
    expect(moved - ready, "布局完成后直接到位").toBeLessThanOrEqual(2);
    expect(Math.max(...frames.slice(moved).map((p) => distance(p, end)))).toBeLessThan(8);
    return;
  }

  let furthest = 0;
  let recoil = 0;
  let detour = 0;
  let worstJump = 0;
  for (const [i, p] of frames.entries()) {
    if (!i) continue;
    const previous = frames[i - 1]!;
    const dx = p.x - start.x;
    const dy = p.y - start.y;
    const progress = (dx * (end.x - start.x) + dy * (end.y - start.y)) / length;
    detour = Math.max(detour, Math.abs(dx * (end.y - start.y) - dy * (end.x - start.x)) / length);
    recoil = Math.max(recoil, furthest - progress);
    furthest = Math.max(furthest, progress);
    // 忙帧可能跳过多个采样点；普通帧不允许突然走完大半程。
    const dt = p.time - previous.time;
    const limit = dt > 90 ? 0.92 : dt > 45 ? 0.65 : 0.42;
    worstJump = Math.max(worstJump, distance(previous, p) / (length * limit));
  }
  expect(worstJump, "单帧位移不超过对应帧时长的限幅").toBeLessThan(1);
  expect(detour, "不绕到临时锚点").toBeLessThan(30);
  expect(recoil, "不回弹").toBeLessThan(12);
}

test.describe("companion flight", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeEach(async ({ page, baseURL }) => {
    const local = new URL(baseURL!);
    test.skip(!["127.0.0.1", "localhost", "[::1]"].includes(local.hostname), "仅运行本地资源测试");
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== local.origin) return route.abort("blockedbyclient");
      if (url.pathname === "/api/v1/auth/session") return route.fallback();
      if (url.pathname === "/api/v1/announcements") {
        return route.fulfill({ json: { ok: true, data: [] } });
      }
      if (url.pathname.startsWith("/api/")) return route.abort("blockedbyclient");
      return route.continue();
    });
  });

  for (const motion of ["no-preference", "reduce"] as const) {
    test(motion, async ({ page }) => {
      const reduced = motion === "reduce";
      await page.emulateMedia({ reducedMotion: motion });
      // 在应用挂载前明确指定全动效档；不让测试机器的低核数触发 lite。
      if (!reduced) {
        await page.addInitScript(() => {
          document.addEventListener("readystatechange", () => {
            if (document.readyState === "interactive")
              document.documentElement.dataset.wcMotion = "full";
          });
        });
      }
      await seedStarterCanvas(page);
      await page.goto("/canvas?companion=whale");
      const image = nodeById(page, "starter-image");
      const text = nodeById(page, "starter-text");
      await expect(image).toBeVisible();
      await expect(companion(page)).toBeVisible();
      const open = await traceFlight(page, "open", () => image.click());
      const close = await traceFlight(page, "close", () => page.mouse.click(40, 760));
      const reopen = await traceFlight(page, "reopen", () => image.click());
      const switchNode = await traceFlight(page, "switch", () => text.click());
      checkFlight(open, reduced);
      checkFlight(close, reduced, open[0]);
      checkFlight(reopen, reduced);
      checkFlight(switchNode, reduced);
    });
  }
});

/** 她中心 x 与输入框右端停靠位的偏差。 */
async function cornerOffset(page: Page) {
  const shellBox = await promptShell(page).boundingBox();
  const box = await companion(page).boundingBox();
  if (!shellBox || !box) return Number.POSITIVE_INFINITY;
  return Math.abs(box.x + box.width / 2 - (shellBox.x + shellBox.width - shellBox.width * 0.06));
}

/**
 * 用户 2026-10-15：「大肥鱼不准挂节点上，平时就在天上就行了，输入框点开的时候
 * 是挂在输入框上不是挂节点上的」「挂输入框右上角就行」。
 */
test("selecting a node never perches her on it — the open input box does", async ({ page }) => {
  await seedStarterCanvas(page);
  await page.goto("/canvas");
  const image = nodeById(page, "starter-image");
  await expect(image).toBeVisible();
  await expect(companion(page)).toBeVisible();
  // 初始在默认位（天上、顶部居中），不在任何节点或面板上。
  await expect(companion(page)).not.toHaveClass(/is-on-node/);
  await expect(companion(page)).not.toHaveClass(/is-docked/);

  // 选中节点 → 输入框打开 → 她趴到输入框右上角，而不是爬到这个节点上。
  await image.click();
  await expect(promptShell(page)).toBeVisible();
  await expect(companion(page)).not.toHaveClass(/is-on-node/);
  await expect(companion(page)).toHaveClass(/is-docked/);
  await expect.poll(() => cornerOffset(page), { timeout: 3_000 }).toBeLessThan(60);

  // 她的身体骑在输入框上缘（下半身被面板盖住），不是浮在面板中间。
  const shellBox = (await promptShell(page).boundingBox())!;
  const box = (await companion(page).boundingBox())!;
  expect(box.y).toBeLessThan(shellBox.y + shellBox.height * 0.5);
});

/**
 * 用户 2026-10-15：「图一打开节点输入框后 agent 位置不对，我意思是自动挂在图二的
 * 位置（输入框右上角），以前第一版就是这样」。
 *
 * 输入框翻到节点上方时，面板贴顶会把她需要的身位挤没，旧代码于是把她挂到面板**下沿**
 * ——那正好压在节点和它的功能栏上。现在翻到上方时会多留 LEDGE_PERCH_ROOM 的上边距，
 * 她永远在面板上沿探头。
 */
test("the flipped input box keeps room on its top edge for her", async ({ page }, testInfo) => {
  await seedStarterCanvas(page);
  await page.goto("/canvas");
  const image = nodeById(page, "starter-image");
  await expect(image).toBeVisible();
  await expect(companion(page)).toBeVisible();

  // 视口压矮到放不下输入框：它会翻到节点上方，并被顶边夹住（用户截图的场景）。
  await page.setViewportSize({ width: 1440, height: 560 });

  await image.click();
  const shell = promptShell(page);
  await expect(shell).toBeVisible();
  await expect(shell).toHaveAttribute("data-placement", "above");
  await expect(companion(page)).toHaveClass(/is-docked/);

  // 她会按 1Hz 跟一次面板（面板被视口变化挪过位置），所以轮询到"顶边跑到面板
  // 顶边之上"为止，而不是拍一张就比。
  await expect
    .poll(
      async () => {
        const shellBox = await shell.boundingBox();
        const box = await companion(page).boundingBox();
        if (!shellBox || !box) return Number.NEGATIVE_INFINITY;
        return Math.round(shellBox.y - box.y);
      },
      { timeout: 5_000 },
    )
    .toBeGreaterThan(6);

  const shellBox = (await shell.boundingBox())!;
  const box = (await companion(page).boundingBox())!;
  // 面板顶边之上留着她的探身位（视口边距 16 + 身位 62）。
  expect(shellBox.y).toBeGreaterThanOrEqual(78);
  // 上半身在面板顶边之上、下半身收在面板后面——不是掉到面板下沿去。
  expect(box.y).toBeLessThan(shellBox.y);
  expect(box.y + box.height).toBeGreaterThan(shellBox.y);
  expect(box.y + box.height).toBeLessThan(shellBox.y + shellBox.height * 0.6);
  await page.screenshot({ path: testInfo.outputPath("companion-on-flipped-composer.png") });
});

test("closing the input box sends her back to the sky", async ({ page }) => {
  await seedStarterCanvas(page);
  await page.goto("/canvas");
  const image = nodeById(page, "starter-image");
  await expect(image).toBeVisible();

  await image.click();
  await expect(companion(page)).toHaveClass(/is-docked/);

  // 点空白处取消选中 → 输入框关闭 → 她回默认位（天上、顶部居中）。
  await page.mouse.click(40, 760);
  await expect(promptShell(page)).toHaveCount(0);
  await expect(companion(page)).not.toHaveClass(/is-docked/, { timeout: 3_000 });
  const viewport = page.viewportSize()!;
  await expect
    .poll(
      async () => {
        const box = await companion(page).boundingBox();
        return box
          ? Math.abs(box.x + box.width / 2 - viewport.width / 2)
          : Number.POSITIVE_INFINITY;
      },
      { timeout: 3_000 },
    )
    .toBeLessThan(80);
});
