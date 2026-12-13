import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const urls = ["wave", "nocturne", "facade", "interior", "poppies"].map(
  (name) => "/inspiration/" + name + ".webp",
);
const picture = {
  id: "mid",
  title: "海面",
  authorName: "晨星",
  imageUrl: urls[0],
  imageUrls: urls,
  featured: true,
};
const single = {
  id: "single",
  title: "高原",
  imageUrl: "/inspiration/clouds.webp",
  authorName: "远山",
  prompt: "山顶有一座孤独的白色灯塔，夜空中有流星。",
  featured: true,
};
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

async function feed(
  page: Page,
  getPage: (offset: number) => { posts: unknown[]; hasMore?: boolean },
) {
  await page.route("**/api/v1/community/feed?*", (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get("offset"));
    return route.fulfill({
      json: {
        ok: true,
        data: { limit: 60, offset, nextOffset: offset + 60, hasMore: false, ...getPage(offset) },
      },
    });
  });
}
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

test("无提示词的公开组图也可分享当前原图，访客关闭后直接看到推荐", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  await feed(page, () => ({ posts: [picture, single] }));
  await page.goto("/?tab=explore&feed=images&unrelated=ignore#local");
  await page.getByRole("button", { name: "查看社区作品 海面" }).click();
  const dialog = page.getByRole("dialog", { name: "海面" });
  await dialog.getByLabel("查看第 5 张").click();
  await expect(dialog.getByText("复制提示词")).toHaveCount(0);
  const copy = dialog.getByRole("button", { name: "复制作品链接" });
  await copy.click();
  await expect(copy).toContainText("链接已复制");
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toBe(new URL("/?tab=explore&picture=mid&frame=5", page.url()).href);
  await page.goto(url);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
  await expect(dialog.locator(".wc-picture-view img")).toHaveAttribute("src", urls[4]!);
  await expect(dialog).toContainText("5 / 5");
  await page.keyboard.press("ArrowRight");
  await expect(dialog).toContainText("1 / 5");
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(new URL("/?tab=explore&picture=mid", page.url()).href);
  await dialog.getByRole("button", { name: "关闭作品" }).click();
  await expect(page).toHaveURL(/\?tab=explore$/);
  await expect(page.getByRole("button", { name: "推荐", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.getByRole("button", { name: "查看社区作品 高原" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "查看社区作品 高原" })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("翻页后仍能按公开编号打开未推荐的组图，剪贴板被禁用时可手动复制", async ({ page }) => {
  const offsets: number[] = [];
  await feed(page, (offset) => {
    offsets.push(offset);
    return offset === 0
      ? { posts: [single], hasMore: true }
      : offset === 60
        ? {
            posts: [
              {
                ...picture,
                featured: false,
                skipRecommendation: true,
                album: { version: 1, offset: 60, published: true },
              },
            ],
          }
        : { posts: [] };
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
    Object.defineProperty(navigator, "share", { value: () => Promise.resolve() });
    Object.defineProperty(navigator, "canShare", {
      value: () => {
        throw new Error("unsupported");
      },
    });
  });
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto("/?tab=explore&picture=mid&frame=3&page=120");
  const dialog = page.getByRole("dialog", { name: "海面" });
  await expect(dialog.locator(".wc-picture-view img")).toHaveAttribute("src", urls[2]!);
  expect(offsets.sort((a, b) => a - b)).toEqual([0, 60, 120]);
  await dialog.getByRole("button", { name: "复制作品链接" }).click();
  const manual = dialog.getByRole("textbox", { name: "手动复制作品链接" });
  await expect(manual).toHaveValue(
    new URL("/?tab=explore&picture=mid&frame=3&page=60", page.url()).href,
  );
  await expect(manual).toBeInViewport({ ratio: 1 });
  await dialog.getByRole("button", { name: "关闭链接" }).click();
  await expect(manual).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\?tab=explore$/);
  await expect(page.getByRole("button", { name: "查看社区作品 海面" })).toHaveCount(0);
});

test("撤回图片不误开相邻帖子，重试可以找到恢复的单图", async ({ page }) => {
  let found = false;
  await feed(page, () => ({ posts: found ? [single] : [picture] }));
  await page.goto("/?tab=explore&picture=single&frame=4");
  await expect(page.getByRole("alert")).toContainText("作品已撤回");
  await expect(page.getByRole("dialog").locator("img")).toHaveCount(0);
  found = true;
  await page.getByRole("dialog").getByRole("button", { name: "重试" }).click();
  await expect(
    page.getByRole("dialog", { name: "高原" }).locator(".wc-picture-view img"),
  ).toHaveAttribute("src", single.imageUrl);
});

test("公开画布与成片各有直达链接，访客沿真实输入查看，退出流程保留作品入口", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  await feed(page, () => ({ posts: [single] }));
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
  await expect(page.getByRole("button", { name: "查看社区作品 高原" })).toBeVisible();
  await expect(page).toHaveURL(/\?tab=explore$/);
});

test("原画布在矮屏与手机上查看长提示词，定位栏不会遮住详情或复制键", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await feed(page, () => ({ posts: [single] }));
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
  await feed(page, () => ({ posts: [single] }));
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
