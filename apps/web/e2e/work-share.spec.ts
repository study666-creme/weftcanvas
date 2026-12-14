import { expect, test, type Page } from "@playwright/test";
import { statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const id = "44444444-4444-4444-8444-444444444444";
const revision = "55555555-5555-4555-8555-555555555555";
const root = "/api/v1/showcase/videos/" + id;
const film = {
  id,
  title: "河流",
  author: "晨星",
  publishedAt: 100,
  width: 960,
  height: 540,
  durationMs: 7000,
  hasPoster: true,
  hasWorkflow: true,
};
const entry = "/?tab=explore&feed=videos&video=" + id;
const shape = {
  width: 320,
  height: 180,
  accent: "jade",
  settings: {},
  purposes: {},
  referenceMode: "auto",
  references: [],
};
const asset = { width: 960, height: 540, size: 1024, durationMs: null };
const canvas = {
  version: 2,
  revision,
  result: "n2",
  nodes: [
    {
      ...shape,
      id: "n0",
      title: "想法",
      kind: "text",
      prompt: "在山间找到一条河流。",
      position: { x: 0, y: 80 },
    },
    {
      ...shape,
      id: "n1",
      title: "河岸",
      kind: "image",
      asset: "a0",
      prompt: "一条河流穿过山谷。",
      position: { x: 460, y: 80 },
    },
    {
      ...shape,
      id: "n2",
      title: "终点",
      kind: "video",
      asset: "a1",
      prompt: "向前缓缓推进。",
      model: "cinema",
      references: ["n1"],
      position: { x: 920, y: 150 },
    },
  ],
  edges: [
    { source: "n0", target: "n1" },
    { source: "n1", target: "n2" },
  ],
  groups: [{ name: "构思", color: "#74a798", nodeIds: ["n0", "n1"], frame: null }],
  assets: [
    { ...asset, key: "a0", kind: "image", mimeType: "image/webp" },
    { ...asset, key: "a1", kind: "video", mimeType: "video/mp4", durationMs: 7000 },
  ],
};

test.beforeEach(async ({ page }) => {
  await page.route("**/api/v1/showcase/videos?*", (r) =>
    r.fulfill({ json: { ok: true, data: { posts: [film], nextOffset: null } } }),
  );
  await page.route("**" + root + "/poster", (r) =>
    r.fulfill({
      path: fileURLToPath(new URL("../public/inspiration/tidal.webp", import.meta.url)),
    }),
  );
  await page.route("**" + root + "/content", (r) =>
    r.fulfill({
      path: fileURLToPath(new URL("./fixtures/inspiration/tidal.mp4", import.meta.url)),
      contentType: "video/mp4",
    }),
  );
});

test("公开画布与成片各有直达链接，访客沿真实输入查看，退出流程保留作品入口", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  const plays: string[] = [];
  page.on("request", (req) => {
    if (req.url().endsWith("/content") || req.url().endsWith("/a1")) plays.push(req.url());
  });
  await page.route("**" + root, (r) =>
    r.fulfill({ json: { ok: true, data: { ...film, workflow: null, canvas } } }),
  );
  await page.route("**" + root + "/canvas/" + revision + "/a0*", (r) =>
    r.fulfill({ path: fileURLToPath(new URL("../public/inspiration/wave.webp", import.meta.url)) }),
  );
  await page.goto("/?tab=explore");
  await page.getByRole("button", { name: "查看创作流程 河流" }).click();
  const board = page.getByRole("region", { name: "只读创作画布" });
  await expect(board.locator(".react-flow__node-weftcanvas")).toHaveCount(3);
  await expect(board.locator(".react-flow__edge")).toHaveCount(2);
  await expect(board).toContainText("构思");
  await board.getByRole("button", { name: "复制画布链接" }).click();
  const href = new URL(entry + "&view=canvas", page.url()).href;
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(href);
  await page.goto(href);
  await expect(board.getByRole("button", { name: "复刻到我的画布" })).toBeVisible();
  await board.getByLabel("定位节点").selectOption("n2");
  await expect(board.getByLabel("提示词与说明")).toHaveText("向前缓缓推进。");
  await board.getByRole("button", { name: "参考图1 · 河岸" }).click();
  await expect(board.getByLabel("提示词与说明")).toHaveText("一条河流穿过山谷。");
  await page.keyboard.press("Delete");
  await expect(board.locator(".react-flow__node-weftcanvas")).toHaveCount(3);
  await expect(board.locator("textarea,[contenteditable=true]")).toHaveCount(0);
  expect(plays).toEqual([]);
  await page.getByRole("button", { name: "返回作品" }).click();
  await expect(page).toHaveURL(new URL(entry, href).href);
  await page.getByRole("button", { name: "复制作品链接" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(new URL(entry, href).href);
  await page.getByRole("button", { name: "关闭作品" }).click();
  await expect(page.getByRole("button", { name: "推荐", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "观看视频 河流" })).toBeVisible();
  await expect(page.getByRole("button", { name: "查看创作流程 河流" })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=explore$/);
});

test("原画布在矮屏与手机上查看长提示词，定位栏不会遮住详情或复制键", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const text = "沿河谷向前推进，河面倒映薄雾中的明月。".repeat(40);
  const original = {
    ...canvas,
    nodes: canvas.nodes.map((n) =>
      n.id === "n2" ? { ...n, width: 450, height: 253, prompt: text } : n,
    ),
  };
  await page.route("**" + root, (r) =>
    r.fulfill({ json: { ok: true, data: { ...film, workflow: null, canvas: original } } }),
  );
  await page.route("**" + root + "/canvas/" + revision + "/a0*", (r) =>
    r.fulfill({ path: fileURLToPath(new URL("../public/inspiration/wave.webp", import.meta.url)) }),
  );
  await page.goto(entry + "&view=canvas");
  const board = page.getByRole("region", { name: "只读创作画布" });
  const inspector = board.getByRole("region", { name: "只读节点详情" });
  for (const [width, height] of [
    [1280, 720],
    [1024, 600],
    [390, 760],
    [360, 640],
    [844, 390],
  ] as const) {
    await page.setViewportSize({ width, height });
    await board.getByLabel("定位节点").selectOption("n2");
    await expect(inspector.getByLabel("提示词与说明")).toHaveText(text);
    await expect(inspector).toHaveAttribute("data-positioned", "true");
    await expect(inspector).toHaveCSS("opacity", "1");
    await expect
      .poll(
        () =>
          board.evaluate((el) => {
            const box = el.querySelector(".wc-original-inspector")!.getBoundingClientRect();
            const top = el.querySelector(".wc-original-fork")!.getBoundingClientRect();
            const bottom = el.querySelector(".wc-original-top")!.getBoundingClientRect();
            return Math.floor(Math.min(box.top - top.bottom, bottom.top - box.bottom));
          }),
        { message: width + "×" + height + " detail must clear both bars" },
      )
      .toBeGreaterThanOrEqual(4);
    const copy = inspector.getByRole("button", { name: "复制节点文字" });
    await copy.click();
    await expect(copy).toContainText("已复制");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
    await expect
      .poll(
        () =>
          board.evaluate((el) => {
            const media = el
              .querySelector(".react-flow__node[data-id=n2]")!
              .getBoundingClientRect();
            const box = el.querySelector(".wc-original-inspector")!.getBoundingClientRect();
            return Math.max(box.top - media.bottom, box.left - media.right);
          }),
        { message: width + "×" + height + " reader must stay beside or below the media" },
      )
      .toBeGreaterThanOrEqual(4);
    await page.screenshot({ path: info.outputPath("reader-" + width + ".png") });
    await inspector.getByRole("button", { name: "展开提示词" }).click();
    await expect(inspector.getByLabel("提示词与说明")).toHaveText(text);
    await expect(inspector).toBeInViewport({ ratio: 0.99 });
    await inspector.getByRole("button", { name: "收起提示词" }).click();
    await inspector.getByRole("button", { name: "收起节点详情" }).click();
    await expect(inspector).toHaveCount(0);
  }
});

async function openOverview(page: Page, stillPrompt?: string) {
  // Real projects start far below the compact threshold: selection must
  // work on the thumbnails, not just via the node locator at bottom right.
  const graph = {
    ...canvas,
    nodes: [
      ...canvas.nodes.map((n, i) => ({
        ...n,
        prompt: n.kind === "image" ? (stillPrompt ?? n.prompt) : n.prompt,
        position: { x: i * 890, y: 0 },
      })),
      {
        ...shape,
        id: "n3",
        title: "水声",
        kind: "audio",
        asset: "a2",
        prompt: "先听水声。",
        position: { x: 2550, y: 490 },
      },
    ],
    groups: [{ ...canvas.groups[0]!, nodeIds: ["n0", "n1", "n2"] }],
    assets: [
      ...canvas.assets,
      {
        ...asset,
        key: "a2",
        kind: "audio",
        mimeType: "audio/wav",
        width: null,
        height: null,
        durationMs: 5000,
      },
    ],
  };
  const requests: string[] = [];
  await page.route("**" + root, (r) =>
    r.fulfill({ json: { ok: true, data: { ...film, workflow: null, canvas: graph } } }),
  );
  await page.route("**" + root + "/canvas/" + revision + "/**", (r) => {
    const key = r.request().url().split("/").pop()!;
    requests.push(key);
    if (key.startsWith("a0")) {
      return r.fulfill({
        path: fileURLToPath(new URL("../public/inspiration/wave.webp", import.meta.url)),
      });
    }
    if (key === "a1") {
      // A 200-only fixture cannot seek during loadedmetadata in Chromium.
      const path = fileURLToPath(new URL("./fixtures/inspiration/tidal.mp4", import.meta.url));
      const size = statSync(path).size;
      return r.fulfill({
        path,
        status: 206,
        headers: { "accept-ranges": "bytes", "content-range": `bytes 0-${size - 1}/${size}` },
        contentType: "video/mp4",
      });
    }
    return r.fulfill({ status: 404 });
  });
  await page.goto(entry + "&view=canvas");
  const board = page.getByRole("region", { name: "只读创作画布" });
  await expect(board.locator(".react-flow__node-weftcanvas")).toHaveCount(4);
  await expect(board.locator("[data-reader-overview]")).toHaveCount(4);
  const detail = board.getByRole("region", { name: "只读节点详情" });
  const node = (name: string) => board.getByRole("button", { name, exact: true });
  return { board, node, detail, requests };
}

test("按下再松开仍选中只读节点，查看与复制提示词不启动影音", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  const { board, node, detail, requests } = await openOverview(page);
  const camera = board.locator(".react-flow__viewport");
  const before = await camera.getAttribute("style");
  // Leave a paint between down and up to catch the editor's drag shield.
  await node("终点").click({ delay: 100 });
  await expect(detail.getByLabel("提示词与说明")).toHaveText("向前缓缓推进。");
  await expect(detail.getByLabel("模型与参数")).toContainText("cinema");
  await expect(node("终点")).toHaveClass(/selected/);
  await expect(detail).toHaveCSS("opacity", "1");
  await expect(camera).toHaveAttribute("style", before!);
  await node("展开提示词").click();
  await node("复制节点文字").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("向前缓缓推进。");
  await page.keyboard.press("Escape");
  await expect(node("展开提示词")).toBeVisible();
  await node("参考图1 · 河岸").click();
  await expect(detail.getByLabel("提示词与说明")).toHaveText("一条河流穿过山谷。");
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(board).toBeVisible();
  expect(requests.filter((k) => !k.startsWith("a0"))).toEqual([]);
});

