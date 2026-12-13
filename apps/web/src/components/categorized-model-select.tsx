import type { PublicModel } from "@weftcanvas/contracts";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, LayoutGrid, Search, Sparkles, X } from "lucide-react";

import { ModelVendorIcon } from "./model-vendor-icon";

import { isCustomModelKey } from "../lib/custom-api";
import { computeModelMenuPlacement, type ModelMenuPlacement } from "../lib/model-menu-placement";
import { modelVendorOf, type ModelVendorKey } from "../lib/model-vendor";
import {
  modelConfiguredUnitPriceLabel,
  modelPickerLabel,
  modelPriceLabel,
} from "./generation-model-select";

/** 运营分区：稳定主推（缺省）/ 特惠引流。 */
export function isPromoZoneModel(model: PublicModel) {
  return model.zone === "promo";
}

/** 能量档位：按真实成功率分三档着色（与特惠免责声明互补，不冲突）。 */
export type ModelEnergyTier = "high" | "mid" | "low";

export function modelEnergyTier(successRate: number): ModelEnergyTier {
  if (successRate >= 0.9) return "high";
  if (successRate >= 0.7) return "mid";
  return "low";
}

/**
 * 模型选择器的能量显示：把服务端聚合的近 7 天成功率转成「条 + 百分比」。
 * 无 health（样本不足/未接库）返回 null，调用方整块不渲染。
 */
export function modelEnergyDisplay(model: PublicModel): {
  percent: number;
  tier: ModelEnergyTier;
  title: string;
} | null {
  const health = model.health;
  if (!health) return null;
  const percent = Math.round(health.successRate * 100);
  const days = Math.max(1, Math.round(health.windowHours / 24));
  return {
    percent,
    tier: modelEnergyTier(health.successRate),
    title: `近 ${days} 天真实成功率 ${percent}%（${health.sampleCount} 次生成）`,
  };
}

/** 分类内稳定区与特惠区的分界声明。 */
export const PROMO_MODEL_NOTICE = "以下为特惠模型：随时可能下架或不可用，可用时也不保证成功率";

/** 分区内排序：稳定模型在上、特惠模型贴底（每个分类 tab 内部同序）。 */
export function partitionModelsByZone(models: PublicModel[]): PublicModel[] {
  const stable = models.filter((model) => !isPromoZoneModel(model));
  const promo = models.filter((model) => isPromoZoneModel(model));
  return promo.length ? [...stable, ...promo] : models;
}

type Category = {
  id: string;
  label: string;
  match: (model: PublicModel) => boolean;
  /** 分类对应的厂商（有就画官方 mark）。 */
  vendor?: ModelVendorKey;
  /** tab 上的数量徽标。 */
  count?: number;
};

/**
 * 分类口径照抄 API 站「模型广场」（console `/pricing`）的模型族（series）：
 * `features/pricing/constants.ts` 的 `MODEL_SERIES_BY_CATEGORY` 决定标签与顺序，
 * `features/pricing/lib/filters.ts` 的 `getModelSeries` 决定归属规则。
 *
 * - 图片：香蕉 / 可灵图片 / Minimax H3 Image / Z-Image Turbo / Flux /
 *   全能模型2.6 / 全能模型2.5 / 全能模型2 / Midjourney / Seedream / Grok / 其他。
 *   2.6 必须排在 2.5、2 前面：2.6 的 id 里带 `gpt-image-2`，先认 2 会把它吞掉。
 * - 视频：2.0 / 2.5 / 2.5flash / 2.0fast / 2.0mini / Minimax / Vidu / MAGI2 /
 *   可灵 / muse / omni / Veo / Runway / Wan / Grok / 视频超分 / 其他。
 *   显式家族先认领（视频超分、Minimax、2.5flash、Vidu、MAGI2、可灵、muse、
 *   omni、Veo、Runway、Wan、Grok），S 系 / Seedance 的代际档最后兜底。
 * - 音频：Seed / Suno / Gemini / 其他。
 *
 * API 站没单开系列的模型（Ideogram / Recraft / FIBO / Krea / Gen-4 / Muse Image /
 * P-Image）这里同样留在「其他」：两边共用一张分类表，不各写一份。
 * 这里只描述系列归属。实际选择器使用下方的厂商分组和跨厂商搜索。
 */
