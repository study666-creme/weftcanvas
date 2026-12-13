import { describe, expect, it } from "vitest";

import type { PublicAnnouncement, PublicModelCatalog } from "@weftcanvas/contracts";

import {
  MemorySiteChangeStore,
  mergeSiteChanges,
  modelPriceText,
  recordCatalogChanges,
} from "./store.js";

/**
 * 站内变动的时间线生成规则：
 *  · 第一次读只落快照，不能把整个目录刷成"新上架"；
 *  · 第二次起，新增/下架/改价/更名各出一条，且同一天同一变更只记一次；
 *  · 公告合并后置顶在前、其余按时间倒序。
 */

const NOW = new Date("2026-11-21T08:00:00.000Z");

function model(
  id: string,
  label: string,
  credits: number,
  modality: string = "image",
): PublicModelCatalog["models"][number] {
  return {
    id,
    label,
    description: "",
    modality,
    operation: "generate",
    order: 1,
    pricing: {
      mode: "fixed",
      unit: modality === "video" ? "second" : "image",
      currency: "CNY",
      creditsPerYuan: 100,
      baseCreditMicros: credits * 1_000_000,
      baseYuanMicros: credits * 10_000,
      tiers: [],
    },
  } as PublicModelCatalog["models"][number];
}

function catalog(models: PublicModelCatalog["models"]): PublicModelCatalog {
  return {
    version: "v1",
    capabilityVersion: "2026-11-21.001",
    pricingVersion: "p1",
    fetchedAt: NOW.toISOString(),
    expiresAt: NOW.toISOString(),
    quoteAvailable: true,
    models,
  };
}

describe("site changes timeline", () => {
  it("seeds the snapshot silently on first run", async () => {
    const store = new MemorySiteChangeStore();
    const state = await recordCatalogChanges(
      store,
      catalog([model("nano-banana-pro", "Nano Banana Pro", 10)]),
      NOW,
    );
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.badge).toBe("起点");
    expect(Object.keys(state.models)).toEqual(["nano-banana-pro"]);
  });

  it("records added, repriced, renamed and removed models once", async () => {
    const store = new MemorySiteChangeStore();
    await recordCatalogChanges(
      store,
      catalog([
        model("nano-banana-pro", "Nano Banana Pro", 6),
        model("old-video", "Old Video", 9, "video"),
      ]),
      NOW,
    );
    const state = await recordCatalogChanges(
      store,
      catalog([
        model("nano-banana-pro", "Nano Banana Pro", 10),
        model("nano-banana-2.1", "Nano Banana 2.1", 10),
      ]),
      new Date("2026-11-21T09:00:00.000Z"),
    );
    const kinds = state.entries.map((entry) => entry.badge);
    expect(kinds).toContain("涨价");
    expect(kinds).toContain("新上架");
    expect(kinds).toContain("下架");
    const price = state.entries.find((entry) => entry.badge === "涨价")!;
    expect(price.detail).toBe("6 积分/张 → 10 积分/张");
    expect(price.title).toContain("Nano Banana Pro");

    // 同一份目录再读一次：不应重复追加。
    const again = await recordCatalogChanges(
      store,
      catalog([
        model("nano-banana-pro", "Nano Banana Pro", 10),
        model("nano-banana-2.1", "Nano Banana 2.1", 10),
      ]),
      new Date("2026-11-21T09:05:00.000Z"),
    );
    expect(again.entries).toHaveLength(state.entries.length);
  });
});

describe("announcement merge", () => {
  it("puts pinned announcements first and sorts the rest by time", () => {
    const notice = (id: string, pinned: boolean, at: string): PublicAnnouncement => ({
      id,
      title: id,
      body: "正文",
      level: "info",
      pinned,
      publishedAt: at,
    });
    const entries = mergeSiteChanges(
      {
        entries: [
          {
            id: "price|a",
            kind: "price",
            title: "价格调整 · A",
            detail: "6 → 10",
            at: "2026-11-20T03:00:00.000Z",
          },
        ],
        models: {},
        catalogVersion: "v1",
        pricingVersion: "p1",
        capturedAt: "2026-11-21T00:00:00.000Z",
      },
      [
        notice("普通公告", false, "2026-11-19T00:00:00.000Z"),
        notice("置顶公告", true, "2026-11-01T00:00:00.000Z"),
      ],
    );
    expect(entries[0]?.title).toBe("置顶公告");
    expect(entries[0]?.kind).toBe("notice");
    expect(entries[1]?.id).toBe("price|a");
  });
});

describe("price text", () => {
  it("formats image, second and token pricing", () => {
    expect(
      modelPriceText({ pricing: { mode: "fixed", unit: "image", baseCreditMicros: 10_000_000 } }),
    ).toBe("10 积分/张");
    expect(
      modelPriceText({ pricing: { mode: "fixed", unit: "second", baseCreditMicros: 2_500_000 } }),
    ).toBe("2.5 积分/秒");
    expect(modelPriceText({ pricing: { mode: "token", unit: "token" } })).toBe("按 token 计费");
  });
});
