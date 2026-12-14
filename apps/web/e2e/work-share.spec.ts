import { expect, test } from "@playwright/test";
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
