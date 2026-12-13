import {
  CanvasApiError,
  createGenerationQuote,
  createRequestKey,
  submitGenerationJob,
  type GenerationSubmitRetryProgress,
} from "./api-client";
import {
  beginBrowserSubmission,
  endBrowserSubmission,
  isBrowserSubmissionInFlight,
  releaseBrowserSubmissionIdentity,
} from "./browser-generation-runtime";
import {
  canonicalPlatformModelId,
  generationRequestQuantity,
  modalityForNodeKind,
  quoteTokenFields,
} from "./generation-config";
import {
  collectGenerationReferences,
  collectUpstreamTextContent,
  composeReferenceAwarePrompt,
  generationReferenceError,
  prepareGenerationInputs,
  referenceCounts,
  referenceVideoDurations,
  referenceVideoDurationsParameter,
  type GenerationReferences,
} from "./generation-inputs";
import {
  composeGenerationParameters,
  findOutputCountParameter,
  isAmbiguousSubmissionFailure,
  normalizeOutputQuantity,
  resolveOutputCountRange,
} from "./generation-submit";
import { probeServerMediaDurationMs } from "./server-media-duration";
import {
  generationReferenceMentionNodeIds,
  stripReferenceMentionTokens,
} from "./prompt-references";
import { findCanvasGenerationNode, useCanvasStore } from "../state/canvas-store";
import { useGenerationStore } from "../state/generation-store";
import { useIdentityStore } from "../state/identity-store";
import { useWalletStore } from "../state/wallet-store";
import type { GenerationQuote, ModelModality, PublicModel } from "@weftcanvas/contracts";
import type { WeftcanvasEdge, WeftcanvasNode } from "../types";

/**
 * 无头批量生成：抽掉节点生成面板的 UI，把「每个节点用自己的模型/参数/引用」
 * 的提交链路直接跑在弹窗里。一个选区 = 一批节点；报价阶段逐节点预估，确认后
 * 按顺序逐节点提交（不是单节点多次连点——那是面板里的浏览器侧批量）。
 *
 * 计费与幂等语义与 node-generation-panel.submitTarget 完全一致：
 * beginHostedSubmission 拿持久幂等键 → submitGenerationJob(expectedQuote) →
 * watchJob；MEDIA_NOT_FOUND 允许重传引用后重试一次；模糊失败保留幂等身份交由
 * 后台核对，绝不重复扣费。
 */

export type BatchGenerationPlan = {
  nodeId: string;
  label: string;
  kind: WeftcanvasNode["data"]["kind"];
  model: PublicModel;
  modality: ModelModality;
  references: GenerationReferences;
  promptBody: string;
  parameters: Record<string, unknown>;
  tokenFields: ReturnType<typeof quoteTokenFields>;
  requestParameters: Record<string, unknown>;
  quantity: number;
  counts: ReturnType<typeof referenceCounts>;
};

export type BatchGenerationSkip = {
  nodeId: string;
  label: string;
  reason: string;
};

export type BatchGenerationCandidates = {
  /** 可以直接进入报价/提交流程的节点，每个节点独立一套提交载荷。 */
  plans: BatchGenerationPlan[];
  /** 不满足条件的节点与原因（UI 原样展示，不静默吞掉）。 */
  skipped: BatchGenerationSkip[];
};

const IN_FLIGHT_JOB_STATUSES = new Set(["submitting", "queued", "running", "submission_unknown"]);

/** 与批量提示词弹窗同一套节点展示名：自定义标题优先，其次节点类型。 */
function batchNodeLabel(node: WeftcanvasNode) {
  return node.data.title?.trim() || node.data.kind;
}

function resolvePlatformModel(
  models: readonly PublicModel[],
  modelId: string | null | undefined,
): PublicModel | null {
  if (!modelId) return null;
  const byId = models.find((model) => model.id === modelId);
  if (byId) return byId;
  // 旧 id 可能是目录里主模型的别名（如 gpt-image-2-4k-fast → image2-4k-fast）。
  const canonicalId = canonicalPlatformModelId(modelId);
  return canonicalId === modelId
    ? null
    : (models.find((model) => model.id === canonicalId) ?? null);
}

