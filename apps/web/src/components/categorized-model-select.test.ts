import { describe, expect, it } from "vitest";

import type { PublicModel } from "@weftcanvas/contracts";

import {
  buildCategories,
  buildZonedCategories,
  searchPickerModels,
  modelEnergyDisplay,
  modelEnergyTier,
  partitionModelsByZone,
} from "./categorized-model-select";

function model(
  id: string,
  label: string,
  modality: PublicModel["modality"] = "video",
): PublicModel {
  return {
    id,
    label,
    modality,
    operation: "generate",
    order: 0,
  } as PublicModel;
}

describe("video model category buckets", () => {
  const catalog = [
    model("S-2.0满血-线路六", "S-2.0满血-线路六"),
    model("S-2.0fast-稳定-线路一", "S-2.0fast-稳定-线路一"),
    model("S-2.0mini-1080p-线路六", "S-2.0mini-1080p-线路六"),
    model("S-2.5特惠15s-线路六", "S-2.5特惠15s-线路六"),
    model("S-fast高质量-线路六", "S-fast高质量-线路六"),
    model("S-满血2.0-稳定-线路一", "S-满血2.0-稳定-线路一"),
    model("S-videos-f-933-fast-3", "卡人脸2.0fast-933-线路三"),
    model("卡人脸2.0-933-线路三", "卡人脸2.0-933-线路三"),
    model("veo-3.1-fast", "Veo 3.1 Fast · 线路五"),
    model("gemini-omni", "Gemini Omni Flash · 线路五"),
  ];

  it("places the bare S-fast line into the 2.0fast bucket without a 2.0 marker", () => {
    const categories = buildCategories("video", catalog);
    const fast = categories.find((category) => category.id === "2.0fast");
    expect(fast).toBeDefined();
    const bareFast = catalog.find((item) => item.id === "S-fast高质量-线路六")!;
    expect(fast?.match(bareFast)).toBe(true);

    const other = categories.find((category) => category.id === "other");
    expect(other?.match(bareFast)).not.toBe(true);
    expect(catalog.filter((item) => fast?.match(item)).map((item) => item.id)).toEqual([
      "S-2.0fast-稳定-线路一",
      "S-fast高质量-线路六",
      "S-videos-f-933-fast-3",
    ]);
  });

  it("keeps 2.0 / 2.5 / 2.0mini / vendor buckets for the other S-family lines", () => {
    const categories = buildCategories("video", catalog);
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    expect(byId["2.0"]!(catalog.find((item) => item.id === "S-2.0满血-线路六")!)).toBe(true);
    // 2.5 单开一类：过去 hasS20Marker 把 2.5 也算进 2.0，两代混在同一个 tab 里。
    expect(byId["2.5"]!(catalog.find((item) => item.id === "S-2.5特惠15s-线路六")!)).toBe(true);
    expect(byId["2.0"]!(catalog.find((item) => item.id === "S-2.5特惠15s-线路六")!)).toBe(false);
    expect(byId["2.0"]!(catalog.find((item) => item.id === "S-满血2.0-稳定-线路一")!)).toBe(true);
    expect(byId["2.0"]!(catalog.find((item) => item.id === "卡人脸2.0-933-线路三")!)).toBe(true);
    expect(byId["2.0mini"]!(catalog.find((item) => item.id === "S-2.0mini-1080p-线路六")!)).toBe(
      true,
    );
    expect(byId["veo"]!(catalog.find((item) => item.id === "veo-3.1-fast")!)).toBe(true);
    // omni 在 API 站是独立「omni」系列，不再挂进 Veo（2026-11-05 owner 指令）。
    expect(byId["omni"]!(catalog.find((item) => item.id === "gemini-omni")!)).toBe(true);
    expect(byId["veo"]!(catalog.find((item) => item.id === "gemini-omni")!)).toBe(false);
  });
});

