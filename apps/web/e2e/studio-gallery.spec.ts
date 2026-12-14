import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { skipOnboardingTour } from "./onboarding.fixture";

const id = "33333333-3333-4333-8333-333333333333";
const root = "/api/v1/showcase/videos";
const film = {
  id,
  title: "航行",
  author: "灯塔",
  publishedAt: 1797010000000,
  width: 1152,
  height: 864,
  durationMs: 7000,
  hasPoster: true,
  hasWorkflow: true,
};
const workflow = {
  version: 1,
  result: "n1",
  nodes: [
    { id: "n0", kind: "text", prompt: "在海上安静地等待一场日落。", settings: {} },
    { id: "n1", kind: "video", prompt: "慢镜头，夕阳与风帆", settings: { duration: "7" } },
  ],
  edges: [{ source: "n0", target: "n1" }],
};
const movie = fileURLToPath(new URL("./fixtures/inspiration/tidal.mp4", import.meta.url));
const coverImage = fileURLToPath(new URL("../public/inspiration/alpine.webp", import.meta.url));
test.beforeEach(async ({ page }) => {
  await skipOnboardingTour(page);
  await page.route("**/api/v1/showcase/videos?*", (route) =>
    route.fulfill({ json: { ok: true, data: { posts: [film], nextOffset: null } } }),
  );
  await page.route("**" + root + "/" + id + "/poster", (route) =>
    route.fulfill({
      path: fileURLToPath(new URL("../public/inspiration/tidal.webp", import.meta.url)),
    }),
  );
  await page.route("**" + root + "/" + id + "/content", (route) =>
    route.fulfill({ path: movie, contentType: "video/mp4" }),
  );
});

test("名句轮换在写作或手动暂停时保持静止，手动换句不打断草稿", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  await page.goto("/");
  const text = page.locator(".wc-home-quote");
  await expect(text).toBeVisible();
  const initial = await text.textContent();
  const input = page.getByRole("textbox", { name: "生成提示词" });
  await input.fill("浮光");
  await page.clock.fastForward(31000);
  await expect(text).toHaveText(initial!);
  await page.getByRole("button", { name: "暂停名句轮换" }).click();
  await page.getByRole("button", { name: "换一句", exact: true }).click();
  const paused = await text.textContent();
  expect(paused).not.toBe(initial);
  await page.mouse.move(5, 5);
  await page.clock.fastForward(31000);
  await expect(text).toHaveText(paused!);
  await page.getByRole("button", { name: "播放名句轮换" }).click();
  await page.mouse.move(5, 5);
  await page.clock.fastForward(31000);
  await expect(text).not.toHaveText(paused!);
  await expect(input).toHaveValue("浮光");
});