type ModelSeriesRule = {
  id: string;
  label: string;
  match: (model: PublicModel) => boolean;
};

function modelText(model: PublicModel) {
  return `${model.id} ${model.label}`.toLowerCase();
}

function modelHas(model: PublicModel, markers: readonly string[]) {
  const text = modelText(model);
  return markers.some((marker) => text.includes(marker));
}

const IMAGE_SERIES: readonly ModelSeriesRule[] = [
  {
    id: "banana",
    label: "香蕉",
    match: (model) => modelHas(model, ["nano-banana", "banana", "香蕉"]),
  },
  {
    id: "kling-image",
    label: "可灵图片",
    match: (model) => modelHas(model, ["kling", "可灵"]),
  },
  {
    id: "minimax-h3-image",
    label: "Minimax H3 Image",
    match: (model) => /minimax[\s_-]*h3[\s_-]*image/i.test(modelText(model)),
  },
  {
    id: "z-image",
    label: "Z-Image Turbo",
    match: (model) => /z[\s_-]*image/i.test(modelText(model)),
  },
  { id: "flux", label: "Flux", match: (model) => modelHas(model, ["flux"]) },
  {
    id: "omni-2-6",
    label: "全能模型2.6",
    match: (model) => /gpt[\s_-]*image[\s_-]*2\.6|全能模型2\.6/i.test(modelText(model)),
  },
  {
    id: "omni-2-5",
    label: "全能模型2.5",
    match: (model) => /gpt[\s_-]*image[\s_-]*2\.5|全能模型2\.5/i.test(modelText(model)),
  },
  {
    id: "omni-2",
    label: "全能模型2",
    match: (model) => /gpt[\s_-]*image[\s_-]*2|image2|全能模型2/i.test(modelText(model)),
  },
  {
    id: "midjourney",
    label: "Midjourney",
    match: (model) => modelHas(model, ["midjourney", "mj-"]),
  },
  { id: "seedream", label: "Seedream", match: (model) => modelHas(model, ["seedream"]) },
  { id: "grok", label: "Grok", match: (model) => modelHas(model, ["grok"]) },
];

/**
 * 图片族的判定顺序（API 站 `getModelSeries` 的顺序）：Midjourney → Seedream →
 * 香蕉 → 可灵图片 → Minimax H3 Image → Z-Image → Flux → 2.6 → 2.5 → 2 → Grok。
 * 展示顺序用 `IMAGE_SERIES` 的顺序，两者分开是为了「先认领」与「怎么排」解耦。
 */
const IMAGE_SERIES_PRECEDENCE = [
  "midjourney",
  "seedream",
  "banana",
  "kling-image",
  "minimax-h3-image",
  "z-image",
  "flux",
  "omni-2-6",
  "omni-2-5",
  "omni-2",
  "grok",
] as const;

/**
 * 2.0 / 2.5 / 2.0fast / 2.0mini 是按「代际线」分的，不是按渠道：S 系（S-… /
 * 卡人脸 / 可人脸）和字节 Seedance 走同一套代际规则——Seedance 2.0 的 903 /
 * 933 就属于 2.0，Seedance 2.5 属于 2.5，fast / mini 也是同理。只有代际之外的
 * 厂商（Minimax / Vidu / MAGI2 / 可灵 / muse / omni / Veo / Runway / Wan /
 * Grok）才按厂商单独开分类。
 */
function isGenerationFamily(model: PublicModel) {
  return isSFamily(model) || /seedance/i.test(modelText(model));
}

function isSFamily(model: PublicModel) {
  return /^S-/i.test(model.id) || /卡人脸|可人脸/.test(model.label);
}

/** 公开名优先、id 兜底：站点的代际标记有时只写在展示名里。 */
function generationName(model: PublicModel) {
  return `${model.label} ${model.id}`.toLowerCase();
}

