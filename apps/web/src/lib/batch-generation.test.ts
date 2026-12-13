import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicGenerationJob, PublicModel } from "@weftcanvas/contracts";

import { createCanvasNode } from "./node-factory";
import { CanvasApiError, createGenerationQuote, submitGenerationJob } from "./api-client";
import {
  quoteBatchGeneration,
  resolveBatchGenerationPlans,
  submitBatchGeneration,
  totalBatchQuoteCreditMicros,
  type BatchGenerationPlan,
} from "./batch-generation";
import { useCanvasStore } from "../state/canvas-store";
import { useGenerationStore } from "../state/generation-store";

// 只替换网络函数，保留真实 CanvasApiError 以便错误分支按 instanceof 命中。
vi.mock("./api-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./api-client")>();
  return {
    ...actual,
    createGenerationQuote: vi.fn(),
    submitGenerationJob: vi.fn(),
  };
});

// 余额快照刷新走真实 API，测试里替换成空操作。
vi.mock("../state/wallet-store", () => ({
  useWalletStore: { getState: () => ({ loadSummary: vi.fn(async () => undefined) }) },
}));

function imageModel(id: string): PublicModel {
  return {
    id,
    label: `模型 ${id}`,
    modality: "image",
    parameters: [],
    output: { minCount: 1, maxCount: 1 },
    input: { textRequired: true },
    pricing: { mode: "per-request", creditMicros: 0 },
  } as unknown as PublicModel;
}

function modelsByModality(models: readonly PublicModel[]) {
  return { image: models, video: [], audio: [], text: [] };
}

function generationNode(
  id: string,
  kind: "image" | "video" | "audio" | "text",
  overrides?: {
    body?: string;
    modelId?: string | null;
    jobStatus?: string | null;
  },
) {
  const node = createCanvasNode(kind, { x: 0, y: 0 });
  node.id = id;
  node.data.body = overrides?.body ?? "";
  node.data.generation.modelId = overrides?.modelId ?? null;
  node.data.generation.jobStatus = (overrides?.jobStatus ?? null) as never;
  return node;
}

async function plansFor(nodeIds: readonly string[], models: readonly PublicModel[]) {
  return resolveBatchGenerationPlans(nodeIds, modelsByModality(models));
}

describe("resolveBatchGenerationPlans", () => {
  beforeEach(() => {
    useCanvasStore.setState({
      nodes: [],
      edges: [],
      groups: [],
      past: [],
      future: [],
      transactionBase: null,
      clipboard: null,
      activeToolbarNodeId: null,
      saveState: "saved",
      viewport: { x: 0, y: 0, zoom: 0.9 },
    });
  });

  it("为每个可用节点构建独立计划，并逐个说明不可用节点的原因", async () => {
    useCanvasStore.setState({
      nodes: [
        generationNode("text", "text", { body: "正文" }),
        generationNode("ready", "image", { body: "一只猫", modelId: "model-a" }),
        generationNode("custom", "image", { body: "一只猫", modelId: "custom:abc" }),
        generationNode("no-model", "image", { body: "一只猫" }),
        generationNode("busy", "image", {
          body: "一只猫",
          modelId: "model-a",
          jobStatus: "running",
        }),
        generationNode("empty", "image", { body: "", modelId: "model-a" }),
      ],
      edges: [],
    });

    const { plans, skipped } = await plansFor(
      ["text", "ready", "custom", "no-model", "busy", "empty", "ghost"],
      [imageModel("model-a")],
    );

    expect(plans.map((plan) => plan.nodeId)).toEqual(["ready"]);
    const plan = plans[0]!;
    expect(plan.promptBody).toBe("一只猫");
    expect(plan.model.id).toBe("model-a");
    expect(plan.quantity).toBe(1);
    expect(plan.requestParameters).toEqual({});

    const reasons = new Map(skipped.map((item) => [item.nodeId, item.reason]));
    expect(reasons.get("text")).toBe("该节点类型不支持批量生成");
    expect(reasons.get("custom")).toBe("自定义接口模型请在节点面板单独生成");
    expect(reasons.get("no-model")).toBe("该节点还没有选择模型");
    expect(reasons.get("busy")).toBe("该节点正在生成中");
    expect(reasons.get("empty")).toBe("提示词为空");
    expect(reasons.get("ghost")).toBe("节点已不存在");
  });

  it("把上游文字按面板同款规则并入提示词", async () => {
    const upstream = generationNode("up", "text", { body: "电影感打光" });
    const target = generationNode("target", "image", { body: "一只猫", modelId: "model-a" });
    useCanvasStore.setState({
      nodes: [upstream, target],
      edges: [{ id: "edge-1", source: "up", target: "target", type: "weftcanvas" }],
    });

    const { plans, skipped } = await plansFor(["target"], [imageModel("model-a")]);

    expect(skipped).toEqual([]);
    expect(plans[0]?.promptBody).toBe("一只猫\n\n电影感打光");
  });
});

