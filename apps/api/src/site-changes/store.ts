import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { PublicAnnouncement, PublicModelCatalog } from "@weftcanvas/contracts";
import { z } from "zod";

/**
 * 画布「站内变动」：把模型目录的上下架 / 改价，与站点公告合并成一条时间线。
 *
 * 设计取舍（与 API 站的「站内变动」对齐，但不依赖它的实现）：
 *  · 变更不是运营手填的，而是每次读目录时与上一份快照做 diff 自动记下来的。
 *    这样模型上下架、调价不需要任何后台操作，也不会漏记。
 *  · 只记录"画布用户能感知"的变化：可选择的模型、它的标签、它的零售价。
 *    上游的分组价 / 成本价不落进这条时间线，避免把内部口径暴露给用户。
 *  · 公告是"读时合并"：公告后台一改，时间线立刻反映，不需要同步写两份。
 *  · 存储与公告同款（原子写 + 进程内缓存），文件缺失或损坏按"从今天开始记"
 *    处理：不会因为首次启动就把整个目录当成"新上架"刷屏。
 */

export const siteChangeKindSchema = z.enum(["model", "price", "notice"]);
export type SiteChangeKind = z.infer<typeof siteChangeKindSchema>;

export const siteChangeEntrySchema = z
  .object({
    id: z.string().min(1).max(160),
    kind: siteChangeKindSchema,
    title: z.string().min(1).max(200),
    detail: z.string().max(600).default(""),
    /** ISO 时间；前端按本地时区分组。 */
    at: z.string().min(1),
    /** 「新上架 / 涨价 / 降价 / 公告」这类短徽标。 */
    badge: z.string().max(16).optional(),
    modelId: z.string().max(120).optional(),
    /** 公告等级，前端只用来配色。 */
    level: z.enum(["info", "important"]).optional(),
    pinned: z.boolean().optional(),
  })
  .strict();

export type SiteChangeEntry = z.infer<typeof siteChangeEntrySchema>;

const snapshotModelSchema = z
  .object({
    label: z.string().min(1),
    modality: z.string().min(1),
    unit: z.string().min(1),
    mode: z.string().min(1),
    creditMicros: z.number().int().nonnegative().nullable(),
    yuanMicros: z.number().int().nonnegative().nullable(),
    priceText: z.string().min(1),
  })
  .strict();

export const siteChangeStateSchema = z
  .object({
    entries: z.array(siteChangeEntrySchema).max(240).default([]),
    models: z.record(z.string(), snapshotModelSchema).default({}),
    catalogVersion: z.string().default(""),
    pricingVersion: z.string().default(""),
    capturedAt: z.string().default(""),
  })
  .strict();

export type SiteChangeState = z.infer<typeof siteChangeStateSchema>;
export type SiteChangeSnapshotModel = z.infer<typeof snapshotModelSchema>;

export const EMPTY_SITE_CHANGE_STATE: SiteChangeState = {
  entries: [],
  models: {},
  catalogVersion: "",
  pricingVersion: "",
  capturedAt: "",
};

const MAX_ENTRIES = 120;

export interface SiteChangeStore {
  load(): Promise<SiteChangeState>;
  save(state: SiteChangeState): Promise<void>;
}

export class JsonSiteChangeStore implements SiteChangeStore {
  private cache: SiteChangeState | null = null;
  /** 串行化写：并发读目录时不能两条 diff 互相覆盖。 */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async load() {
    if (this.cache) return this.cache;
    try {
      this.cache = siteChangeStateSchema.parse(JSON.parse(await readFile(this.filePath, "utf8")));
    } catch {
      this.cache = structuredClone(EMPTY_SITE_CHANGE_STATE);
    }
    return this.cache;
  }

