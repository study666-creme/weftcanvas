import { randomUUID } from "node:crypto";

import {
  generationQuoteRequestSchema,
  generationQuoteSchema,
  type GenerationQuoteRequest,
  type ModelInput,
  type ModelParameter,
  type ModelPricing,
  type PublicModel,
} from "@weftcanvas/contracts";

import { WeftcanvasCatalogAdapter } from "./adapter.js";
import { OutputCountError, totalOutputCount } from "../generation/output-count.js";
import { h3SuperResolutionRequiresImage } from "../generation/minimax-h3.js";
import {
  declaresReferenceVideoDurations,
  MAX_REFERENCE_VIDEO_TOTAL_SECONDS,
  REFERENCE_VIDEO_DURATIONS_PARAMETER,
  sanitizeReferenceVideoDurations,
  sumReferenceVideoDurations,
} from "../generation/reference-video-durations.js";

export class QuoteValidationError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "QuoteValidationError";
    this.code = code;
  }
}

export class GenerationQuoteService {
  constructor(
    private readonly catalogAdapter: WeftcanvasCatalogAdapter,
    private readonly options: { now?: () => number; quoteTtlMs?: number } = {},
  ) {}

  /**
   * 该模型的参考视频是否按秒加收。只有加收的模型才需要为了报价去实测素材时长；
   * 目录明确写「不收费 / 本身不计费」的模型（S-2.0/2.5）若也实测，会把免费秒数
   * 算进账单，变成多收。判定口径与目录发布的一致：
   * 1. 单独发布参考视频每秒费率（可灵、Gemini Omni）——一定加收；
   * 2. 描述写「参考视频…加收」（H3 / happywan / wan3.0 线路七）。
   */
  async billsReferenceVideoSeconds(modelId: string) {
    const record = await this.catalogAdapter.getModel(modelId);
    return record ? billsReferenceVideoSeconds(record.model) : false;
  }

  async createQuote(value: unknown) {
    const request = generationQuoteRequestSchema.parse(value);
    const record = await this.catalogAdapter.getModel(request.modelId);
    if (!record)
      throw new QuoteValidationError("MODEL_NOT_AVAILABLE", "所选模型当前不可用，请重新选择");
    if (!record.catalog.quoteAvailable)
      throw new QuoteValidationError("QUOTE_UNAVAILABLE", "当前价格暂时无法确认，请稍后重试");
    if (record.model.modality !== request.modality)
      throw new QuoteValidationError("MODEL_MODALITY_MISMATCH", "所选模型不支持当前节点类型");

    const normalizedParameters = normalizeParameters(record.model, request.parameters);
    validateInputCounts(record.model.input, request.inputs);
    validateInputDependentParameters(record.model, request.inputs, normalizedParameters);
    validateH3ResolutionReferences(record.model.id, request.inputs, normalizedParameters);
    validateReferenceVideoDurations(record.model, request.inputs, normalizedParameters);
    const outputCount = validateOutputCount(record.model, request, normalizedParameters);
    const amount = calculateAmount(record.model, request, normalizedParameters, outputCount);
    const now = (this.options.now ?? Date.now)();
    const expiresAt = Math.min(
      now + (this.options.quoteTtlMs ?? 2 * 60_000),
      Date.parse(record.catalog.expiresAt),
    );

    return generationQuoteSchema.parse({
      id: randomUUID(),
      modelId: record.model.id,
      modelLabel: record.model.label,
      modality: record.model.modality,
      quantity: request.quantity,
      outputCount,
      normalizedParameters,
      creditMicros: amount.creditMicros,
      credits: formatMicros(amount.creditMicros),
      yuanMicros: amount.yuanMicros,
      yuan: formatMicros(amount.yuanMicros),
      estimated: amount.estimated,
      pricingUnit: record.model.pricing.unit,
      catalogVersion: record.catalog.version,
      capabilityVersion: record.catalog.capabilityVersion,
      pricingVersion: record.catalog.pricingVersion,
      expiresAt: new Date(expiresAt).toISOString(),
    });
  }
}