describe("quoteBatchGeneration", () => {
  beforeEach(() => {
    useCanvasStore.setState({
      nodes: [],
      edges: [],
      groups: [],
      past: [],
      future: [],
      transactionBase: null,
      clipboard: null,
      activeToolbarNodeId: null,
      saveState: "saved",
      viewport: { x: 0, y: 0, zoom: 0.9 },
    });
    vi.mocked(createGenerationQuote).mockReset();
  });

  function fakePlan(nodeId: string, modelId: string): BatchGenerationPlan {
    return {
      nodeId,
      label: nodeId,
      kind: "image",
      model: imageModel(modelId),
      modality: "image",
      references: {
        images: [],
        styleImages: [],
        elementImages: [],
        videos: [],
        audios: [],
        connectedImages: [],
        unassignedImages: [],
        imagePurposes: [],
        overflow: [],
        aggregateOverflow: null,
      },
      promptBody: "一只猫",
      parameters: {},
      tokenFields: {},
      requestParameters: {},
      quantity: 1,
      counts: { images: 0, styleImages: 0, elementImages: 0, videos: 0, audios: 0 },
    };
  }

  it("逐节点报价并合计积分，单节点报价失败不影响其他节点", async () => {
    vi.mocked(createGenerationQuote)
      .mockResolvedValueOnce({
        id: "quote-a",
        modelId: "model-a",
        creditMicros: 2_500,
        pricingVersion: "p1",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      } as never)
      .mockRejectedValueOnce(new CanvasApiError(402, "QUOTE_SERVICE_DOWN", "报价服务不可用"));

    const items = await quoteBatchGeneration([
      fakePlan("node-a", "model-a"),
      fakePlan("node-b", "model-a"),
    ]);

    expect(items[0]?.quote?.creditMicros).toBe(2_500);
    expect(items[0]?.error).toBeNull();
    expect(items[1]?.quote).toBeNull();
    expect(items[1]?.error).toBe("报价服务不可用");
    expect(totalBatchQuoteCreditMicros(items)).toBe(2_500);
  });
});

describe("submitBatchGeneration", () => {
  beforeEach(() => {
    useCanvasStore.setState({
      nodes: [],
      edges: [],
      groups: [],
      past: [],
      future: [],
      transactionBase: null,
      clipboard: null,
      activeToolbarNodeId: null,
      saveState: "saved",
      viewport: { x: 0, y: 0, zoom: 0.9 },
    });
    vi.mocked(submitGenerationJob).mockReset();
  });

  function fakeItem(nodeId: string, modelId: string) {
    const plan: BatchGenerationPlan = {
      nodeId,
      label: nodeId,
      kind: "image",
      model: imageModel(modelId),
      modality: "image",
      references: {
        images: [],
        styleImages: [],
        elementImages: [],
        videos: [],
        audios: [],
        connectedImages: [],
        unassignedImages: [],
        imagePurposes: [],
        overflow: [],
        aggregateOverflow: null,
      },
      promptBody: "一只猫",
      parameters: {},
      tokenFields: {},
      requestParameters: {},
      quantity: 1,
      counts: { images: 0, styleImages: 0, elementImages: 0, videos: 0, audios: 0 },
    };
    return {
      plan,
      quote: {
        id: `quote-${nodeId}`,
        modelId,
        creditMicros: 1_000,
        pricingVersion: "p1",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      } as never,
    };
  }

  function seedNodes(ids: readonly string[]) {
    useCanvasStore.setState({
      nodes: ids.map((id) => generationNode(id, "image", { body: "一只猫", modelId: "model-a" })),
      edges: [],
    });
  }

  it("余额不足时中止整批：后续节点全部标记跳过且不再发请求", async () => {
    seedNodes(["node-a", "node-b"]);
    vi.mocked(submitGenerationJob).mockRejectedValueOnce(
      new CanvasApiError(402, "INSUFFICIENT_CREDITS", "积分不足"),
    );

    const report = await submitBatchGeneration([
      fakeItem("node-a", "model-a"),
      fakeItem("node-b", "model-a"),
    ]);

    expect(report.submitted).toEqual([]);
    expect(report.failed).toEqual([{ nodeId: "node-a", message: "积分不足" }]);
    expect(report.aborted).toBe("积分不足，整批已中止");
    expect(report.skipped).toEqual([{ nodeId: "node-b", reason: "积分不足，整批已中止" }]);
    expect(vi.mocked(submitGenerationJob)).toHaveBeenCalledTimes(1);
  });

  it("用户取消时剩余节点全部跳过，一个请求都不发", async () => {
    seedNodes(["node-a", "node-b"]);

    const report = await submitBatchGeneration(
      [fakeItem("node-a", "model-a"), fakeItem("node-b", "model-a")],
      { shouldAbort: () => true },
    );

    expect(report.aborted).toBe("已取消");
    expect(report.skipped).toHaveLength(2);
    expect(vi.mocked(submitGenerationJob)).not.toHaveBeenCalled();
  });

  it("单节点失败不拖累整批：其余节点继续提交成功", async () => {
    seedNodes(["node-a", "node-b"]);
    const watchJobSpy = vi
      .spyOn(useGenerationStore.getState(), "watchJob")
      .mockImplementation(() => {});
    vi.mocked(submitGenerationJob)
      .mockRejectedValueOnce(new CanvasApiError(409, "QUOTE_CHANGED", "价格已变化"))
      .mockResolvedValueOnce({ id: "job-b", status: "queued" } as unknown as PublicGenerationJob);

    const report = await submitBatchGeneration([
      fakeItem("node-a", "model-a"),
      fakeItem("node-b", "model-a"),
    ]);

    expect(report.submitted).toEqual(["node-b"]);
    expect(report.failed).toEqual([{ nodeId: "node-a", message: "价格已变化，请重新确认后重试" }]);
    expect(report.aborted).toBeNull();
    expect(report.skipped).toEqual([]);
    watchJobSpy.mockRestore();
  });
});