function isS25Flash(model: PublicModel) {
  const text = generationName(model);
  if (!isGenerationFamily(model)) return false;
  // `S-2.5满血-flash` 没有连字符、也没有 `2.5flash` 标记，按「S-2.5 + flash」认。
  return (
    text.includes("2.5flash") ||
    text.includes("s-2.5-flash") ||
    (text.includes("2.5") && text.includes("flash"))
  );
}

function isS20Fast(model: PublicModel) {
  return isGenerationFamily(model) && generationName(model).includes("fast");
}

function isS20Mini(model: PublicModel) {
  // 与 API 站一致：S 系里带 mini 就进 2.0mini，不要求同时带 2.0 标记
  // （`S-mini` 这类裸代际名也认）。
  return isGenerationFamily(model) && generationName(model).includes("mini");
}

function isS25(model: PublicModel) {
  const text = generationName(model);
  if (!isGenerationFamily(model)) return false;
  return text.includes("2.5") && !text.includes("fast") && !text.includes("mini");
}

function isS20(model: PublicModel) {
  const text = generationName(model);
  if (!isGenerationFamily(model)) return false;
  return (
    text.includes("2.0") &&
    !text.includes("2.5") &&
    !text.includes("fast") &&
    !text.includes("mini")
  );
}

const VIDEO_SERIES: readonly ModelSeriesRule[] = [
  { id: "2.0", label: "2.0", match: (model) => isS20(model) },
  { id: "2.5", label: "2.5", match: (model) => isS25(model) },
  { id: "2.5flash", label: "2.5flash", match: (model) => isS25Flash(model) },
  { id: "2.0fast", label: "2.0fast", match: (model) => isS20Fast(model) },
  { id: "2.0mini", label: "2.0mini", match: (model) => isS20Mini(model) },
  {
    id: "minimax",
    label: "Minimax",
    match: (model) => modelHas(model, ["minimax", "mini-h3"]),
  },
  { id: "vidu", label: "Vidu", match: (model) => modelHas(model, ["vidu"]) },
  { id: "magi2", label: "MAGI2", match: (model) => /magi[\s_-]?2/i.test(modelText(model)) },
  { id: "kling", label: "可灵", match: (model) => modelHas(model, ["kling", "可灵"]) },
  { id: "muse", label: "muse", match: (model) => modelHas(model, ["muse"]) },
  {
    id: "omni",
    label: "omni",
    match: (model) => modelHas(model, ["gemini-omni", "omni-flash", "omni-"]),
  },
  { id: "veo", label: "Veo", match: (model) => modelHas(model, ["veo"]) },
  { id: "runway", label: "Runway", match: (model) => modelHas(model, ["runway"]) },
  {
    id: "wan",
    label: "Wan",
    match: (model) => modelHas(model, ["wan3", "wan-3.0", "happywan"]),
  },
  { id: "grok", label: "Grok", match: (model) => modelHas(model, ["grok"]) },
  {
    id: "upscale",
    label: "视频超分",
    // 只认两张卡：H3 的「视频超分」（精确公开名）与 relayvsr 的
    // 「relayvsr-高质量超分」；其它带「超分」字样的身份留在各自系列。
    match: (model) =>
      model.id.trim() === "视频超分" ||
      model.label.trim() === "视频超分" ||
      /relayvsr/i.test(modelText(model)),
  },
];

/**
 * 视频族的判定顺序（API 站 `getModelSeries` 的顺序）：显式家族优先，
 * S 系 / Seedance 的代际档最后兜底（mini → fast → 2.5 → 2.0）。
 * `视频超分` 必须排在 Minimax 前面：H3 视频超分挂 minimax 标记时不能被吞掉；
 * `2.5flash` 必须排在 2.0fast / 2.5 前面，否则 `S-2.5满血-flash` 会被并进 2.5。
 */
const VIDEO_SERIES_PRECEDENCE = [
  "upscale",
  "minimax",
  "2.5flash",
  "vidu",
  "magi2",
  "kling",
  "muse",
  "omni",
  "veo",
  "runway",
  "wan",
  "grok",
  "2.0mini",
  "2.0fast",
  "2.5",
  "2.0",
] as const;