function validateH3ResolutionReferences(
  modelId: string,
  inputs: GenerationQuoteRequest["inputs"],
  parameters: Record<string, unknown>,
) {
  if (!h3SuperResolutionRequiresImage(modelId, parameters)) return;
  const imageCount = inputs.images + (inputs.styleImages ?? 0) + (inputs.elementImages ?? 0);
  if (imageCount === 0) {
    throw new QuoteValidationError("H3_REFERENCE_REQUIRED", "H3 的 2K/4K 需要至少一张参考图片");
  }
}

function normalizeParameters(model: PublicModel, submitted: Record<string, unknown>) {
  const allowed = new Set(model.parameters.map((parameter) => parameter.name));
  const unknown = Object.keys(submitted).filter((name) => !allowed.has(name));
  if (unknown.length)
    throw new QuoteValidationError(
      "UNKNOWN_PARAMETER",
      `当前模型不支持参数：${unknown.join("、")}`,
    );

  const normalized: Record<string, unknown> = {};
  for (const parameter of model.parameters) {
    const provided = submitted[parameter.name];
    let value = provided;
    if (parameter.fixed !== undefined) {
      if (provided !== undefined && !sameValue(provided, parameter.fixed)) {
        throw new QuoteValidationError("FIXED_PARAMETER", `${parameter.label}是固定参数，不能修改`);
      }
      value = parameter.fixed;
    } else if (
      provided === undefined &&
      parameter.default !== undefined &&
      // An explicit alternate selector takes precedence over an optional
      // default (e.g. Niji instead of MJ). Two explicit values still conflict.
      (parameter.required ||
        !parameter.mutuallyExclusiveWith.some((name) => submitted[name] !== undefined))
    ) {
      value = parameter.default;
    }
    if (value === undefined) {
      if (parameter.required)
        throw new QuoteValidationError("MISSING_PARAMETER", `请填写${parameter.label}`);
      continue;
    }
    value = canonicalOptionValue(parameter, value);
    validateParameter(parameter, value);
    normalized[parameter.name] = value;
  }

  for (const parameter of model.parameters) {
    if (normalized[parameter.name] === undefined) continue;
    const conflict = parameter.mutuallyExclusiveWith.find((name) => normalized[name] !== undefined);
    if (conflict)
      throw new QuoteValidationError(
        "CONFLICTING_PARAMETERS",
        `${parameter.label}不能与${conflict}同时使用`,
      );
  }
  return normalized;
}