test("没有原词的图片不借用下游提示词和参数，光标可见、视角不跳，平移缩放和聚焦独立", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  await page.setViewportSize({ width: 1140, height: 784 });
  const { board, node, detail, requests } = await openOverview(page, "");
  const camera = board.locator(".react-flow__viewport");
  const pose = () => camera.evaluate((el: HTMLElement) => el.style.transform);
  const pan = board.locator(".react-flow__pane");
  const zoom = () => board.getByLabel("画布缩放").getAttribute("aria-valuetext");
  const start = await pose();
  const percent = await zoom();
  await page.mouse.move(56, 302);
  await expect(page.locator("html")).toHaveClass(/has-wc-cursor/);
  await expect(pan).toHaveCSS("cursor", "grab");
  const image = node("河岸").locator("img");
  await image.hover();
  await expect(image).toHaveCSS("cursor", "pointer");
  await image.click({ delay: 95 });
  const text = detail.getByLabel("提示词与说明");
  await expect(text).toHaveCount(0);
  await expect(detail).toContainText("这张图片没有单独公开的提示词。");
  await expect(detail).not.toContainText("向前缓缓推进。");
  await expect(detail.getByLabel("模型与参数")).not.toContainText("cinema");
  await expect(node("复制节点文字")).toHaveCount(0);
  await expect(node("展开提示词")).toHaveCount(0);
  // Catch the former delayed auto-focus even if the pointer never moves.
  await page.waitForTimeout(610);
  expect(await pose()).toEqual(start);
  await node("输出视频 · 终点").click();
  await expect(node("终点")).toHaveClass(/selected/);
  await expect(text).toHaveText("向前缓缓推进。");
  await expect(text).toHaveCSS("cursor", "text");
  await expect(detail.getByLabel("模型与参数")).toContainText("cinema");
  await node("复制节点文字").click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("向前缓缓推进。");
  expect(await pose()).toEqual(start);
  await page.mouse.move(36, 284);
  await page.mouse.down();
  await page.mouse.move(113, 365, { steps: 8 });
  await page.mouse.up();
  await expect.poll(pose).not.toBe(start);
  const dragged = await pose();
  await page.mouse.wheel(0, 168);
  await expect.poll(pose).not.toBe(dragged);
  expect(await zoom()).toBe(percent);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -120);
  await page.keyboard.up("Control");
  await expect.poll(zoom).not.toBe(percent);
  await expect(detail).toBeVisible();
  await node("聚焦节点").click();
  await expect.poll(async () => (await node("终点").boundingBox())!.width).toBeGreaterThan(235);
  expect(requests.filter((key) => !key.startsWith("a0"))).toEqual([]);
});