/** 单个候选节点的无头面板状态（引用、提示词、参数、数量），与面板 useMemo 链一致。 */
function buildBatchGenerationPlan(
  node: WeftcanvasNode,
  model: PublicModel,
  nodes: readonly WeftcanvasNode[],
  edges: readonly WeftcanvasEdge[],
): BatchGenerationPlan {
  const data = node.data;
  const nodeId = node.id;
  const modality = modalityForNodeKind(data.kind);
  const references = collectGenerationReferences(
    nodeId,
    model,
    nodes as WeftcanvasNode[],
    edges as WeftcanvasEdge[],
    data.generation.referenceNodeIds,
    data.generation.referenceMode,
    data.generation.referenceImagePurposes,
  );
  const mentionNodeIds = generationReferenceMentionNodeIds(
    nodeId,
    data.generation.referenceNodeIds,
    nodes,
  );
  const localPromptBody = stripReferenceMentionTokens(data.body, mentionNodeIds, nodes).trim();
  const upstreamTextContent = collectUpstreamTextContent(nodeId, nodes, edges);
  const promptBody = composeReferenceAwarePrompt(
    [localPromptBody, ...upstreamTextContent.filter((body) => body !== localPromptBody)]
      .filter(Boolean)
      .join("\n\n"),
    references,
  );
  const parameters = data.generation.parameters;
  const outputCountParameter = findOutputCountParameter(model);
  const outputCountRange = resolveOutputCountRange(model, outputCountParameter);
  const outputQuantity = normalizeOutputQuantity(
    outputCountParameter ? parameters[outputCountParameter.name] : 1,
    outputCountRange,
  );
  const quantity = generationRequestQuantity(model, Boolean(outputCountParameter), outputQuantity);
  const videoDurations = referenceVideoDurations(references);
  const maxOutputTokens = data.generation.maxOutputTokens ?? null;
  return {
    nodeId,
    label: batchNodeLabel(node),
    kind: data.kind,
    model,
    modality,
    references,
    promptBody,
    parameters,
    tokenFields: quoteTokenFields(model, promptBody, parameters, maxOutputTokens),
    requestParameters: composeGenerationParameters(
      model,
      promptBody,
      parameters,
      outputCountParameter,
      outputQuantity,
      videoDurations,
    ),
    quantity,
    counts: referenceCounts(references),
  };
}

/**
 * 把选中节点解析成可提交计划。读取画布 store 的快照，不写撤销历史；唯一允许的
 * 写入是参考视频时长探测（把缺的时长回写节点素材，与节点面板同一行为）。
 * 目录缺失的模态先由调用方 loadCatalog 再进来。
 */
