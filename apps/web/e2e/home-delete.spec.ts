import { expect, test, type Page } from "@playwright/test";

import { skipOnboardingTour } from "./onboarding.fixture";

/**
 * 首页删除入口的浏览器验证：资产库卡片、创作历史卡片、作品预览三处都要能把
 * 记录真的删掉（IndexedDB 里同步消失），而不是只写一个隐藏标记。
 */

test.beforeEach(async ({ page }) => {
  await skipOnboardingTour(page);
});

async function enterAsGuest(page: Page) {
  await page.route("**/api/v1/auth/session*", (route) =>
    route.fulfill({ json: { ok: true, data: null } }),
  );
}

/** 等首页把资产库数据库建出来之后再写种子数据，避免 open 到空库。 */
async function waitForAssetDatabase(page: Page) {
  await page.waitForFunction(async () => {
    const databases = await indexedDB.databases?.();
    return (
      databases?.some(
        (entry) => entry.name === "weftcanvas-asset-library" && (entry.version ?? 0) >= 3,
      ) ?? false
    );
  });
}

async function seedAssets(page: Page) {
  await waitForAssetDatabase(page);
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("weftcanvas-asset-library");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const now = Date.now();
    const media = {
      id: "media-e2e-1",
      name: "端到端测试图.png",
      mimeType: "image/png",
      size: 2048,
      source: "server",
      serverId: "media-e2e-1",
      width: 1024,
      height: 768,
      durationMs: null,
    };
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("assets", "readwrite");
      const store = transaction.objectStore("assets");
      store.put({
        id: "asset:media:media-e2e-1",
        kind: "image",
        name: "端到端测试图",
        prompt: "一只戴墨镜的猫",
        media,
        gallery: [],
        categoryId: null,
        source: "canvas",
        sourceId: media.id,
        createdAt: now,
        updatedAt: now,
      });
      store.put({
        id: "asset:prompt:1",
        kind: "prompt",
        name: "测试提示词",
        prompt: "一只戴墨镜的猫，赛博城市夜景",
        media: null,
        gallery: [],
        categoryId: null,
        source: "local",
        sourceId: null,
        createdAt: now,
        updatedAt: now,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  });
}

async function libraryIds(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("weftcanvas-asset-library");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const ids = await new Promise<string[]>((resolve, reject) => {
      const read = database.transaction("assets", "readonly").objectStore("assets").getAll();
      read.onsuccess = () => resolve((read.result as Array<{ id: string }>).map((item) => item.id));
      read.onerror = () => reject(read.error);
    });
    database.close();
    return ids.sort();
  });
}

async function openSeededLibrary(page: Page, tab: "assets" | "history") {
  await enterAsGuest(page);
  await page.goto(`/?tab=${tab}`);
  await expect(page.locator(".wc-home")).toBeVisible();
  await seedAssets(page);
  await page.reload();
  await expect(page.locator(".wc-home")).toBeVisible();
}

test("the asset library deletes media and prompt assets for real", async ({ page }) => {
  await openSeededLibrary(page, "assets");
  await expect.poll(() => libraryIds(page)).toEqual(["asset:media:media-e2e-1", "asset:prompt:1"]);

  // 媒体卡：缩略图右上角删除；提示词卡：操作行里的危险色按钮。
  await expect(page.locator(".wc-home-work-delete")).toHaveCount(1);
  await expect(page.locator(".wc-home-work-actions .wc-home-icon-button.is-danger")).toHaveCount(1);

  await page.locator(".wc-home-work-delete").click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("删除资产");
  await confirm.getByRole("button", { name: "删除", exact: true }).click();

  await expect(page.locator(".wc-home-work-delete")).toHaveCount(0);
  await expect.poll(() => libraryIds(page)).toEqual(["asset:prompt:1"]);

  // 提示词卡也能删，且不会顺手清掉别人的媒体。
  await page.locator(".wc-home-work-actions .wc-home-icon-button.is-danger").click();
  await expect(page.getByRole("dialog")).toContainText("删除资产");
  await page.getByRole("dialog").getByRole("button", { name: "删除", exact: true }).click();
  await expect.poll(() => libraryIds(page)).toEqual([]);
});

test("the creation history card and its preview offer the same delete", async ({ page }) => {
  await openSeededLibrary(page, "history");
  await expect(page.locator(".wc-home-work-delete")).toHaveCount(1);

  // 卡片右上角删除 → 确认「删除作品」→ 资产库记录同步消失。
  await page.locator(".wc-home-work-delete").click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText("删除作品");
  await confirm.getByRole("button", { name: "删除", exact: true }).click();
  await expect(page.locator(".wc-home-work-delete")).toHaveCount(0);
  await expect.poll(() => libraryIds(page)).toEqual(["asset:prompt:1"]);
});

test("the work preview deletes too and closes afterwards", async ({ page }) => {
  await openSeededLibrary(page, "history");
  await page
    .getByRole("button", { name: /^预览作品/ })
    .first()
    .click();
  const preview = page.getByRole("dialog", { name: /作品预览/ });
  await expect(preview).toBeVisible();

  await preview.getByRole("button", { name: "删除", exact: true }).click();
  const confirm = page.locator(".wc-confirm-dialog");
  await expect(confirm).toContainText("删除作品");
  await confirm.getByRole("button", { name: "删除", exact: true }).click();

  await expect(preview).toBeHidden();
  await expect.poll(() => libraryIds(page)).toEqual(["asset:prompt:1"]);
});