function validateParameter(parameter: ModelParameter, value: unknown) {
  // 发布了枚举选项的参数以选项值为准，与底层传输类型无关：用户看到并提交的
  // 就是选项本身（例如 Gemini TTS 的音色 `Kore`，执行侧才包成 speechConfig
  // 对象）。以前这里按 `object` 类型把裸音色判成格式错误，导致托管 TTS 在
  // 报价阶段就永远无法提交。
  if (parameter.options?.length) {
    if (!parameter.options.some((option) => sameValue(option, value))) {
      throw new QuoteValidationError(
        "INVALID_PARAMETER_OPTION",
        `${parameter.label}不支持这个选项`,
      );
    }
    return;
  }
  if (parameter.type === "string" && typeof value !== "string") invalidType(parameter);
  if (parameter.type === "boolean" && typeof value !== "boolean") invalidType(parameter);
  if ((parameter.type === "number" || parameter.type === "integer") && typeof value !== "number")
    invalidType(parameter);
  if (parameter.type === "integer" && (!Number.isInteger(value) || !Number.isFinite(value)))
    invalidType(parameter);
  if (parameter.type === "number" && (typeof value !== "number" || !Number.isFinite(value)))
    invalidType(parameter);
  if (parameter.type === "array" && !Array.isArray(value)) invalidType(parameter);
  if (parameter.type === "object" && (!value || typeof value !== "object" || Array.isArray(value)))
    invalidType(parameter);
  if (typeof value === "number") {
    if (parameter.min !== undefined && value < parameter.min)
      throw new QuoteValidationError(
        "PARAMETER_OUT_OF_RANGE",
        `${parameter.label}不能小于 ${parameter.min}`,
      );
    if (parameter.max !== undefined && value > parameter.max)
      throw new QuoteValidationError(
        "PARAMETER_OUT_OF_RANGE",
        `${parameter.label}不能大于 ${parameter.max}`,
      );
  }
  if (typeof value === "string") {
    if (parameter.minLength !== undefined && value.length < parameter.minLength)
      throw new QuoteValidationError("PARAMETER_TOO_SHORT", `${parameter.label}内容太短`);
    if (parameter.maxLength !== undefined && value.length > parameter.maxLength)
      throw new QuoteValidationError("PARAMETER_TOO_LONG", `${parameter.label}内容太长`);
  }
  if (Array.isArray(value)) {
    if (parameter.minItems !== undefined && value.length < parameter.minItems)
      throw new QuoteValidationError("TOO_FEW_ITEMS", `${parameter.label}数量不足`);
    if (parameter.maxItems !== undefined && value.length > parameter.maxItems)
      throw new QuoteValidationError("TOO_MANY_ITEMS", `${parameter.label}数量过多`);
  }
}

// Catalog providers do not agree on the casing of symbolic options (MJ has
// used both `1k` and `1K`). Accept the existing saved value, but retain the
// catalog's spelling in the quote and the upstream request.
function canonicalOptionValue(parameter: ModelParameter, value: unknown) {
  if (typeof value !== "string" || !parameter.options?.length) return value;
  return (
    parameter.options.find(
      (option) => typeof option === "string" && option.toLowerCase() === value.toLowerCase(),
    ) ?? value
  );
}

function validateInputCounts(input: ModelInput, counts: GenerationQuoteRequest["inputs"]) {
  const styleImageCount = counts.styleImages ?? 0;
  const elementImageCount = counts.elementImages ?? 0;
  if (input.referenceMedia) {
    const hasDeclaredImagePurpose =
      input.referenceMedia.images !== undefined ||
      input.referenceMedia.styleImages !== undefined ||
      input.referenceMedia.elementImages !== undefined;
    validateInputCount(
      "图片",
      input.referenceMedia.images ?? (hasDeclaredImagePurpose ? undefined : input.images),
      counts.images,
    );
    validateInputCount("风格图", input.referenceMedia.styleImages, styleImageCount);
    validateInputCount("元素图", input.referenceMedia.elementImages, elementImageCount);
    validateInputCount("视频", input.referenceMedia.videos ?? input.videos, counts.videos);
    validateInputCount("音频", input.referenceMedia.audios ?? input.audios, counts.audios);
    const total =
      counts.images + styleImageCount + elementImageCount + counts.videos + counts.audios;
    if (
      input.referenceMedia.maxTotalItems !== undefined &&
      total > input.referenceMedia.maxTotalItems
    ) {
      throw new QuoteValidationError(
        "TOO_MANY_REFERENCES",
        `参考素材最多支持 ${input.referenceMedia.maxTotalItems} 个`,
      );
    }
    return;
  }
  if (styleImageCount > 0 || elementImageCount > 0) {
    throw new QuoteValidationError("UNSUPPORTED_REFERENCE", "当前模型不支持风格图或元素图参考");
  }
  validateInputCount("图片", input.images, counts.images);
  validateInputCount("视频", input.videos, counts.videos);
  validateInputCount("音频", input.audios, counts.audios);
}