export async function resolveBatchGenerationPlans(
  nodeIds: readonly string[],
  modelsByModality: Record<ModelModality, readonly PublicModel[]>,
): Promise<BatchGenerationCandidates> {
  const canvas = useCanvasStore.getState();
  const { nodes, edges } = canvas;
  // 先做资格过滤，收集「模型支持参考视频时长参数但素材缺时长」的引用，逐个探测
  // （生成的视频工件要播放后才有时长；探测结果回写节点，报价才能按秒计费）。
  const probedDurations = new Set<string>();
  for (const nodeId of nodeIds) {
    const node = findCanvasGenerationNode(canvas, nodeId);
    if (!node) continue;
    const data = node.data;
    if (data.kind !== "image" && data.kind !== "video" && data.kind !== "audio") continue;
    if (isCustomModelId(data.generation.modelId)) continue;
    const modality = modalityForNodeKind(data.kind);
    const model = resolvePlatformModel(modelsByModality[modality] ?? [], data.generation.modelId);
    if (!model || !referenceVideoDurationsParameter(model)) continue;
    const references = collectGenerationReferences(
      nodeId,
      model,
      nodes,
      edges,
      data.generation.referenceNodeIds,
      data.generation.referenceMode,
      data.generation.referenceImagePurposes,
    );
    for (const reference of references.videos) {
      if (reference.media.durationMs || reference.media.source !== "server") continue;
      if (probedDurations.has(reference.media.id)) continue;
      probedDurations.add(reference.media.id);
      const durationMs = await probeServerMediaDurationMs(reference.media).catch(() => null);
      if (!durationMs) continue;
      const target = findCanvasGenerationNode(useCanvasStore.getState(), reference.nodeId);
      if (!target?.data.media || target.data.media.durationMs) continue;
      useCanvasStore
        .getState()
        .setNodeMedia(reference.nodeId, { ...target.data.media, durationMs }, false);
    }
  }
  const snapshot = useCanvasStore.getState();
  const plans: BatchGenerationPlan[] = [];
  const skipped: BatchGenerationSkip[] = [];
  for (const nodeId of nodeIds) {
    const node = findCanvasGenerationNode(snapshot, nodeId);
    if (!node) {
      skipped.push({ nodeId, label: nodeId, reason: "节点已不存在" });
      continue;
    }
    const label = batchNodeLabel(node);
    const data = node.data;
    if (data.kind !== "image" && data.kind !== "video" && data.kind !== "audio") {
      skipped.push({ nodeId, label, reason: "该节点类型不支持批量生成" });
      continue;
    }
    if (isCustomModelId(data.generation.modelId)) {
      skipped.push({ nodeId, label, reason: "自定义接口模型请在节点面板单独生成" });
      continue;
    }
    if (data.generation.jobStatus && IN_FLIGHT_JOB_STATUSES.has(data.generation.jobStatus)) {
      skipped.push({ nodeId, label, reason: "该节点正在生成中" });
      continue;
    }
    if (isBrowserSubmissionInFlight(nodeId)) {
      skipped.push({ nodeId, label, reason: "该节点正在提交中" });
      continue;
    }
    const modality = modalityForNodeKind(data.kind);
    const model = resolvePlatformModel(modelsByModality[modality] ?? [], data.generation.modelId);
    if (!model) {
      skipped.push({
        nodeId,
        label,
        reason: data.generation.modelId
          ? `模型不可用（${data.generation.modelId} 不在当前目录中）`
          : "该节点还没有选择模型",
      });
      continue;
    }
    // 引用/提示词都按该节点自己的配置现场解析；引用校验不过的节点单独拦下，
    // 不拖累同一批里的其他节点。
    const plan = buildBatchGenerationPlan(node, model, snapshot.nodes, snapshot.edges);
    if (model.input.textRequired && !plan.promptBody.trim()) {
      skipped.push({ nodeId, label, reason: "提示词为空" });
      continue;
    }
    const referenceError = generationReferenceError(plan.references, model);
    if (referenceError) {
      skipped.push({ nodeId, label, reason: referenceError });
      continue;
    }
    plans.push(plan);
  }
  return { plans, skipped };
}

function isCustomModelId(modelId: string | null | undefined) {
  return typeof modelId === "string" && modelId.startsWith("custom:");
}

export type BatchGenerationQuoteItem = {
  plan: BatchGenerationPlan;
  quote: GenerationQuote | null;
  error: string | null;
};

/**
 * 批量报价：逐节点走 /generation-quotes（报价不需要上传引用字节，只看计数）。
 * 单节点失败不中断其余节点；全部返回后由 UI 汇总确认。报价单到期后提交会被
 * expectedQuote 拦下（QUOTE_CHANGED），不会按旧价扣费。
 */
export async function quoteBatchGeneration(
  plans: readonly BatchGenerationPlan[],
  options: {
    onItemSettled?: (item: BatchGenerationQuoteItem, index: number) => void;
  } = {},
): Promise<BatchGenerationQuoteItem[]> {
  const items: BatchGenerationQuoteItem[] = [];
  for (let index = 0; index < plans.length; index += 1) {
    const plan = plans[index];
    if (!plan) continue;
    let item: BatchGenerationQuoteItem;
    try {
      const quote = await createGenerationQuote({
        modelId: plan.model.id,
        modality: plan.modality,
        parameters: plan.requestParameters,
        inputs: plan.counts,
        quantity: plan.quantity,
        ...plan.tokenFields,
      });
      item = { plan, quote, error: null };
    } catch (cause) {
      item = {
        plan,
        quote: null,
        error: cause instanceof Error ? cause.message : "报价失败",
      };
    }
    items.push(item);
    options.onItemSettled?.(item, index);
  }
  return items;
}

/** 供弹窗合计展示：报价单积分求和（未报价的节点按 0 计，由 error 单独提示）。 */
export function totalBatchQuoteCreditMicros(items: readonly BatchGenerationQuoteItem[]) {
  return items.reduce((total, item) => total + (item.quote?.creditMicros ?? 0), 0);
}