const AUDIO_SERIES: readonly ModelSeriesRule[] = [
  {
    id: "seed",
    label: "Seed",
    match: (model) => modelHas(model, ["seed-audio", "seed-tts"]),
  },
  { id: "suno", label: "Suno", match: (model) => modelHas(model, ["suno"]) },
  { id: "gemini", label: "Gemini", match: (model) => modelHas(model, ["gemini"]) },
];

function seriesForModality(modality: PublicModel["modality"]): readonly ModelSeriesRule[] {
  if (modality === "video") return VIDEO_SERIES;
  if (modality === "image") return IMAGE_SERIES;
  if (modality === "audio") return AUDIO_SERIES;
  return [];
}

export function buildCategories(
  modality: PublicModel["modality"],
  models: PublicModel[],
): Category[] {
  if (isCustomModelKey(models[0]?.id ?? ""))
    return [{ id: "custom", label: "自有 API", match: () => true }];
  const series = seriesForModality(modality);
  if (!series.length) {
    return models.length
      ? [{ id: "other", label: "其他", match: () => true }]
      : [{ id: "all", label: "全部", match: () => true }];
  }
  const precedence: readonly string[] =
    modality === "video"
      ? VIDEO_SERIES_PRECEDENCE
      : modality === "image"
        ? IMAGE_SERIES_PRECEDENCE
        : series.map((rule) => rule.id);
  // 先按 API 站的判定顺序给每个模型认领一个族，再按展示顺序建 tab：
  // 「先认领」决定归属，「怎么排」只影响标签顺序，两件事不互相绑死。
  const rulesById = new Map(series.map((rule) => [rule.id, rule]));
  const assigned = new Map<string, string>();
  for (const model of models) {
    for (const id of precedence) {
      const rule = rulesById.get(id);
      if (rule?.match(model)) {
        assigned.set(model.id, id);
        break;
      }
    }
  }
  const categories: Category[] = [];
  for (const rule of series) {
    if (!models.some((model) => assigned.get(model.id) === rule.id)) continue;
    categories.push({
      id: rule.id,
      label: rule.label,
      match: (model) => assigned.get(model.id) === rule.id,
    });
  }
  // Anything not covered by a named rule falls into "其他" so nothing is lost.
  if (models.some((model) => !assigned.has(model.id)))
    categories.push({ id: "other", label: "其他", match: (model) => !assigned.has(model.id) });
  return categories.length ? categories : [{ id: "all", label: "全部", match: () => true }];
}

/**
 * 模型选择器的**厂商视图**：与 Agent 抽屉、模型广场同一套口径——
 * 按厂商聚合（OpenAI / Gemini / 可灵 / Midjourney…），数量多的排前面，「其他」永远贴底。
 *
 * 之前这里按“系列”分（全能模型2.6 / 2.5 / 2…），与抽屉里的厂商分类不是一回事：
 * 同一个选择器，两个入口两套分类，用户根本建不起位置感。
 */
export function buildVendorCategories(models: PublicModel[]): Category[] {
  if (!models.length) return [FALLBACK_CATEGORY];
  const groups = new Map<string, { label: string; vendor: ModelVendorKey; ids: string[] }>();
  const vendorOf = new Map<string, string>();
  for (const model of models) {
    const vendor = isCustomModelKey(model.id)
      ? { key: "custom" as const, label: "自有 API" }
      : modelVendorOf(model.id, model.label);
    vendorOf.set(model.id, vendor.key);
    const existing = groups.get(vendor.key);
    if (existing) existing.ids.push(model.id);
    else groups.set(vendor.key, { label: vendor.label, vendor: vendor.key, ids: [model.id] });
  }
  const ordered = [...groups.entries()].sort(([, left], [, right]) => {
    if (left.vendor === "generic") return 1;
    if (right.vendor === "generic") return -1;
    return right.ids.length - left.ids.length;
  });
  return ordered.map(([key, group]) => ({
    id: key,
    label: group.label,
    vendor: group.vendor,
    count: group.ids.length,
    match: (model: PublicModel) => vendorOf.get(model.id) === key,
  }));
}