  async save(state: SiteChangeState) {
    const parsed = siteChangeStateSchema.parse(state);
    const task = this.queue.then(async () => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const temporary = `${this.filePath}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(parsed, null, 2), "utf8");
      await rename(temporary, this.filePath);
      this.cache = parsed;
    });
    this.queue = task.catch(() => undefined);
    await task;
  }
}

export class MemorySiteChangeStore implements SiteChangeStore {
  private value: SiteChangeState;

  constructor(initial: SiteChangeState = EMPTY_SITE_CHANGE_STATE) {
    this.value = structuredClone(siteChangeStateSchema.parse(initial));
  }

  async load() {
    return structuredClone(this.value);
  }

  async save(state: SiteChangeState) {
    this.value = structuredClone(siteChangeStateSchema.parse(state));
  }
}

function formatCredits(micros: number | null | undefined) {
  if (micros === null || micros === undefined) return "";
  const value = micros / 1_000_000;
  return value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
}

/** 把 public model 的价格压成一行人话；token 模型不编数字。 */
export function modelPriceText(model: {
  pricing: { mode: string; unit: string; baseCreditMicros?: number };
}): string {
  if (model.pricing.mode === "token") return "按 token 计费";
  const credits = formatCredits(model.pricing.baseCreditMicros);
  if (!credits) return "价格待定";
  const unit = model.pricing.unit;
  if (unit === "image") return `${credits} 积分/张`;
  if (unit === "second") return `${credits} 积分/秒`;
  if (unit === "request") return `${credits} 积分/次`;
  return `${credits} 积分`;
}

function modalityLabel(modality: string) {
  return (
    ({ image: "生图", video: "视频", text: "文本", audio: "音频" } as Record<string, string>)[
      modality
    ] ?? modality
  );
}

function snapshotOf(model: PublicModelCatalog["models"][number]): SiteChangeSnapshotModel {
  return {
    label: model.label,
    modality: model.modality,
    unit: model.pricing.unit,
    mode: model.pricing.mode,
    creditMicros: model.pricing.baseCreditMicros ?? null,
    yuanMicros: model.pricing.baseYuanMicros ?? null,
    priceText: modelPriceText(model),
  };
}

function entryId(...parts: Array<string | number>) {
  return parts
    .map((part) => String(part).trim().toLowerCase())
    .join("|")
    .replace(/[^\p{L}\p{N}|.-]+/gu, "-")
    .slice(0, 150);
}

/**
 * 与上一份快照做 diff 并落盘。返回合并公告前的时间线。
 *
 * 首次运行（没有任何快照）只写快照、不生成"全目录新上架"，再补一条说明性
 * 的起点条目，让面板不至于空白一片。
 */
export async function recordCatalogChanges(
  store: SiteChangeStore,
  catalog: PublicModelCatalog,
  now: Date = new Date(),
): Promise<SiteChangeState> {
  const previous = await store.load();
  const nextModels = Object.fromEntries(
    catalog.models.map((model) => [model.id, snapshotOf(model)]),
  ) as Record<string, SiteChangeSnapshotModel>;
  const at = now.toISOString();
  const entries = [...previous.entries];
  const firstRun = previous.capturedAt === "" && Object.keys(previous.models).length === 0;

  if (firstRun) {
    entries.unshift({
      id: entryId("site-changes", "start", at.slice(0, 10)),
      kind: "model",
      title: "画布站内变动已接入",
      detail: "从今天起，模型的上下架、价格调整会自动记录在这里；站点公告也会同步出现。",
      at,
      badge: "起点",
    });
  } else {
    const bucket = at.slice(0, 10);
    for (const [id, model] of Object.entries(nextModels)) {
      const before = previous.models[id];
      if (!before) {
        entries.unshift({
          id: entryId("model", "add", id, bucket),
          kind: "model",
          title: `新模型上架 · ${model.label}`,
          detail: `${modalityLabel(model.modality)} · ${model.priceText}`,
          at,
          badge: "新上架",
          modelId: id,
        });
        continue;
      }
      const priceChanged =
        before.mode !== "token" &&
        model.mode !== "token" &&
        before.creditMicros !== null &&
        model.creditMicros !== null &&
        before.creditMicros !== model.creditMicros;
      if (priceChanged) {
        const raised = (model.creditMicros ?? 0) > (before.creditMicros ?? 0);
        entries.unshift({
          id: entryId("price", id, model.creditMicros ?? 0, bucket),
          kind: "price",
          title: `价格调整 · ${model.label}`,
          detail: `${before.priceText} → ${model.priceText}`,
          at,
          badge: raised ? "涨价" : "降价",
          modelId: id,
        });
      }
      if (before.label !== model.label) {
        entries.unshift({
          id: entryId("model", "rename", id, model.label, bucket),
          kind: "model",
          title: `模型更名 · ${before.label} → ${model.label}`,
          detail: "模型能力与计费入口不变，只是展示名跟着站点更新。",
          at,
          badge: "更名",
          modelId: id,
        });
      }
    }
    for (const [id, before] of Object.entries(previous.models)) {
      if (nextModels[id]) continue;
      entries.unshift({
        id: entryId("model", "remove", id, bucket),
        kind: "model",
        title: `模型下架 · ${before.label}`,
        detail: "已从画布模型选择器移除，历史项目的节点仍可查看。",
        at,
        badge: "下架",
        modelId: id,
      });
    }
  }

  const next: SiteChangeState = {
    entries: entries.slice(0, MAX_ENTRIES),
    models: nextModels,
    catalogVersion: catalog.version,
    pricingVersion: catalog.pricingVersion,
    capturedAt: at,
  };
  await store.save(next);
  return next;
}

/** 公告 → 时间线条目。正文压成一行，完整公告仍由公告弹层承载。 */
export function announcementEntries(announcements: PublicAnnouncement[]): SiteChangeEntry[] {
  return announcements.map((item) => ({
    id: entryId("notice", item.id),
    kind: "notice" as const,
    title: item.title,
    detail: item.body.replace(/\s+/g, " ").slice(0, 220),
    at: item.publishedAt,
    badge: item.level === "important" ? "重要" : "公告",
    level: item.level,
    pinned: item.pinned,
  }));
}

/** 模型/价格变更（新→旧）+ 公告（按发布时间），置顶公告永远在前。 */
export function mergeSiteChanges(
  state: SiteChangeState,
  announcements: PublicAnnouncement[],
): SiteChangeEntry[] {
  const notices = announcementEntries(announcements);
  return [...notices, ...state.entries].sort(
    (left, right) =>
      Number(Boolean(right.pinned)) - Number(Boolean(left.pinned)) ||
      Date.parse(right.at) - Date.parse(left.at) ||
      left.id.localeCompare(right.id),
  );
}