function validateInputCount(label: string, capability: ModelInput["images"], count: number) {
  if (!capability && count > 0)
    throw new QuoteValidationError("UNSUPPORTED_REFERENCE", `当前模型不支持参考${label}`);
  if (!capability) return;
  if (count < capability.min)
    throw new QuoteValidationError(
      "TOO_FEW_REFERENCES",
      `参考${label}至少需要 ${capability.min} 个`,
    );
  if (capability.max !== undefined && count > capability.max)
    throw new QuoteValidationError(
      "TOO_MANY_REFERENCES",
      `参考${label}最多支持 ${capability.max} 个`,
    );
  if (!capability.multiple && count > 1)
    throw new QuoteValidationError("TOO_MANY_REFERENCES", `当前模型只支持一个参考${label}`);
}

function validateInputDependentParameters(
  model: PublicModel,
  inputs: GenerationQuoteRequest["inputs"],
  parameters: Record<string, unknown>,
) {
  if (model.id !== "grok-imagine-video" || inputs.images < 2) return;
  const seconds = parameters.duration_seconds ?? parameters.seconds ?? parameters.duration;
  if (typeof seconds === "number" && seconds > 10) {
    throw new QuoteValidationError(
      "PARAMETER_OUT_OF_RANGE",
      "grok-imagine-video supports at most 10 seconds when using multiple reference images",
    );
  }
}

/**
 * 参考视频时长只在客户端真的发来时才校验：目录发布了这个参数的模型（当前是
 * H3 系列）要求它与参考视频成对出现，但不是所有客户端都能在本地量出视频时长
 * （例如快速生成页），那些提交由生成服务从素材元数据兜底推导，报价侧不能把
 * 它们提前判死。带了就按目录口径校验数量对齐与 15 秒总上限，错误在报价阶段
 * 就告知用户，不必等上游 400。
 */
function validateReferenceVideoDurations(
  model: PublicModel,
  inputs: GenerationQuoteRequest["inputs"],
  parameters: Record<string, unknown>,
) {
  if (!declaresReferenceVideoDurations(model)) return;
  const durations = sanitizeReferenceVideoDurations(
    parameters[REFERENCE_VIDEO_DURATIONS_PARAMETER],
  );
  if (durations === null) return;
  if (durations.length !== inputs.videos) {
    throw new QuoteValidationError(
      "REFERENCE_VIDEO_DURATION_MISMATCH",
      "参考视频时长与参考视频数量不一致",
    );
  }
  if (sumReferenceVideoDurations(durations) > MAX_REFERENCE_VIDEO_TOTAL_SECONDS) {
    throw new QuoteValidationError(
      "REFERENCE_VIDEO_DURATION_LIMIT",
      `参考视频总时长不能超过 ${MAX_REFERENCE_VIDEO_TOTAL_SECONDS} 秒`,
    );
  }
}