/**
 * 运营分区视图：不单独设「特惠」tab——特惠模型（zone="promo"）留在它本来
 * 命中的分类里，由列表渲染时排在稳定模型之后（partitionModelsByZone），
 * 分界处展示 PROMO_MODEL_NOTICE。分类 match 是按 id/label 的正则谓词，
 * 直接对全量模型分类即可。
 */
export function buildZonedCategories(
  modality: PublicModel["modality"],
  models: PublicModel[],
): Category[] {
  return buildVendorCategories(models).map((category) => {
    if (modality !== "video") return category;
    if (category.id === "jimeng") return { ...category, label: "即梦 Seedance" };
    if (category.id === "qwen") return { ...category, label: "通义 Wan" };
    return category;
  });
}

/** 极端兜底分类：任何情况下都不允许 categories 为空导致 [0] 取值崩溃。 */
const FALLBACK_CATEGORY: Category = { id: "all", label: "全部", match: () => true };

// Search within the current modality, including the API id when its public
// label omits a route. A query such as “seedance 2.5 flash” matches S-2.5-Flash.
const compact = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s._-]+/g, "");

export function searchPickerModels(models: PublicModel[], query: string) {
  const terms = query.normalize("NFKC").trim().split(/\s+/).map(compact).filter(Boolean);
  if (!terms.length) return models;
  return models.filter((model) => {
    const vendor = isCustomModelKey(model.id)
      ? { key: "custom", label: "自有 API" }
      : modelVendorOf(model.id, model.label);
    const family =
      vendor.key === "jimeng"
        ? model.modality === "video"
          ? "seedance"
          : "seedream"
        : vendor.key === "qwen" && model.modality === "video"
          ? "通义 wan"
          : "";
    const shorthand = family === "seedance" ? model.id.replace(/^s[-_ ]/i, "Seedance") : "";
    const text = [
      model.id,
      model.label,
      modelPickerLabel(model),
      vendor.key,
      vendor.label,
      family,
      shorthand,
    ]
      .map(compact)
      .join(" ");
    return terms.every((term) => text.includes(term));
  });
}