test("资产批量编辑只作用于当前筛选，保存后跨入口可见，删除需二次确认", async ({ page }, info) => {
  await enterAsGuest(page);
  await page.goto("/?tab=assets");
  await expect(page.getByText("资产库还是空的")).toBeVisible();
  await seedAssets(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("weftcanvas-asset-library");
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(["assets", "categories"], "readwrite");
          const now = Date.now();
          tx.objectStore("categories").put({
            id: "story",
            name: "小剧场",
            updatedAt: now,
            createdAt: now,
          });
          tx.objectStore("assets").put({
            id: "third",
            name: "其他提示词",
            kind: "prompt",
            prompt: "翻开",
            source: "local",
            sourceId: null,
            media: null,
            gallery: [],
            categoryId: null,
            createdAt: now,
            updatedAt: now,
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  await page.getByRole("button", { name: "批量编辑", exact: true }).click();
  await page.getByText("全选当前结果").click();
  await expect(page.getByText("已选 3 / 3")).toBeVisible();
  await page.getByRole("tab", { name: /提示词/ }).click();
  await expect(page.getByText("已选 0 / 2")).toBeVisible();
  await page.getByText("全选当前结果").click();
  await page.getByLabel("批量改名前缀").fill("霜夜");
  await page.getByLabel("批量移动到").selectOption("story");
  await expect(page.getByText(/预览 · 霜夜 01/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("home-batch.png") });
  await page.getByRole("button", { name: "应用更改" }).click();
  await expect(page.getByText("霜夜 01", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("霜夜 02", { exact: true })).toBeVisible();
  await expect(page.getByText("端到端测试图", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "批量编辑", exact: true }).click();
  await page.getByRole("button", { name: "选择资产 霜夜 02" }).click();
  await page.getByRole("button", { name: "批量删除", exact: true }).click();
  await page.getByRole("button", { name: "取消", exact: true }).click();
  expect(await libraryIds(page)).toHaveLength(3);
  await page.getByRole("button", { name: "批量删除", exact: true }).click();
  await page.getByRole("button", { name: "确认删除", exact: true }).click();
  await expect.poll(() => libraryIds(page)).toHaveLength(2);
  await page.goto("/canvas");
  await page.getByRole("navigation", { name: "编辑工具" }).getByLabel("打开资源库").click();
  const drawer = page.getByRole("dialog", { name: "资源库" });
  await drawer.getByRole("tab", { name: "资产库" }).click();
  await drawer.getByText("小剧场", { exact: true }).first().click();
  await expect(drawer.locator(".wc-asset-item")).toHaveCount(1);
  await drawer.getByText("批量编辑").click();
  await drawer.getByText("全选当前结果").click();
  await drawer.getByLabel("批量改名前缀").fill("第一幕");
  await page.screenshot({ path: info.outputPath("drawer-batch.png") });
  await drawer.getByText("应用更改").click();
  await expect(drawer.getByText("第一幕 01", { exact: true })).toBeVisible();
  await page.goto("/?tab=assets");
  await expect(page.getByText("第一幕 01", { exact: true })).toBeVisible();
});

test("工作资产库限定在本画布，改名刷新后仍在，批量删除不改变全局资产库", async ({ page }, info) => {
  await enterAsGuest(page);
  await page.setViewportSize({ width: 1140, height: 680 });
  await page.goto("/canvas");
  await page.locator(".wc-workspace-assets-trigger").click();
  const panel = page.getByRole("dialog", { name: "工作资产库" });
  for (const name of ["炎夏", "初秋"]) {
    await panel.getByLabel("新增提示词资产").click();
    await panel.getByLabel("提示词名称").fill(name);
    await panel.getByLabel("提示词内容").fill("远山与月 " + name);
    await panel.getByRole("button", { name: "保存", exact: true }).click();
    await expect(panel.getByText(name, { exact: true })).toBeVisible();
  }
  await panel.getByText("批量编辑").click();
  await panel.getByText("全选当前结果").click();
  await panel.getByLabel("批量改名前缀").fill("远山");
  await page.screenshot({ path: info.outputPath("project-batch.png") });
  await expect(panel.getByText("已选 2 / 2")).toBeVisible();
  await panel.getByText("应用更改").click();
  await expect(panel.getByText("远山 02", { exact: true })).toBeVisible();
  await page.reload();
  await page.locator(".wc-workspace-assets-trigger").click();
  await expect(panel.getByText("远山 01", { exact: true })).toBeVisible();
  await panel.getByText("批量编辑").click();
  await panel.getByText("全选当前结果").click();
  await panel.getByText("批量删除").click();
  await page.getByText("确认删除", { exact: true }).click();
  await expect(panel).toBeVisible();
  await expect(panel.locator(".wc-workspace-asset-card")).toHaveCount(0);
  await expect.poll(() => libraryIds(page)).toHaveLength(0);
});