export type BatchSubmitItemState = {
  nodeId: string;
  label: string;
  status: "pending" | "submitting" | "submitted" | "failed" | "ambiguous" | "skipped";
  message: string | null;
};

export type BatchSubmitReport = {
  submitted: string[];
  failed: { nodeId: string; message: string }[];
  ambiguous: string[];
  skipped: { nodeId: string; reason: string }[];
  /** 整批提前中止的原因（余额不足 / 登录失效 / 用户取消），null 表示跑完。 */
  aborted: string | null;
};

const markSubmissionFailure = (targetId: string, message: string) => {
  const current = findCanvasGenerationNode(useCanvasStore.getState(), targetId);
  if (!current || current.data.generation.jobStatus !== "submitting") return;
  useCanvasStore.getState().applyGenerationUpdate(targetId, {
    status: current.data.media ? "success" : "error",
    progress: null,
    generation: {
      ...current.data.generation,
      jobStatus: "failed",
      error: message,
    },
  });
};

const markAmbiguousSubmissionFailure = (targetId: string) => {
  const current = findCanvasGenerationNode(useCanvasStore.getState(), targetId);
  if (!current || current.data.generation.jobStatus !== "submitting") return;
  useCanvasStore.getState().applyGenerationUpdate(targetId, {
    status: "running",
    progress: null,
    generation: {
      ...current.data.generation,
      jobStatus: "submission_unknown",
      error: null,
    },
  });
};

/**
 * 顺序提交整批：同一时刻只有一条在途 POST，逐节点推进并在回调里汇报。
 * INSUFFICIENT_CREDITS / 401 直接中止整批——继续提交只会逐节点重复失败；
 * QUOTE_CHANGED 只影响该节点（每个节点有自己的报价单），其余节点继续。
 */
export async function submitBatchGeneration(
  items: readonly { plan: BatchGenerationPlan; quote: GenerationQuote }[],
  options: {
    onItemState?: (state: BatchSubmitItemState) => void;
    onRetry?: (nodeId: string, progress: GenerationSubmitRetryProgress) => void;
    shouldAbort?: () => boolean;
  } = {},
): Promise<BatchSubmitReport> {
  const projectId = useCanvasStore.getState().projectId;
  const report: BatchSubmitReport = {
    submitted: [],
    failed: [],
    ambiguous: [],
    skipped: [],
    aborted: null,
  };
  for (const item of items) {
    const { plan, quote } = item;
    const { nodeId, label } = plan;
    if (report.aborted) {
      options.onItemState?.({ nodeId, label, status: "skipped", message: report.aborted });
      report.skipped.push({ nodeId, reason: report.aborted });
      continue;
    }
    if (options.shouldAbort?.()) {
      report.aborted = "已取消";
      options.onItemState?.({ nodeId, label, status: "skipped", message: "已取消" });
      report.skipped.push({ nodeId, reason: "已取消" });
      continue;
    }
    options.onItemState?.({ nodeId, label, status: "submitting", message: null });
    let outcome = await submitBatchPlanItem(projectId, plan, quote, options);
    if (outcome.outcome === "media-missing") {
      // 参考素材在服务端解析不到：用本地缓存重新上传后再提交一次（任务没创建，
      // 幂等键与报价都还能用）——与面板的 forceUpload 重试语义一致。
      outcome = await submitBatchPlanItem(projectId, plan, quote, options, { forceUpload: true });
      if (outcome.outcome === "media-missing") {
        // 第二次仍解析不到：按普通失败落账，不再无限重试。
        outcome = { outcome: "failed", message: null, abortReason: null };
      }
    }
    if (outcome.outcome === "submitted") {
      options.onItemState?.({ nodeId, label, status: "submitted", message: null });
      report.submitted.push(nodeId);
      continue;
    }
    if (outcome.outcome === "ambiguous") {
      options.onItemState?.({
        nodeId,
        label,
        status: "ambiguous",
        message: outcome.message ?? "提交结果待确认",
      });
      report.ambiguous.push(nodeId);
      continue;
    }
    options.onItemState?.({
      nodeId,
      label,
      status: "failed",
      message: outcome.message ?? "生成任务没有提交成功",
    });
    report.failed.push({ nodeId, message: outcome.message ?? "生成任务没有提交成功" });
    if (outcome.abortReason) report.aborted = outcome.abortReason;
  }
  return report;
}