export function CategorizedModelSelect({
  value,
  models,
  disabled = false,
  onChange,
  ariaLabel = "模型",
  placeholder = "选择模型",
  selectedParameters,
}: {
  value: string;
  models: PublicModel[];
  disabled?: boolean;
  onChange: (modelId: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  /** 当前节点已配置的参数：模型行按它显示「按当前参数」的单价。 */
  selectedParameters?: Record<string, unknown>;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  /**
   * 菜单走 portal + fixed 定位：生成台贴着视口底部，菜单又开在节点面板/工具栏
   * 之上，原来的 absolute 定位会被祖先的 overflow 与 z-index 截断（列表顶部被
   * 一起盖住）。改成按触发器矩形在视口内定位，空间不够就朝下开、并限高滚动。
   *
   * 朝上开时贴 **底边** 定位（写 bottom，不写 top）：菜单内容比限高矮的时候，
   * 底边依旧距触发器 8px，不会像按 top=矩形顶-限高 那样留下一大段空档（图二
   * 那种「菜单飘在老远处」）。限高只取该侧真实可用空间，绝不越界——越界后
   * 菜单顶部会被视口切掉，分类标签只剩半行（图三）。
   */
  const [menuStyle, setMenuStyle] = useState<ModelMenuPlacement | null>(null);
  const modality = models[0]?.modality ?? "image";
  const categories = useMemo(() => {
    const vendors = buildZonedCategories(modality, models);
    return models.length ? [{ ...FALLBACK_CATEGORY, count: models.length }, ...vendors] : vendors;
  }, [modality, models]);
  const selected = models.find((model) => model.id === value) ?? null;
  const [activeCategoryId, setActiveCategoryId] = useState("all");
  const [query, setQuery] = useState("");
  const optionsRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const changeCategory = (id: string) => {
    setQuery("");
    setActiveCategoryId(id);
  };

  useLayoutEffect(() => {
    if (optionsRef.current) optionsRef.current.scrollTop = 0;
  }, [activeCategoryId, query, open]);

  const positionMenu = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setMenuStyle(
      computeModelMenuPlacement({
        trigger: { left: rect.left, top: rect.top, bottom: rect.bottom },
        viewportWidth: document.documentElement.clientWidth,
        viewportHeight: document.documentElement.clientHeight,
      }),
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setMenuStyle(null);
      return;
    }
    positionMenu();
    const onScrollOrResize = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      positionMenu();
    };
    window.addEventListener("resize", onScrollOrResize);
    // capture：面板内部的滚动容器不会冒泡到 window，这里用捕获阶段统一跟随。
    window.addEventListener("scroll", onScrollOrResize, true);
    return () => {
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("scroll", onScrollOrResize, true);
    };
  }, [open, positionMenu]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (rootRef.current && !rootRef.current.contains(target)) setOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  const activeCategory =
    categories.find((category) => category.id === activeCategoryId) ??
    categories[0] ??
    FALLBACK_CATEGORY;
  // 分类内稳定在上、特惠贴底；分界处插入免责声明。
  const activeModels = useMemo(
    () =>
      partitionModelsByZone(
        query.trim()
          ? searchPickerModels(models, query)
          : models.filter((model) => activeCategory.match(model)),
      ),
    [activeCategory, models, query],
  );

  if (!models.length) {
    return (
      <button type="button" className="wc-cat-select-trigger" disabled aria-label={ariaLabel}>
        <span>{placeholder}</span>
      </button>
    );
  }

  return (
    <div className="wc-cat-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="wc-cat-select-trigger"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            changeCategory("all");
            setOpen(true);
            requestAnimationFrame(() => searchRef.current?.focus({ preventScroll: true }));
          }
        }}
        onClick={() => {
          if (!open) changeCategory("all");
          setOpen((value) => !value);
        }}
      >
        {selected ? (
          <ModelVendorIcon
            vendor={modelVendorOf(selected.id, modelPickerLabel(selected)).key}
            size={16}
            className="wc-cat-select-vendor"
          />
        ) : (
          <Sparkles aria-hidden="true" className="wc-cat-select-icon" />
        )}
        <span
          className="wc-cat-select-value"
          title={selected ? modelPickerLabel(selected) : undefined}
        >
          {selected ? modelPickerLabel(selected) : placeholder}
        </span>
        {selected && isPromoZoneModel(selected) ? (
          <span className="wc-cat-select-promo-badge">特惠</span>
        ) : null}
        {selected ? (
          <span className="wc-cat-select-meta">
            {selectedParameters
              ? modelConfiguredUnitPriceLabel(selected, selectedParameters)
              : modelPriceLabel(selected)}
          </span>
        ) : null}
        <ChevronDown aria-hidden="true" className="wc-cat-select-caret" />
      </button>

      {open && menuStyle
        ? createPortal(
            <div
              ref={menuRef}
              className="wc-cat-select-menu wc-cat-select-menu--floating wc-agent-model-menu wc-generation-picker"
              data-side={menuStyle.above ? "above" : "below"}
              role="dialog"
              aria-label={ariaLabel}
              onBlur={(event) => {
                const destination = event.relatedTarget;
                if (
                  destination instanceof Node &&
                  !event.currentTarget.contains(destination) &&
                  !rootRef.current?.contains(destination)
                )
                  setOpen(false);
              }}
              style={{
                left: menuStyle.left,
                width: menuStyle.width,
                maxHeight: menuStyle.maxHeight,
                ...(menuStyle.above
                  ? { top: "auto", bottom: menuStyle.offset }
                  : { bottom: "auto", top: menuStyle.offset }),
              }}
            >
              <div
                className="wc-cat-select-tabs wc-agent-model-tabs"
                role="tablist"
                aria-label="模型厂商"
                aria-orientation={menuStyle.width < 544 ? "horizontal" : "vertical"}
                style={
                  {
                    // Reserve both borders and 6px insets, then a 1px gap between
                    // tabs. Keep 24px targets even if a very short menu must scroll.
                    "--picker-row":
                      Math.max(
                        24,
                        Math.min(
                          36,
                          Math.floor((menuStyle.maxHeight - 13) / categories.length) - 1,
                        ),
                      ) + "px",
                  } as React.CSSProperties
                }
              >
                {categories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    role="tab"
                    aria-selected={category.id === activeCategory.id}
                    className={category.id === activeCategory.id ? "is-active" : undefined}
                    onClick={() => changeCategory(category.id)}
                  >
                    {category.vendor ? (
                      <ModelVendorIcon
                        vendor={category.vendor}
                        size={14}
                        className="wc-vendor-icon--tab"
                      />
                    ) : (
                      <LayoutGrid size={14} aria-hidden="true" />
                    )}
                    <span>{category.label}</span>
                    {category.count ? <i aria-hidden="true">{category.count}</i> : null}
                  </button>
                ))}
              </div>
              <div className="wc-picker-body">
                <div className="wc-picker-search">
                  <Search size={15} aria-hidden="true" />
                  <input
                    ref={searchRef}
                    aria-label="搜索全部模型"
                    placeholder="搜索模型、厂商或线路"
                    value={query}
                    onChange={(event) => {
                      setActiveCategoryId("all");
                      setQuery(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      // The portal can be owned by a generation form or a canvas node.
                      event.stopPropagation();
                      if (event.nativeEvent.isComposing) return;
                      if (event.key === "Escape") {
                        event.preventDefault();
                        if (query) setQuery("");
                        else {
                          setOpen(false);
                          triggerRef.current?.focus({ preventScroll: true });
                        }
                      } else if (event.key === "ArrowDown" || event.key === "Enter") {
                        event.preventDefault();
                        optionsRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
                      }
                    }}
                  />
                  {query && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      onClick={() => {
                        setQuery("");
                        searchRef.current?.focus();
                      }}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                  <span role="status">
                    {activeModels.length} / {models.length} 个模型
                  </span>
                </div>
                <div
                  className="wc-cat-select-options"
                  role="listbox"
                  aria-label={ariaLabel}
                  ref={optionsRef}
                >
                  {!activeModels.length && (
                    <p className="wc-picker-empty">没有匹配的模型，试试其他名称或线路</p>
                  )}
                  {activeModels.map((model, index) => {
                    const active = model.id === value;
                    const promo = isPromoZoneModel(model);
                    const energy = modelEnergyDisplay(model);
                    const isPromoBlockStart =
                      promo && (index === 0 || !isPromoZoneModel(activeModels[index - 1]!));
                    return (
                      <Fragment key={model.id}>
                        {promo && isPromoBlockStart ? (
                          <p className="wc-cat-select-promo-note" role="note">
                            {PROMO_MODEL_NOTICE}
                          </p>
                        ) : null}
                        <button
                          type="button"
                          role="option"
                          title={model.id}
                          aria-selected={active}
                          className={active ? "is-selected" : undefined}
                          onClick={() => {
                            onChange(model.id);
                            triggerRef.current?.focus({ preventScroll: true });
                            setOpen(false);
                          }}
                        >
                          <ModelVendorIcon
                            vendor={modelVendorOf(model.id, modelPickerLabel(model)).key}
                            size={16}
                            tile
                          />
                          <span className="wc-cat-select-option-stack">
                            <span className="wc-cat-select-option-copy">
                              <strong>{modelPickerLabel(model)}</strong>
                              {/* 价格紧跟模型名：原来 price 推到行尾，名字与价格隔得太远不好对照 */}
                              <span className="wc-cat-select-option-price">
                                {modelPriceLabel(model)}
                              </span>
                              {promo ? (
                                <span className="wc-cat-select-promo-badge">特惠</span>
                              ) : null}
                              {energy ? (
                                <span
                                  className={`wc-cat-select-energy is-${energy.tier}`}
                                  title={energy.title}
                                >
                                  <span className="wc-cat-select-energy-bar" aria-hidden="true">
                                    <i style={{ width: `${energy.percent}%` }} />
                                  </span>
                                  <em>{energy.percent}%</em>
                                </span>
                              ) : null}
                            </span>
                            {model.description ? (
                              <small
                                className="wc-cat-select-option-desc"
                                title={model.description}
                              >
                                {model.description}
                              </small>
                            ) : null}
                          </span>
                          {active ? (
                            <Check aria-hidden="true" className="wc-cat-select-check" />
                          ) : null}
                        </button>
                      </Fragment>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