describe("image model category buckets", () => {
  const catalog = [
    model("gpt-image-2-1k", "全能模型2 · 特价 1K", "image"),
    model("image2-A", "全能模型2-A", "image"),
    model("image2-A-1.5k", "全能模型2-A-1.5k", "image"),
    model("image2-W", "全能模型2-W", "image"),
    model("gpt-image-2.5", "GPT-Image-2.5-flare", "image"),
    model("gpt-image-2.5-1.5k", "GPT-Image-2.5-flare-1.5k", "image"),
    model("gpt-image-2.5-sunburst", "GPT-Image-2.5-sunburst", "image"),
    model("nano-banana-2", "Nano Banana 2 1K/2K/4K", "image"),
    model("nano-banana-pro", "Nano Banana Pro 1K/2K/4K", "image"),
  ];

  it("splits 全能模型2 into 2 and 2.5 tabs instead of one umbrella tab", () => {
    const categories = buildCategories("image", catalog);
    expect(categories.map((category) => category.label)).toEqual([
      "香蕉",
      "全能模型2.5",
      "全能模型2",
    ]);
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    const ids = (id: string) => catalog.filter((item) => byId[id]!(item)).map((item) => item.id);
    expect(ids("omni-2")).toEqual(["gpt-image-2-1k", "image2-A", "image2-A-1.5k", "image2-W"]);
    expect(ids("omni-2-5")).toEqual([
      "gpt-image-2.5",
      "gpt-image-2.5-1.5k",
      "gpt-image-2.5-sunburst",
    ]);
    expect(ids("banana")).toEqual(["nano-banana-2", "nano-banana-pro"]);
  });

  it("keeps the 1.5k fixed variants in the 2 tab, not the 2.5 tab", () => {
    const categories = buildCategories("image", catalog);
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    const onePointFive = catalog.find((item) => item.id === "image2-A-1.5k")!;
    expect(byId["omni-2"]!(onePointFive)).toBe(true);
    expect(byId["omni-2-5"]!(onePointFive)).toBe(false);
  });
});

describe("zone-aware category buckets", () => {
  it("groups regular and promo routes under the same vendor, with no promo tab", () => {
    const catalog = [
      model("S-2.0满血-线路六", "S-2.0满血-线路六"),
      // 两条 Seedance 线路应归在即梦下，渲染时特惠贴底。
      { ...model("S-2.0满血-特惠-线路六", "S-2.0满血-特惠-线路六"), zone: "promo" as const },
      model("veo-3.1-fast", "Veo 3.1 Fast · 线路五"),
    ];

    const categories = buildZonedCategories("video", catalog);
    expect(categories.map((category) => category.id)).toEqual(["jimeng", "google"]);
    expect(categories.map((category) => category.count)).toEqual([2, 1]);
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    const promo = catalog[1]!;
    expect(byId["jimeng"]!(promo)).toBe(true);
    expect(byId["jimeng"]!(catalog[0]!)).toBe(true);
    expect(byId["google"]!(catalog[2]!)).toBe(true);
  });

  it("orders each category stable-first with promo models at the bottom", () => {
    const stable = model("S-2.0满血-线路六", "S-2.0满血-线路六");
    const promo = {
      ...model("S-2.0满血-特惠-线路六", "S-2.0满血-特惠-线路六"),
      zone: "promo" as const,
    };
    const veo = model("veo-3.1-fast", "Veo 3.1 Fast · 线路五");

    // 稳定区保持输入序，特惠区整体贴底。
    expect(partitionModelsByZone([promo, veo, stable]).map((item) => item.id)).toEqual([
      "veo-3.1-fast",
      "S-2.0满血-线路六",
      "S-2.0满血-特惠-线路六",
    ]);
    // 全特惠分类保持原序，不凭空移动。
    expect(partitionModelsByZone([promo])).toEqual([promo]);
  });

  /**
   * 回归：首屏 / catalog 未加载完时 models 为空数组，旧实现返回空分类数组，
   * 调用方 categories[0].id 会在 undefined 上取值，直接把整棵渲染树带崩
   * （TypeError: Cannot read properties of undefined (reading 'id')）。
   */
  it("never returns an empty category list for an empty catalog", () => {
    for (const modality of ["image", "video", "text", "audio"] as PublicModel["modality"][]) {
      const categories = buildZonedCategories(modality, []);
      expect(categories.length).toBeGreaterThan(0);
      expect(categories[0]!.id).toBeTruthy();
      expect(typeof categories[0]!.match).toBe("function");
    }
  });
});