function calculateAmount(
  model: PublicModel,
  request: GenerationQuoteRequest,
  parameters: Record<string, unknown>,
  outputCount = totalOutputCount(model.modality, request.quantity, parameters),
) {
  const pricing = model.pricing;
  if (pricing.mode === "token") {
    // 视频的 token 用量由上游按帧数与分辨率决定，浏览器估不出来：拿 prompt 字数
    // 套文本 token 公式会给出比真实价低两个数量级的报价，且完全不随时长变化。
    // 这类模型改用站点发布的元/秒参考价，按预扣口径报价。
    if (model.modality === "video")
      return calculateVideoReferenceAmount(model, request, parameters);
    return calculateTokenAmount(pricing, request);
  }
  const tier = matchingPricingTier(pricing.tiers, parameters);
  const baseCreditMicros = tier?.creditMicros ?? pricing.baseCreditMicros;
  const baseYuanMicros = tier?.yuanMicros ?? pricing.baseYuanMicros;
  if (baseCreditMicros === undefined && baseYuanMicros === undefined) {
    throw new QuoteValidationError("PRICE_NOT_AVAILABLE", "当前模型价格暂时无法确认");
  }
  // Image prices are per delivered image, including both the legacy quantity
  // multiplier and the model's n/count parameter. Other units retain their
  // existing semantics (video seconds, request, or token estimates).
  // Request-priced image APIs such as Midjourney bill one generation call
  // even though the response contains multiple image artifacts.
  let units =
    pricing.unit === "request"
      ? request.quantity
      : model.modality === "image"
        ? outputCount
        : request.quantity;
  // 参考视频的秒数与成片秒数分开计价：站点单独发布了费率（如可灵「参考视频每秒
  // 另计 0.07 元」）就按它算，没发布才回落到当前档的每秒价（H3 系列等描述口径）。
  let referenceSeconds = 0;
  if (pricing.unit === "second") {
    const duration = parameters.duration_seconds ?? parameters.duration ?? parameters.seconds;
    if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
      throw new QuoteValidationError("MISSING_DURATION", "当前视频模型需要有效时长");
    }
    units *= duration;
    referenceSeconds = referenceVideoBillableSeconds(model, parameters);
  }
  if (pricing.unit === "image") units = outputCount;
  const unitCreditMicros =
    baseCreditMicros ?? yuanToCredits(baseYuanMicros!, pricing.creditsPerYuan);
  const unitYuanMicros = baseYuanMicros ?? creditsToYuan(baseCreditMicros!, pricing.creditsPerYuan);
  const referenceCreditMicros = referenceSecondCreditMicros(pricing, unitCreditMicros);
  const referenceYuanMicros =
    pricing.referenceVideoYuanMicrosPerSecond ??
    creditsToYuan(referenceCreditMicros, pricing.creditsPerYuan);
  const creditMicros = Math.ceil(
    unitCreditMicros * units + referenceCreditMicros * referenceSeconds,
  );
  const yuanMicros = Math.ceil(unitYuanMicros * units + referenceYuanMicros * referenceSeconds);
  // 参考图超量是固定每张费，不与时长相乘，只能在算出基础额之后另加。
  const overage = referenceImageOverageCharge(model, request);
  return {
    creditMicros: creditMicros + overage.creditMicros,
    yuanMicros: yuanMicros + overage.yuanMicros,
    estimated: false,
  };
}

/**
 * 参考视频每秒的积分费率：站点发布了单独费率就用它，否则与成片同档（描述口径）。
 */
function referenceSecondCreditMicros(pricing: ModelPricing, unitCreditMicros: number) {
  if (pricing.referenceVideoCreditMicrosPerSecond !== undefined)
    return pricing.referenceVideoCreditMicrosPerSecond;
  if (pricing.referenceVideoYuanMicrosPerSecond !== undefined)
    return yuanToCredits(pricing.referenceVideoYuanMicrosPerSecond, pricing.creditsPerYuan);
  return unitCreditMicros;
}

function validateOutputCount(
  model: PublicModel,
  request: GenerationQuoteRequest,
  parameters: Record<string, unknown>,
) {
  // Request-priced image models with a fixed multi-artifact output (Midjourney
  // is the current example) bill one provider call and return four images. The
  // Canvas quantity is therefore always 1;
  // a larger quantity is rejected here, before any reservation, and never
  // becomes a multiplied 200/2.0 quote.
  if (request.quantity !== 1 && isRequestPricedFixedMultiOutputImage(model)) {
    throw new QuoteValidationError(
      "OUTPUT_COUNT_UNSUPPORTED",
      `该模型单次调用固定返回 ${model.output.minCount} 张图片，每次只计一次调用费用`,
    );
  }
  let count: number;
  try {
    // A fixed multi-output model (MJ is the current example) uses `n` for
    // provider submission count while its catalog output contract declares
    // the four artifacts returned by one call. Do not treat fixed `n=1` as a
    // one-image request.
    count =
      model.output.minCount === model.output.maxCount && model.output.minCount > 1
        ? request.quantity * model.output.minCount
        : totalOutputCount(model.modality, request.quantity, parameters);
  } catch (error) {
    if (error instanceof OutputCountError) {
      throw new QuoteValidationError(error.code, error.message);
    }
    throw error;
  }
  if (model.output.type !== model.modality) {
    throw new QuoteValidationError(
      "MODEL_OUTPUT_MISMATCH",
      "The model output type does not match the generation modality",
    );
  }
  if (count < model.output.minCount || count > model.output.maxCount) {
    throw new QuoteValidationError(
      "OUTPUT_COUNT_UNSUPPORTED",
      `Requested ${count} outputs; this model supports ${model.output.minCount}-${model.output.maxCount}`,
    );
  }
  return count;
}