test("静帧复现词标明来源，展开和复制只取该图正文，不混入运镜和视频参数", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  const body = "河面上的白帆，一缕月光在左上角。";
  const { node, detail, requests } = await openOverview(
    page,
    "【静帧复现词 · 按画面整理，非生成原词】\n" + body,
  );
  await node("河岸").click();
  await expect(detail).toContainText("按画面整理，非生成原词");
  await expect(detail.getByLabel("提示词与说明")).toHaveText(body);
  await expect(detail).not.toContainText("cinema");
  await node("展开提示词").click();
  await node("复制节点文字").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(body);
  await page.keyboard.press("Escape");
  await node("输出视频 · 终点").click();
  await expect(detail.getByLabel("提示词与说明")).toHaveText("向前缓缓推进。");
  await expect(detail).not.toContainText("静帧复现词");
  await node("参考图1 · 河岸").click();
  await expect(detail.getByLabel("提示词与说明")).toHaveText(body);
  expect(requests.filter((key) => !key.startsWith("a0"))).toEqual([]);
});

test("总览双击开原图，滚轮缩放与拖动只改变图片，Esc 返回原节点", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 620 });
  const { board, node, detail, requests } = await openOverview(page);
  const initial = await board.getByLabel("画布缩放").getAttribute("aria-valuetext");
  await node("河岸").dblclick({ delay: 75 });
  const viewer = page.getByRole("dialog", { name: "素材预览 · 河岸" });
  const image = viewer.getByRole("img");
  await expect(image).toBeVisible();
  await expect(viewer.locator(".wc-original-photo")).toHaveCSS("cursor", "zoom-in");
  expect(requests).toContain("a0");
  const first = (await image.boundingBox())!;
  await viewer.getByRole("button", { name: "放大图片" }).click();
  await expect.poll(async () => (await image.boundingBox())!.width).toBeGreaterThan(first.width);
  await viewer.locator(".wc-original-photo").hover();
  await page.mouse.wheel(0, -200);
  await expect
    .poll(async () => (await image.boundingBox())!.width)
    .toBeGreaterThan(first.width * 1.5);
  const before = (await image.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(620, 290, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await image.boundingBox())!.x).toBeGreaterThan(before.x + 10);
  await viewer.getByRole("button", { name: "原始大小" }).click();
  await expect(viewer.getByRole("status")).toHaveText("100%");
  await viewer.getByRole("button", { name: "适应窗口" }).click();
  await expect.poll(async () => (await image.boundingBox())!.width).toBeCloseTo(first.width, 0);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(detail.getByLabel("提示词与说明")).toHaveText("一条河流穿过山谷。");
  await expect(board.getByLabel("画布缩放")).toHaveAttribute("aria-valuetext", initial!);
  await node("放大原图").click();
  await expect(viewer).toBeVisible();
  await viewer.getByRole("button", { name: "关闭素材预览" }).click();
  await expect(detail).toBeVisible();
});