describe("seedance video models", () => {
  const catalog = [
    model("doubao-seedance-2.0", "Seedance 2.0"),
    model("doubao-seedance-2.0-fast", "Seedance 2.0 Fast"),
    model("doubao-seedance-2.0-mini", "Seedance 2.0 Mini"),
    model("doubao-seedance-2.5", "Seedance 2.5"),
    model("firefly-seedance2-720p", "Seedance 2.0 Pro 720P"),
    model("S-2.0满血-线路六", "S-2.0满血-线路六"),
  ];

  it("buckets seedance by generation instead of opening a vendor tab", () => {
    const categories = buildCategories("video", catalog);
    // Seedance 的 903 / 933 就是 2.0 代，不该单开一个分类（用户 2026-10-28）。
    expect(categories.map((category) => category.id)).not.toContain("seedance");
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    const ids = (id: string) => catalog.filter((item) => byId[id]?.(item)).map((item) => item.id);
    expect(ids("2.0")).toEqual([
      "doubao-seedance-2.0",
      "firefly-seedance2-720p",
      "S-2.0满血-线路六",
    ]);
    expect(ids("2.0fast")).toEqual(["doubao-seedance-2.0-fast"]);
    expect(ids("2.0mini")).toEqual(["doubao-seedance-2.0-mini"]);
    expect(ids("2.5")).toEqual(["doubao-seedance-2.5"]);
    const other = categories.find((category) => category.id === "other");
    expect(other).toBeUndefined();
  });
});

describe("API 站模型广场模型族", () => {
  it("gives Flux / Grok / 全能模型2.6 their own image tabs instead of 其他", () => {
    const catalog = [
      model("flux-3-image", "FLUX 3 Image", "image"),
      model("grok-imagine-image", "Grok Imagine Image 1.0 1K/2K", "image"),
      model("gpt-image-2.6-1k2k4k", "Gpt Image 2.6 1k2k4k", "image"),
      model("gpt-image-2.5", "Gpt Image 2.5", "image"),
      model("gpt-image2", "Gpt Image2", "image"),
      model("ideogram-4.5", "Ideogram 4.5", "image"),
    ];
    const categories = buildCategories("image", catalog);
    // 与 API 站 MODEL_SERIES_BY_CATEGORY 的展示顺序一致。
    expect(categories.map((category) => category.label)).toEqual([
      "Flux",
      "全能模型2.6",
      "全能模型2.5",
      "全能模型2",
      "Grok",
      "其他",
    ]);
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    const ids = (id: string) => catalog.filter((item) => byId[id]!(item)).map((item) => item.id);
    expect(ids("flux")).toEqual(["flux-3-image"]);
    expect(ids("grok")).toEqual(["grok-imagine-image"]);
    expect(ids("omni-2-6")).toEqual(["gpt-image-2.6-1k2k4k"]);
    // API 站没有单开系列的 Ideogram 仍留在「其他」，两边一致。
    expect(ids("other")).toEqual(["ideogram-4.5"]);
  });

  it("splits video leftovers into 2.5flash / Vidu / MAGI2 / muse / omni / 视频超分", () => {
    const catalog = [
      model("S-2.0-官转", "S-2.0-官转"),
      model("S-2.5-官转", "S-2.5 官转"),
      model("S-2.5满血-flash", "S-2.5 满血 flash"),
      model("S-2.0-Fast", "S 2.0 Fast"),
      model("S-2.0-Mini", "S 2.0 Mini"),
      model("Vidu-Q4-线路八", "Vidu Q4"),
      model("MAGI2-1080-官方", "MAGI 2 官方"),
      model("muse-video-60s", "Muse Video 60s"),
      model("gemini-omni-1.1-flash", "Gemini Omni 1.1 Flash"),
      model("视频超分", "H3 视频超分"),
      model("relayvsr-高质量超分", "relayvsr 高质量超分"),
      model("动作迁移", "H3 动作迁移"),
    ];
    const categories = buildCategories("video", catalog);
    expect(categories.map((category) => category.label)).toEqual([
      "2.0",
      "2.5",
      "2.5flash",
      "2.0fast",
      "2.0mini",
      "Vidu",
      "MAGI2",
      "muse",
      "omni",
      "视频超分",
      "其他",
    ]);
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    const ids = (id: string) => catalog.filter((item) => byId[id]!(item)).map((item) => item.id);
    // `S-2.5满血-flash` 没有连字符，也必须进 2.5flash 而不是 2.5 / 2.0fast。
    expect(ids("2.5flash")).toEqual(["S-2.5满血-flash"]);
    expect(ids("2.5")).toEqual(["S-2.5-官转"]);
    expect(ids("omni")).toEqual(["gemini-omni-1.1-flash"]);
    expect(ids("upscale")).toEqual(["视频超分", "relayvsr-高质量超分"]);
    // API 站把 H3 动作迁移留在 Other，画布照抄。
    expect(ids("other")).toEqual(["动作迁移"]);
  });

  it("gives audio models Seed / Suno / Gemini tabs instead of one 全部/其他", () => {
    const catalog = [
      model("suno-v5", "Suno v5 音乐生成", "audio"),
      model("gemini-3.8-flash-tts", "Gemini 语音合成 TTS", "audio"),
      model("seed-audio-1", "Seed Audio 1", "audio"),
    ];
    const categories = buildCategories("audio", catalog);
    expect(categories.map((category) => category.label)).toEqual(["Seed", "Suno", "Gemini"]);
    const byId = Object.fromEntries(categories.map((category) => [category.id, category.match]));
    expect(catalog.filter((item) => byId["suno"]!(item)).map((item) => item.id)).toEqual([
      "suno-v5",
    ]);
    expect(catalog.filter((item) => byId["gemini"]!(item)).map((item) => item.id)).toEqual([
      "gemini-3.8-flash-tts",
    ]);
  });
});