/**
 * 参考视频的可计费秒数。秒数本身是公开契约参数（referenceVideoDurations，与
 * referenceVideos 成对、合计不超过目录声明的上限），费率由计价侧决定：站点单独
 * 发布了参考视频费率就按那个价，没发布就按当前档的每秒价（H3 系列描述口径）。
 * 模型没发布这个参数、或本次请求没带合法秒数时为 0，其他模型行为不变。
 */
/**
 * 参考视频秒数是否参与计价。目录里三种口径：
 * 1. 单独发布参考视频每秒费率（可灵、Gemini Omni）——加收；
 * 2. 描述写「参考视频同档每秒价加收」（H3 / happywan / wan3.0 线路七）——加收；
 * 3. 描述写「参考视频不收费 / 本身不计费」（S-2.0/2.5）——不加收，秒数只用于
 *    校验数量与 15 秒上限。
 * 报价前实测秒数只对 1、2 两类执行：对第 3 类实测会把免费素材算进账单。
 */
function billsReferenceVideoSeconds(model: PublicModel) {
  const pricing = model.pricing;
  if (pricing.unit !== "second") return false;
  if (
    pricing.referenceVideoCreditMicrosPerSecond !== undefined ||
    pricing.referenceVideoYuanMicrosPerSecond !== undefined
  )
    return true;
  const description = model.description ?? "";
  if (!description.includes("参考视频")) return false;
  if (/参考视频(本身)?不(收费|计费)|参考视频免费/.test(description)) return false;
  return /参考视频[^|]*(加收|按当前档每秒价|按当前分辨率单价)/.test(description);
}

function referenceVideoBillableSeconds(model: PublicModel, parameters: Record<string, unknown>) {
  if (!declaresReferenceVideoDurations(model)) return 0;
  const durations = sanitizeReferenceVideoDurations(
    parameters[REFERENCE_VIDEO_DURATIONS_PARAMETER],
  );
  return durations === null ? 0 : sumReferenceVideoDurations(durations);
}

/**
 * 参考图超量固定费：免费张数与每张单价都从目录发布的规则读（H3 系列描述原文
 * 「参考图前 5 张免费，第 6 张起每张 0.1 元」，2026-09-23 运营确认照此执行）。
 * 目录没发布这条规则的模型不收超量费——这条规则属于明确声明它的模型，不能按
 * 「模型带参考视频参数」一刀切加收。
 */
function referenceImageOverageCharge(model: PublicModel, request: GenerationQuoteRequest) {
  const rule = model.pricing.referenceImageOverage;
  if (!rule) return { creditMicros: 0, yuanMicros: 0 };
  const images =
    request.inputs.images + (request.inputs.styleImages ?? 0) + (request.inputs.elementImages ?? 0);
  const overage = Math.max(0, images - rule.freeCount);
  if (!overage) return { creditMicros: 0, yuanMicros: 0 };
  return {
    creditMicros: Math.ceil(overage * rule.yuanMicrosEach * model.pricing.creditsPerYuan),
    yuanMicros: Math.ceil(overage * rule.yuanMicrosEach),
  };
}