test("总览可直接播放，放大续播不叠音，双击视频不误触空白", async ({ page }) => {
  const { board, node, detail, requests } = await openOverview(page);
  const start = node("加载并播放 终点");
  await expect(start).toHaveCSS("opacity", "1");
  expect(requests).not.toContain("a1");
  await start.click({ delay: 75 });
  const inline = node("终点").locator("video");
  await expect.poll(() => inline.evaluate((v) => v.currentTime)).toBeGreaterThan(0.25);
  await expect(detail).toContainText("向前缓缓推进。");
  await node("暂停视频").click();
  await expect(inline).toHaveJSProperty("paused", true);
  const time = await inline.evaluate((v) => v.currentTime);
  expect(time).toBeGreaterThan(0.25);
  const resumed = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const listener = (e: Event) => {
          const media = e.target;
          if (media instanceof HTMLVideoElement && media.closest(".wc-original-overlay")) {
            document.removeEventListener("playing", listener, true);
            resolve(media.currentTime);
          }
        };
        document.addEventListener("playing", listener, true);
      }),
  );
  await node("预览视频").click();
  const viewer = page.getByRole("dialog", { name: "素材预览 · 终点" });
  const big = viewer.locator("video");
  await expect(big).toHaveJSProperty("controls", true);
  await expect.poll(() => big.evaluate((v) => v.currentTime)).toBeGreaterThan(time + 0.1);
  expect(await resumed).toBeGreaterThanOrEqual(time - 0.03);
  await expect(inline).toHaveJSProperty("paused", true);
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await node("收起节点详情").click();
  await node("定位全部内容").click();
  await expect(board.locator("[data-reader-overview]")).toHaveCount(4);
  await node("终点").dblclick({ delay: 60 });
  await expect(big).toBeVisible();
  await expect.poll(() => big.evaluate((v) => !v.paused && v.currentTime > 0)).toBe(true);
});