describe("model energy display", () => {
  function healthy(successRate: number, sampleCount = 40): PublicModel {
    return {
      id: "m",
      label: "M",
      modality: "image",
      operation: "generate",
      health: { successRate, sampleCount, windowHours: 168 },
    } as PublicModel;
  }

  it("hides the energy indicator when the model has no aggregated health", () => {
    expect(modelEnergyDisplay({ id: "m", label: "M" } as PublicModel)).toBeNull();
  });

  it("renders percent, tier and a truthful tooltip from real samples", () => {
    const display = modelEnergyDisplay(healthy(0.92, 137));
    expect(display).toEqual({
      percent: 92,
      tier: "high",
      title: "近 7 天真实成功率 92%（137 次生成）",
    });
    expect(modelEnergyTier(0.9)).toBe("high");
    expect(modelEnergyTier(0.89)).toBe("mid");
    expect(modelEnergyTier(0.7)).toBe("mid");
    expect(modelEnergyTier(0.69)).toBe("low");
    expect(modelEnergyTier(0)).toBe("low");
  });
});

describe("generation picker visibility", () => {
  const ids = [
    "S-2.0-Fast",
    "S-2.0-Mini",
    "S-2.5-Flash",
    "S-2.0-Fast-官转-线路八",
    "S-2.0-官转",
    "S-2.5-官转",
    "S-2.0-官转-线路四",
    "S-2.0fast-纯血",
    "S-2.0fast满血-线路四",
    "S-2.5-官转-线路四",
    "S-2.5-线路四",
    "S-2.5-Flash-官转-线路四",
    "S-2.5-flash-线路四",
    "S-2.5满血-线路五",
    "S-2.5满血-flash",
    "S-2.5特价-线路四",
  ];
  const seedance = ids.map((id) => model(id, id.replaceAll("-", " ")));
  const catalog = [
    ...seedance,
    model("happywan-prime", "HappyWan Prime"),
    model("wan3.0-线路七", "WAN 3.0"),
    model("wan-3.0-线路十", "WAN 3.0"),
    model("动作迁移", "H3 动作迁移"),
    model("video-unknown", "未知"),
  ];
  it("assigns all 16 Seedance routes once, including fast, mini, flash and promo variants", () => {
    const groups = buildZonedCategories("video", catalog);
    expect(groups.map(({ id, count }) => [id, count])).toEqual([
      ["jimeng", 16],
      ["qwen", 3],
      ["minimax", 1],
      ["generic", 1],
    ]);
    expect(catalog.filter(groups[0]!.match)).toEqual(seedance);
    for (const item of catalog) expect(groups.filter((g) => g.match(item))).toHaveLength(1);
  });
  it("matches aliases and ids across vendors while preserving catalog order", () => {
    expect(searchPickerModels(catalog, "Seedance")).toEqual(seedance);
    expect(searchPickerModels(catalog, "seedance2.0mini")).toEqual([seedance[1]]);
    expect(searchPickerModels(catalog, "即梦")).toEqual(seedance);
    expect(
      searchPickerModels(catalog, "ＳＥＥＤＡＮＣＥ 2.5 FLASH 线路四").map((m) => m.id),
    ).toEqual(["S-2.5-Flash-官转-线路四", "S-2.5-flash-线路四"]);
    expect(searchPickerModels(catalog, "wan 线路十")).toHaveLength(1);
    expect(searchPickerModels(catalog, "Seedream")).toHaveLength(0);
    expect(searchPickerModels([model("seedream-5.5", "即梦", "image")], "seedance")).toEqual([]);
    expect(searchPickerModels(catalog, " ")).toEqual(catalog);
  });
});