test("用名句和公开流程创作可撤销，逛广场返回能继续写，刷新后清空草稿", async ({ page }) => {
  await page.goto("/");
  const input = page.getByRole("textbox", { name: "生成提示词" });
  const undo = page.getByRole("button", { name: "恢复上次的提示词" });
  const quote = await page.locator(".wc-home-quote").innerText();
  await input.fill("贴着海面飞翔");
  await page.getByRole("button", { name: "用这句创作" }).click();
  await expect(input).toHaveValue(quote);
  await expect(input).toBeFocused();
  await undo.click();
  await page.getByRole("tab", { name: "音频生成" }).click();
  await page.locator('[data-section="explore"]').click();
  await expect(page).toHaveURL(/tab=explore/);
  await page.goBack();
  await expect(input).toHaveValue("贴着海面飞翔");
  await expect(page.getByRole("tab", { name: "音频生成" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.route("**" + root + "/" + id, (route) =>
    route.fulfill({ json: { ok: true, data: { ...film, workflow } } }),
  );
  await page.getByRole("button", { name: "观看视频 航行" }).click();
  await page.getByRole("button", { name: "进入创作流程" }).click();
  await page.getByRole("button", { name: "用这段文字创作" }).click();
  await expect(input).toHaveValue("慢镜头，夕阳与风帆");
  await expect(page.getByRole("tab", { name: "视频生成" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await undo.click();
  await expect(input).toHaveValue("贴着海面飞翔");
  await expect(page.getByRole("tab", { name: "音频生成" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.setViewportSize({ width: 360, height: 740 });
  const idea = page.getByRole("group", { name: "提示词灵感" }).getByRole("button").first();
  await expect(idea).toBeInViewport();
  await idea.click();
  await expect(input).toHaveValue(/^贴着海面飞翔，.+/);
  await expect(undo).toBeInViewport();
  await expect(page).not.toHaveURL(/贴着海面/);
  await page.reload();
  await expect(input).toHaveValue("");
});

test("公开成片不会出现流程入口，关闭直达链接后不会再次弹出", async ({ page }) => {
  await page.route("**" + root + "/" + id, (route) =>
    route.fulfill({ json: { ok: true, data: { ...film, hasWorkflow: false, workflow: null } } }),
  );
  await page.goto("/?tab=explore&feed=videos&video=" + id);
  const dialog = page.getByRole("dialog", { name: film.title });
  await expect(dialog.getByText("仅分享成片")).toBeVisible();
  await expect(dialog.getByText("进入创作流程")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /设置封面|更换封面/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).not.toHaveURL(/video=/);
  await expect(page).not.toHaveURL(/feed=videos/);
  await expect(page.getByRole("button", { name: "推荐", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "视频作品", exact: true }).click();
  await page.getByRole("button", { name: "仅看公开流程" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("公开流程保留播放位置，能另存独立画布且不会自动生成", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  let starts = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/generation-jobs")) starts++;
  });
  await page.route("**" + root + "/" + id, (route) =>
    route.fulfill({ json: { ok: true, data: { ...film, workflow } } }),
  );
  await page.goto("/?tab=explore&feed=videos&video=" + id);
  const video = page.locator(".wc-screen-stage video");
  await expect(video).toBeVisible();
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThan(0);
  await video.evaluate(async (v: HTMLVideoElement) => {
    v.muted = true;
    await v.play();
  });
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime))
    .toBeGreaterThan(0.25);
  const position = await video.evaluate((v: HTMLVideoElement) => {
    v.pause();
    return v.currentTime;
  });
  await page.getByText("进入创作流程", { exact: true }).click();
  await expect(page.locator(".wc-stage-node")).toHaveCount(2);
  await page.getByRole("button", { name: "1 文本", exact: true }).click();
  await expect(page.locator(".wc-screen-description")).toContainText(workflow.nodes[0]!.prompt);
  await page.getByRole("button", { name: "返回作品" }).click();
  expect(await video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(position);
  await page.getByText("进入创作流程", { exact: true }).click();
  await page.getByText("用此流程新建画布", { exact: true }).click();
  await expect(page).toHaveURL(/\/canvas$/);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  const copy = await page.evaluate(() =>
    JSON.parse(
      localStorage.getItem(
        "weftcanvas:project-data:v1:" + localStorage.getItem("weftcanvas:active-project:v1"),
      )!,
    ),
  );
  expect(copy.nodes).toHaveLength(2);
  expect(copy.edges).toHaveLength(1);
  for (const node of copy.nodes) {
    expect(["n0", "n1"]).not.toContain(node.id);
    expect(node.data).toMatchObject({ status: "idle", media: null });
  }
  expect(starts).toBe(0);
});

test("公开成片在窄屏中保持可用，降低动态效果时不会自动播放", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**" + root + "/" + id, (route) =>
    route.fulfill({ json: { ok: true, data: { ...film, workflow } } }),
  );
  await page.goto("/?tab=explore&video=" + id);
  const box = page.locator(".wc-screening");
  await expect(box).toBeVisible();
  await expect(box.getByText("进入创作流程")).toBeVisible();
  expect(await box.locator("video").evaluate((v) => v.paused)).toBe(true);
  await box.getByText("进入创作流程").click();
  await expect(box.locator(".wc-stage-node")).toHaveCount(2);
  const use = box.getByText("用这段文字创作", { exact: true });
  await use.scrollIntoViewIfNeeded();
  await expect(use).toBeInViewport();
  expect(await box.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThan(2);
  await use.click();
  await expect(page.getByRole("textbox", { name: "生成提示词" })).toHaveValue(/夕阳与风帆/);
  await expect(page.getByRole("tab", { name: "视频生成" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

async function asAuthor(page: Page) {
  const author = {
    id: "77777777-7777-4777-8777-777777777777",
    email: "maker@example.test",
    displayName: "夏屿",
    createdAt: "2026-07-22T00:00:00.000Z",
  };
  await page.route("**/api/v1/auth/session*", (route) =>
    route.fulfill({
      json: { ok: true, data: { user: author, expiresAt: "2099-08-22T00:00:00.000Z" } },
    }),
  );
}

test("已发布作品可以单独换封面：取消不写入、出错能重试、原流程仍可打开", async ({ page }) => {
  await asAuthor(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**" + root + "/" + id, (route) =>
    route.fulfill({ json: { ok: true, data: { ...film, workflow } } }),
  );
  let edits = 0;
  let publishes = 0;
  let refreshed = false;
  const fields: string[][] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith(root)) publishes++;
  });
  await page.route("**" + root + "/" + id + "/poster*", (route) => {
    if (route.request().method() === "GET") {
      if (route.request().url().includes("?v=")) refreshed = true;
      return route.fulfill({ path: coverImage });
    }
    if (route.request().method() !== "PUT") return route.abort();
    const value = route.request().postDataJSON();
    fields.push(Object.keys(value));
    expect(value.poster.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(value.poster.length).toBeLessThanOrEqual(200000);
    if (++edits === 1) return route.fulfill({ status: 503, json: { ok: false } });
    return route.fulfill({ json: { ok: true, data: film } });
  });
  await page.goto("/?tab=explore&feed=mine");
  const card = page.getByRole("button", { name: "观看视频 航行" });
  const art = card.locator("img");
  await expect(art).toBeVisible();
  await expect(art).toHaveCSS("object-fit", "contain");
  const bounds = await art.boundingBox();
  expect(bounds!.width / bounds!.height).toBeCloseTo(16 / 9, 1);
  const caption = await card.locator(".wc-art-caption").boundingBox();
  expect(caption!.y).toBeGreaterThanOrEqual(bounds!.y + bounds!.height - 1);
  await card.click();
  const dialog = page.getByRole("dialog", { name: film.title });
  const edit = dialog.getByRole("button", { name: "更换封面" });
  const save = dialog.getByRole("button", { name: "保存封面" });
  const image = dialog.getByAltText("新封面预览");
  await edit.click();
  await expect(save).toBeDisabled();
  await expect(dialog.getByAltText("当前公开封面")).toBeVisible();
  const player = dialog.locator("video");
  await player.evaluate(async (v) => {
    v.muted = true;
    await v.play();
    v.pause();
  });
  await dialog.getByRole("button", { name: "用当前帧" }).click();
  await expect(image).toBeVisible();
  await expect(player).toBeHidden();
  await dialog.getByRole("button", { name: "返回选帧" }).click();
  await expect(player).toBeVisible();
  await expect(save).toBeDisabled();
  await dialog.getByLabel("选择封面图片").setInputFiles(coverImage);
  await expect(image).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(edit).toBeVisible();
  expect(edits).toBe(0);
  await edit.click();
  const picker = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "上传封面" }).click();
  await (await picker).setFiles(coverImage);
  await expect(image).toBeVisible();
  await expect(image).toHaveCSS("object-fit", "contain");
  await save.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(image).toBeVisible();
  for (const [width, height] of [
    [840, 390],
    [320, 568],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(image).toBeInViewport();
    await expect(dialog.getByAltText("当前公开封面")).toBeInViewport();
    await expect(save).toBeInViewport({ ratio: 0.98 });
    expect(await dialog.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThan(2);
  }
  await save.click();
  await expect(dialog.getByText(/封面已更新/)).toBeVisible();
  expect(fields).toEqual([["poster"], ["poster"]]);
  expect(publishes).toBe(0);
  await expect.poll(() => refreshed).toBe(true);
  await dialog.getByText("进入创作流程").click();
  await expect(page.locator(".wc-stage-node")).toHaveCount(2);
  await page.getByRole("button", { name: "返回作品" }).click();
  await page.getByRole("button", { name: "关闭作品" }).click();
  await expect(art).toHaveAttribute("src", /poster\?v=\d+/);
});

test("没有封面的作品可从我的发布补图，保留链接并刷新卡片", async ({ page }) => {
  await asAuthor(page);
  const blank = { ...film, hasPoster: false };
  await page.route("**" + root + "?*", (route) =>
    route.fulfill({ json: { ok: true, data: { posts: [blank], nextOffset: null } } }),
  );
  await page.route("**" + root + "/" + id, (route) =>
    route.fulfill({ json: { ok: true, data: { ...blank, workflow } } }),
  );
  await page.route("**" + root + "/" + id + "/poster*", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ json: { ok: true, data: film } })
      : route.fulfill({ path: coverImage }),
  );
  await page.goto("/?tab=explore&feed=mine");
  const card = page.getByRole("button", { name: "观看视频 航行" });
  await expect(card.locator(".wc-art-placeholder")).toBeVisible();
  await card.click();
  const dialog = page.getByRole("dialog", { name: film.title });
  await dialog.getByRole("button", { name: "设置封面" }).click();
  await dialog.getByLabel("选择封面图片").setInputFiles(coverImage);
  await dialog.getByRole("button", { name: "保存封面" }).click();
  await expect(dialog.getByRole("button", { name: "更换封面" })).toBeVisible();
  await dialog.getByRole("button", { name: "关闭作品" }).click();
  await expect(card.locator("img")).toBeVisible();
  await expect(card.locator(".wc-art-placeholder")).toHaveCount(0);
});

test("创作历史发布默认只分享成片，开启流程或更换封面后需重新确认", async ({ page }) => {
  await asAuthor(page);
  await page.route("**/api/v1/media/" + id + "/content*", (route) =>
    route.fulfill({ path: movie, contentType: "video/mp4" }),
  );
  await page.route("**" + root, (route) =>
    route.fulfill({ json: { ok: true, data: { ...film, hasWorkflow: false } } }),
  );
  await page.addInitScript((id) => {
    const now = Date.now();
    const media = {
      id,
      serverId: id,
      source: "server",
      name: "original.mp4",
      mimeType: "video/mp4",
      size: 1024,
      width: 1152,
      height: 864,
      durationMs: 7000,
    };
    const project = {
      schemaVersion: 1,
      id: "project_maker",
      name: "航行",
      createdAt: now,
      updatedAt: now,
      viewport: { x: 0, y: 0, zoom: 1 },
      groups: [],
      edges: [],
      nodes: [
        {
          id: "result",
          position: { x: 0, y: 0 },
          width: 320,
          height: 240,
          type: "weftcanvas",
          data: {
            kind: "video",
            createdAt: now,
            updatedAt: now,
            body: "帆船与海浪",
            media,
            generation: { jobId: "showcase-123", parameters: {} },
          },
        },
      ],
    };
    localStorage.setItem("weftcanvas:project-data:v1:" + project.id, JSON.stringify(project));
    localStorage.setItem(
      "weftcanvas:projects:v1",
      JSON.stringify({
        version: 1,
        projects: [
          { id: project.id, name: project.name, createdAt: now, updatedAt: now, nodeCount: 1 },
        ],
      }),
    );
  }, id);
  await page.goto("/?tab=history");
  await page.getByRole("button", { name: "预览作品：帆船与海浪" }).click();
  await page.getByRole("button", { name: "发布视频", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "发布视频", exact: true });
  const toggle = dialog.getByRole("switch", { name: "公开创作流程" });
  await expect(toggle).not.toBeChecked();
  await dialog.getByRole("textbox", { name: "作品名称" }).fill(film.title);
  const consent = dialog.getByRole("checkbox");
  await consent.check();
  await toggle.check();
  await expect(consent).not.toBeChecked();
  await expect(dialog.getByText("发布视频和流程")).toBeDisabled();
  await toggle.uncheck();
  await consent.check();
  const picker = dialog.getByLabel("选择封面图片");
  await picker.setInputFiles({
    name: "broken.png",
    mimeType: "image/png",
    buffer: Buffer.from("not a picture"),
  });
  await expect(dialog.getByRole("alert")).toContainText("图片无法读取");
  await expect(dialog.getByText("仅发布视频")).toBeDisabled();
  await picker.setInputFiles(coverImage);
  const preview = dialog.getByAltText("待发布的封面");
  await expect(preview).toBeVisible();
  await expect(consent).not.toBeChecked();
  await expect(dialog.getByText(/和所选封面/)).toBeVisible();
  await consent.check();
  await dialog.getByRole("button", { name: "返回选帧" }).click();
  await expect(preview).toHaveCount(0);
  await expect(consent).not.toBeChecked();
  await picker.setInputFiles(coverImage);
  await expect(preview).toBeVisible();
  const chosen = await preview.getAttribute("src");
  await consent.check();
  const request = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(root));
  await dialog.getByText("仅发布视频").click();
  const { poster, ...rest } = (await request).postDataJSON();
  expect(!!chosen && poster === chosen).toBe(true);
  expect(rest).toMatchObject({
    workflow: null,
    mediaId: id,
    title: film.title,
  });
  await expect(dialog.getByText("已发布到灵感广场")).toBeVisible();
});
