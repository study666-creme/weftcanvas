import { expect, test, type Page } from "@playwright/test";

import { mockAuthenticatedBackgroundApis } from "./authenticated-background.fixture";

// 生产反馈：后台其实很快，但界面「几分钟没反应」，用户分不清是在生成还是已经
// 失败了。任务的百分比在上游进入 running 后会长时间钉在同一个数，所以卡片必须
// 把「已经等了多久」如实说出来，并在长时间没有推进时给出明确的只读提示——绝不
// 假装成功，也绝不把还在跑的任务说成失败。

const now = new Date();
const expiresAt = new Date(now.getTime() + 60 * 60_000).toISOString();

function session() {
  return {
    user: {
      id: "07d3b269-6bc3-4dbb-b67f-28664c787f00",
      email: "creator@example.com",
      displayName: "创作者",
      createdAt: now.toISOString(),
    },
    expiresAt,
  };
}

function imageModel() {
  return {
    id: "home-image",
    label: "首页图片模型",
    description: "快速生成静帧画面",
    modality: "image",
    operation: "generate",
    order: 0,
    input: { textRequired: true, images: { min: 0, max: 2, multiple: true } },
    output: { type: "image", minCount: 1, maxCount: 1 },
    parameters: [
      {
        name: "prompt",
        label: "提示词",
        type: "string",
        required: true,
        mutuallyExclusiveWith: [],
      },
    ],
    pricing: {
      mode: "fixed",
      unit: "image",
      currency: "CNY",
      creditsPerYuan: 100,
      baseCreditMicros: 2_000_000,
      baseYuanMicros: 20_000,
      tiers: [],
    },
  };
}

function runningJob(request: Record<string, unknown>) {
  // 与生产观察到的形状一致：running + 进度钉在 48，时间戳回拨到 5 分钟前，
  // 也就是一个用户已经「等了很久」的任务。
  const startedAt = new Date(Date.now() - 5 * 60_000).toISOString();
  return {
    schemaVersion: 1,
    version: 3,
    id: "job-running-image",
    projectId: request.projectId,
    nodeId: request.nodeId,
    modelId: request.modelId,
    modelLabel: "首页图片模型",
    modality: "image",
    status: "running",
    progress: 48,
    quote: {
      id: "quote-running-image",
      modelId: request.modelId,
      modelLabel: "首页图片模型",
      modality: "image",
      quantity: 1,
      normalizedParameters: request.parameters,
      creditMicros: 2_000_000,
      credits: "2",
      yuanMicros: 20_000,
      yuan: "0.02",
      estimated: false,
      pricingUnit: "image",
      catalogVersion: "catalog-running",
      capabilityVersion: "capability-running",
      pricingVersion: "pricing-running",
      expiresAt,
    },
    artifacts: [],
    error: null,
    createdAt: startedAt,
    updatedAt: startedAt,
    startedAt,
    completedAt: null,
  };
}

async function mockRunningImageJob(page: Page) {
  await mockAuthenticatedBackgroundApis(page);
  let running = runningJob({
    projectId: "project-running",
    nodeId: "node-running",
    modelId: "home-image",
    parameters: {},
  });
  await page.route("**/api/v1/auth/session", (route) =>
    route.fulfill({ json: { ok: true, data: session() } }),
  );
  await page.route("**/api/v1/wallet", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          credits: 100,
          creditsPermanent: 100,
          dailyCredits: 0,
          creditGrantMode: "bundle",
          dailyCreditsNote: "",
          membership: { tier: null, until: null, active: false, genDiscount: null },
          lifetimeCreditsSpent: 0,
        },
      },
    }),
  );
  await page.route("**/api/v1/model-catalog**", (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          version: "catalog-running",
          capabilityVersion: "capability-running",
          pricingVersion: "pricing-running",
          fetchedAt: now.toISOString(),
          expiresAt,
          quoteAvailable: true,
          models: [imageModel()],
        },
      },
    }),
  );
  await page.route("**/api/v1/generation-quotes", (route) => {
    const request = route.request().postDataJSON();
    return route.fulfill({
      json: {
        ok: true,
        data: {
          id: "quote-running-image",
          modelId: request.modelId,
          modelLabel: "首页图片模型",
          modality: "image",
          quantity: 1,
          normalizedParameters: request.parameters,
          creditMicros: 2_000_000,
          credits: "2",
          yuanMicros: 20_000,
          yuan: "0.02",
          estimated: false,
          pricingUnit: "image",
          catalogVersion: "catalog-running",
          capabilityVersion: "capability-running",
          pricingVersion: "pricing-running",
          expiresAt,
        },
      },
    });
  });
  await page.route("**/api/v1/generation-jobs", (route) => {
    const request = route.request().postDataJSON();
    running = runningJob(request);
    return route.fulfill({ status: 202, json: { ok: true, data: running } });
  });
  // 一个处理器覆盖整条任务入口：Playwright 按注册顺序**倒序**匹配，分成几个
  // 重叠的通配路由会让 POST 被列表查询那条吃掉（结果是 202 + 列表形状 → 前端
  // 解析失败）。这里显式按方法/路径分派，语义才和真实服务一致。
  await page.route("**/api/v1/generation-jobs**", (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname.endsWith("/events")) return route.fulfill({ status: 503, body: "" });
    if (method === "POST") {
      running = runningJob(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { ok: true, data: running } });
    }
    if (/\/generation-jobs\/[^/]+$/u.test(url.pathname))
      return route.fulfill({ json: { ok: true, data: running } });
    return route.fulfill({ json: { ok: true, data: [running] } });
  });
}

test("a running job reports its real wait so a frozen percentage is not a dead end", async ({
  page,
}, testInfo) => {
  await mockRunningImageJob(page);
  await page.goto("/generate/image");

  const studio = page.locator("[data-direct-generation]");
  await studio.locator("[data-direct-prompt]").fill("一座被雨水照亮的未来城市");
  const submit = studio.locator(".wc-direct-submit");
  await expect(submit).toBeEnabled();
  await submit.click();

  // 还没有任何完成结果时展示的是完整进度卡（不是结果瓦片里的紧凑变体）。
  const tile = studio.locator(".wc-direct-progress-list [role='status']");
  await expect(tile).toBeVisible();
  // 百分比停住不重要，重要的是它把「已经等了多久」说出来了。
  await expect(tile).toContainText("48%");
  await expect(tile).toContainText(/已等待 \d+ (秒|分)/);
  // 上游已经五分钟没有推进：给出明确的只读提示，而不是无限转圈。
  await expect(tile).toContainText("生成长时间未推进");
  await expect(tile).toHaveAttribute("data-stalled", "true");
  // 尚未完成的任务绝不能显示为成功或失败。
  await expect(studio.locator("img[alt='生成的图片结果']")).toHaveCount(0);
  await expect(tile).not.toContainText("已完成");

  await page.screenshot({ path: testInfo.outputPath("direct-image-running-wait.png") });
});