function isRequestPricedFixedMultiOutputImage(model: PublicModel) {
  return (
    model.modality === "image" &&
    model.pricing.unit === "request" &&
    model.output.minCount === model.output.maxCount &&
    model.output.minCount > 1
  );
}

function calculateTokenAmount(pricing: ModelPricing, request: GenerationQuoteRequest) {
  if (request.inputTokens === undefined || request.maxOutputTokens === undefined) {
    throw new QuoteValidationError(
      "TOKEN_ESTIMATE_REQUIRED",
      "文本模型报价需要输入与最大输出 Token 估算",
    );
  }
  const inputCredits = pricing.inputCreditMicrosPerMillion;
  const outputCredits = pricing.outputCreditMicrosPerMillion;
  const inputYuan = pricing.inputYuanMicrosPerMillion;
  const outputYuan = pricing.outputYuanMicrosPerMillion;
  if (
    (inputCredits === undefined || outputCredits === undefined) &&
    (inputYuan === undefined || outputYuan === undefined)
  ) {
    throw new QuoteValidationError("PRICE_NOT_AVAILABLE", "当前模型价格暂时无法确认");
  }
  const quantity = request.quantity;
  const creditMicros = Math.ceil(
    (((inputCredits ?? yuanToCredits(inputYuan!, pricing.creditsPerYuan)) * request.inputTokens) /
      1_000_000 +
      ((outputCredits ?? yuanToCredits(outputYuan!, pricing.creditsPerYuan)) *
        request.maxOutputTokens) /
        1_000_000) *
      quantity,
  );
  const yuanMicros = Math.ceil(
    (((inputYuan ?? creditsToYuan(inputCredits!, pricing.creditsPerYuan)) * request.inputTokens) /
      1_000_000 +
      ((outputYuan ?? creditsToYuan(outputCredits!, pricing.creditsPerYuan)) *
        request.maxOutputTokens) /
        1_000_000) *
      quantity,
  );
  return { creditMicros, yuanMicros, estimated: true };
}

/**
 * token 计价视频模型的预扣报价：金额 = 时长 × 站点发布的元/秒参考价。
 * 报价在 quantity 上相乘，与按秒计价的视频模型保持同一口径。
 * 站点没有发布参考价时明确报「无法确认价格」，绝不用别处的单价凑一个数出来。
 */
function calculateVideoReferenceAmount(
  model: PublicModel,
  request: GenerationQuoteRequest,
  parameters: Record<string, unknown>,
) {
  const pricing = model.pricing;
  const referenceYuanMicros = pricing.estimatedYuanMicrosPerSecond;
  if (referenceYuanMicros === undefined) {
    throw new QuoteValidationError("PRICE_NOT_AVAILABLE", "当前模型价格暂时无法确认");
  }
  const duration = parameters.duration_seconds ?? parameters.duration ?? parameters.seconds;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) {
    throw new QuoteValidationError("MISSING_DURATION", "当前视频模型需要有效时长");
  }
  const units = duration * request.quantity;
  const yuanMicros = Math.ceil(referenceYuanMicros * units);
  const creditMicros = Math.ceil(yuanToCredits(yuanMicros, pricing.creditsPerYuan));
  return { creditMicros, yuanMicros, estimated: true };
}