test.describe("触屏只读画布", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 760 } });
  test("双指放大原图不改变画布视口，轻触适应窗口还原", async ({ page, context, browserName }) => {
    test.skip(browserName !== "chromium", "Requires simulated multi-touch");
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { board, node, detail } = await openOverview(page);
    const camera = board.locator(".react-flow__viewport");
    const start = await camera.getAttribute("style");
    await node("河岸").tap();
    await expect(detail).toBeVisible();
    await expect(camera).toHaveAttribute("style", start!);
    await node("放大原图").tap();
    const viewer = page.getByRole("dialog", { name: "素材预览 · 河岸" });
    const img = viewer.getByRole("img");
    await expect(img).toBeVisible();
    const width = (await img.boundingBox())!.width;
    const session = await context.newCDPSession(page);
    const points = (radius: number) => [
      { x: 195 - radius, y: 380, id: 1 },
      { x: 195 + radius, y: 380, id: 2 },
    ];
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: points(36) });
    for (const r of [44, 56, 68, 80])
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: points(r) });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await session.detach();
    await expect.poll(async () => (await img.boundingBox())!.width).toBeGreaterThan(width * 1.8);
    await viewer.getByRole("button", { name: "适应窗口" }).tap();
    await expect.poll(async () => (await img.boundingBox())!.width).toBeCloseTo(width, 0);
    await viewer.getByRole("button", { name: "关闭素材预览" }).tap();
    await expect(detail).toBeVisible();
    await expect(camera).toHaveAttribute("style", start!);
  });

  test("单点小音频卡查看提示词，素材失效可重试和返回", async ({ page }) => {
    const { node, detail, requests, board } = await openOverview(page);
    const camera = board.locator(".react-flow__viewport");
    const start = await camera.getAttribute("style");
    await node("水声").tap();
    await expect(detail.getByLabel("提示词与说明")).toHaveText("先听水声。");
    await expect(camera).toHaveAttribute("style", start!);
    expect(requests).not.toContain("a2");
    await node("预览音频").tap();
    const viewer = page.getByRole("dialog", { name: "素材预览 · 水声" });
    await expect(viewer.getByRole("alert")).toContainText("素材暂时无法读取");
    const attempts = requests.length;
    await viewer.getByRole("button", { name: "重新加载" }).tap();
    await expect.poll(() => requests.length).toBeGreaterThan(attempts);
    await viewer.getByRole("button", { name: "关闭素材预览" }).tap();
    await expect(detail).toBeVisible();
  });
});

test("分享后作者撤下流程只保留成片，访客不再看到复刻入口", async ({ page }) => {
  await page.route("**" + root, (r) =>
    r.fulfill({ json: { ok: true, data: { ...film, hasWorkflow: false, workflow: null } } }),
  );
  await page.goto(entry + "&view=canvas");
  const dialog = page.getByRole("dialog", { name: "河流" });
  await expect(dialog).toContainText("作者已停止公开流程");
  await expect(dialog.getByRole("button", { name: "复制作品链接" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "复制画布链接" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "复刻到我的画布" })).toHaveCount(0);
});