type BatchPlanItemOutcome =
  | { outcome: "submitted" }
  | { outcome: "media-missing" }
  | { outcome: "ambiguous"; message: string | null }
  | { outcome: "failed"; message: string | null; abortReason: string | null };

async function submitBatchPlanItem(
  projectId: string,
  plan: BatchGenerationPlan,
  quote: GenerationQuote,
  options: {
    onItemState?: (state: BatchSubmitItemState) => void;
    onRetry?: (nodeId: string, progress: GenerationSubmitRetryProgress) => void;
  },
  retryOptions: { forceUpload?: boolean } = {},
): Promise<BatchPlanItemOutcome> {
  const targetId = plan.nodeId;
  // beginHostedSubmission 会把节点乐观置为 submitting 并解析持久幂等键；
  // 已有模糊身份时复用同一个键，防止刷新前后重复扣费。
  const identity = useGenerationStore
    .getState()
    .beginHostedSubmission(targetId, () => createRequestKey("job"));
  beginBrowserSubmission(targetId);
  try {
    const inputs = await prepareGenerationInputs(plan.references, retryOptions);
    const job = await submitGenerationJob(
      {
        projectId,
        nodeId: targetId,
        modelId: plan.model.id,
        modality: plan.modality,
        parameters: plan.requestParameters,
        inputs,
        quantity: plan.quantity,
        ...plan.tokenFields,
        expectedQuote: {
          id: quote.id,
          modelId: quote.modelId,
          creditMicros: quote.creditMicros,
          pricingVersion: quote.pricingVersion,
          expiresAt: quote.expiresAt,
        },
        idempotencyKey: identity.key,
      },
      {
        onRetry: (progress) => options.onRetry?.(targetId, progress),
      },
    );
    releaseBrowserSubmissionIdentity(projectId, targetId);
    useGenerationStore.getState().watchJob(job);
    return { outcome: "submitted" };
  } catch (cause) {
    if (cause instanceof CanvasApiError && cause.code === "MEDIA_NOT_FOUND")
      return { outcome: "media-missing" };
    const message = cause instanceof Error ? cause.message : null;
    // 与面板一致：非模糊失败都要释放幂等身份并把节点落成可操作的失败态，
    // 否则节点会永远卡在「提交中」。
    const releaseAndMark = (fallbackMessage: string) => {
      releaseBrowserSubmissionIdentity(projectId, targetId);
      markSubmissionFailure(targetId, message ?? fallbackMessage);
    };
    if (cause instanceof CanvasApiError && cause.status === 401) {
      useIdentityStore.getState().expire();
      releaseAndMark("登录已失效");
      return {
        outcome: "failed",
        message,
        abortReason: "登录已失效，请重新登录后再批量生成",
      };
    }
    if (cause instanceof CanvasApiError && cause.code === "INSUFFICIENT_CREDITS") {
      // 角标余额可能是旧快照：立刻拉一次真实余额，避免用户看着旧余额反复被拒。
      void useWalletStore.getState().loadSummary(true);
      releaseAndMark("积分不足");
      return { outcome: "failed", message, abortReason: "积分不足，整批已中止" };
    }
    if (cause instanceof CanvasApiError && cause.code === "QUOTE_CHANGED") {
      releaseAndMark("价格已变化，请重新确认后重试");
      return {
        outcome: "failed",
        message: "价格已变化，请重新确认后重试",
        abortReason: null,
      };
    }
    if (isAmbiguousSubmissionFailure(cause)) {
      // 传输层认输不代表服务端没接单：保留持久幂等身份，节点锁定为待确认，
      // 后台按分钟级节奏核对，网络恢复后节点自己收敛。
      markAmbiguousSubmissionFailure(targetId);
      useGenerationStore.getState().reconcileAmbiguousSubmissions(projectId);
      return { outcome: "ambiguous", message };
    }
    releaseAndMark("生成任务没有提交成功");
    return { outcome: "failed", message, abortReason: null };
  } finally {
    endBrowserSubmission(targetId);
  }
}