function invalidType(parameter: ModelParameter): never {
  throw new QuoteValidationError("INVALID_PARAMETER_TYPE", `${parameter.label}格式不正确`);
}
function sameValue(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * 命中价格分档：**条件全部命中且条件最多**的那一档。
 *
 * 这里以前是 `tiers.find(条件全命中)`，三个静默退化都直接变成少收（用户
 * 2026-11-05 报障「480/720 双档模型换分辨率不改变计费，全按 480 收」）：
 *
 * 1. `when: {}` 的空条件档在 `.every()` 下恒真。站点只要把基准价发布成一条
 *    无条件档（或它的字段名对不上参数名，被过滤成 `{}`），第一档就吞掉所有
 *    请求，后面的分辨率档永远轮不到——全部按最低档结算。
 * 2. 上游偶有 `720P` / `720p` 的大小写差异。精确比较会让「720P」打不进
 *    「720p」档，直接回落到基准价（通常是更便宜的那一档）。
 * 3. 宽泛档（只看 quality）排在精确档（resolution + quality）前面时，`find`
 *    会先命中宽泛档：精确档永远收不到钱。
 *
 * 空条件档不再参与命中，只在没有任何条件档命中、且目录没发布基准价时兜底，
 * 保留「无条件档就是这个模型的基准价」的原始语义。
 */
function matchingPricingTier(tiers: ModelPricing["tiers"], parameters: Record<string, unknown>) {
  let matched: { tier: ModelPricing["tiers"][number]; conditions: number } | null = null;
  let unconditional: ModelPricing["tiers"][number] | null = null;
  for (const tier of tiers) {
    const conditions = Object.entries(tier.when);
    if (!conditions.length) {
      unconditional ??= tier;
      continue;
    }
    if (!conditions.every(([name, value]) => matchesPricingCondition(name, value, parameters)))
      continue;
    if (!matched || conditions.length > matched.conditions)
      matched = { tier, conditions: conditions.length };
  }
  return matched?.tier ?? unconditional;
}

/**
 * 分档条件里的区间写法：`<参数名>_min` / `<参数名>_max`。目录用它表达
 * 「2-15 秒一档、16-30 秒一档」（minimax-h3-30s），而分档匹配过去只做
 * 参数名精确相等，区间条件永远不命中，20/30 秒全部回落到基准价，每单少收
 * 0.10 元（2026-12-11 账单核对）。这里把区间名还原成参数名后做数值比较，
 * 时长参数的 duration / duration_seconds / seconds 三个兼容名都认。
 */
function matchesPricingCondition(
  name: string,
  expected: unknown,
  parameters: Record<string, unknown>,
) {
  const range = pricingRangeCondition(name, parameters);
  if (!range) return samePricingValue(parameters[name], expected);
  const actual = Number(range.value);
  const boundary = Number(expected);
  if (!Number.isFinite(actual) || !Number.isFinite(boundary)) return false;
  return range.kind === "min" ? actual >= boundary : actual <= boundary;
}

const PRICING_DURATION_ALIASES = ["duration_seconds", "duration", "seconds"] as const;

function pricingRangeCondition(
  name: string,
  parameters: Record<string, unknown>,
): { kind: "min" | "max"; value: unknown } | null {
  const match = /^(.*)_(min|max)$/.exec(name);
  if (!match) return null;
  const base = match[1] ?? "";
  const kind = match[2] === "min" ? "min" : "max";
  const candidates: string[] =
    base === "duration" || base === "duration_seconds" || base === "seconds"
      ? [base, ...PRICING_DURATION_ALIASES]
      : [base];
  const key = candidates.find((candidate) => parameters[candidate] !== undefined);
  return key ? { kind, value: parameters[key] } : null;
}

/**
 * 分档条件的比较口径：字符串忽略大小写与首尾空格（选项值由目录决定，上游改写
 * 大小写不代表换了档），其余类型按 JSON 结构精确比较。
 */
function samePricingValue(left: unknown, right: unknown) {
  if (typeof left === "string" && typeof right === "string")
    return left.trim().toLowerCase() === right.trim().toLowerCase();
  return sameValue(left, right);
}

function creditsToYuan(creditMicros: number, creditsPerYuan: number) {
  return creditMicros / creditsPerYuan;
}

function yuanToCredits(yuanMicros: number, creditsPerYuan: number) {
  return yuanMicros * creditsPerYuan;
}

function formatMicros(value: number) {
  const whole = Math.floor(value / 1_000_000);
  const fraction = String(value % 1_000_000)
    .padStart(6, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}
