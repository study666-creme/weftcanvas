import { CanvasApiError } from "./api-client";
import { composeModelParameters } from "./generation-config";
import { REFERENCE_VIDEO_DURATIONS_PARAMETER } from "./generation-inputs";
import type { ModelParameter, PublicModel } from "@weftcanvas/contracts";

/**
 * 节点面板与批量生成共用的提交侧纯函数。此前全部内嵌在
 * `node-generation-panel.tsx`（2400 行组件）里，批量生成要无头复用同一条
 * 计费链路，抽到这里作为唯一事实来源；面板逐步改为从本模块导入。
 */

/** 组装真正随请求提交的参数：模型绑定文本、数量参数、参考视频时长成对出现。 */
export function composeGenerationParameters(
  model: PublicModel,
  body: string,
  configured: Record<string, unknown>,
  outputCountParameter: ModelParameter | null,
  outputQuantity: number,
  videoDurations: number[] | null = null,
) {
  const parameters = composeModelParameters(model, body, configured);
  if (outputCountParameter && outputCountParameter.fixed === undefined) {
    parameters[outputCountParameter.name] = outputQuantity;
  }
  // 参考视频时长是随请求提交的目录参数（H3 要求它与参考视频成对出现），顺序
  // 与 inputs.videos 一致；模型没发布这个参数或没有参考视频时保持原样。
  if (videoDurations?.length) parameters[REFERENCE_VIDEO_DURATIONS_PARAMETER] = videoDurations;
  return parameters;
}

export function findOutputCountParameter(model: PublicModel | null) {
  if (!model || model.modality !== "image") return null;
  return (
    model.parameters.find(
      (parameter) =>
        (parameter.type === "integer" || parameter.type === "number") &&
        /^(?:n|count)$/i.test(parameter.name),
    ) ?? null
  );
}

export function resolveOutputCountRange(
  model: PublicModel | null,
  parameter: ModelParameter | null,
) {
  const fixedValue = parameter?.fixed === undefined ? null : Number(parameter.fixed);
  if (fixedValue !== null && Number.isFinite(fixedValue) && fixedValue >= 1) {
    const fixed = Math.max(1, Math.min(8, Math.round(fixedValue)));
    return { min: fixed, max: fixed, step: 1 };
  }
  const modelMin = model?.modality === "image" ? model.output.minCount : 1;
  const modelMax = model?.modality === "image" ? model.output.maxCount : 1;
  const min = Math.max(1, modelMin, parameter?.min ?? 1);
  const max = Math.max(min, Math.min(8, modelMax, parameter?.max ?? modelMax));
  const step = parameter?.step && parameter.step > 0 ? Math.max(1, Math.round(parameter.step)) : 1;
  return { min: Math.min(min, max), max, step };
}

export function normalizeOutputQuantity(
  value: unknown,
  range: { min: number; max: number; step: number },
) {
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? Math.round(value) : range.min;
  const stepped = range.min + Math.round((numeric - range.min) / range.step) * range.step;
  return Math.max(range.min, Math.min(range.max, stepped));
}

/**
 * A submission outcome the server may have accepted even though the browser
 * never received the confirmation. Such a request must stay locked with its
 * original identity instead of becoming a fresh failed task.
 */
export function isAmbiguousSubmissionFailure(error: unknown) {
  if (error instanceof CanvasApiError) {
    return (
      error.code === "NETWORK_UNAVAILABLE" ||
      error.status === 408 ||
      error.status === 425 ||
      error.status >= 500
    );
  }
  return true;
}
