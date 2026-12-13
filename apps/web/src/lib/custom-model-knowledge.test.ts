import { describe, expect, it } from "vitest";

import {
  inferKnowledgePlan,
  isGrokImagineVideoModel,
  isRecognizedModel,
  knowledgeModalities,
  modelSupportsModality,
} from "./custom-model-knowledge";

describe("BYOK model knowledge base", () => {
  it("infers modality from official ids across the supported families", () => {
    const video = [
      "doubao-seedance-2.0",
      "seedance-2.0-fast",
      "sora-2",
      "kling-v2",
      "veo-3",
      "wan-2.1",
      "hunyuan-video",
      "minimax-hailuo-02",
      "hailuo-02",
      "pika-2.0",
      "ray-2",
      "gen-4",
    ];
    for (const id of video) expect(knowledgeModalities(id), id).toEqual(["video"]);

    const image = [
      "midjourney",
      "mj_v6",
      "gpt-image-1",
      "dall-e-3",
      "flux-1.1-pro",
      "nano-banana",
      "imagen-4",
      "doubao-seedream-3.0",
      "seedream-3.0",
      "hunyuan-image-3.0",
    ];
    for (const id of image) expect(knowledgeModalities(id), id).toEqual(["image"]);
  });

  it("keeps the Grok entries fully specified with vendor-official labels", () => {
    expect(isGrokImagineVideoModel("grok-imagine-video")).toBe(true);
    expect(isGrokImagineVideoModel("grok-imagine-video-1.5")).toBe(true);
    expect(isGrokImagineVideoModel("grok-imagine-video-2")).toBe(false);

    const plan = inferKnowledgePlan("grok-imagine-video-1.5")!;
    expect(plan.label).toBe("Grok Imagine Video 1.5");
    expect(plan.endpointPath).toBe("/v1/videos");
    expect(plan.imageInput).toEqual({ min: 1, max: 1, multiple: false });
    expect(plan.uiParameters.map((parameter) => parameter.name)).toEqual([
      "prompt",
      "seconds",
      "aspect_ratio",
      "resolution",
    ]);
    expect(plan.wireParameters.map((parameter) => parameter.name)).toEqual([
      "prompt",
      "seconds",
      "aspect_ratio",
      "resolution",
      "first_frame_image",
    ]);
  });

  it("does not infer video from a vendor name shared with text or image models", () => {
    for (const id of ["MiniMax-M2.1", "MiniMax-Text-01", "hunyuan-large", "hunyuan-turbo"]) {
      expect(inferKnowledgePlan(id), id).toBeNull();
      expect(knowledgeModalities(id), id).not.toContain("video");
    }
    expect(inferKnowledgePlan("hunyuan-image-3.0")?.endpointPath).toBe("/v1/images/generations");
    expect(knowledgeModalities("video-01-live")).toEqual(["video"]);
  });

  it("refuses to guess unknown ids and never rewrites official ids into our aliases", () => {
    for (const id of [
      "motion-video",
      "higgsfield-sd2",
      "my-seedance-clone",
      "not-a-sora-model",
      "vendor-mystery-model",
      "",
    ]) {
      expect(inferKnowledgePlan(id), id).toBeNull();
      expect(isRecognizedModel(id), id).toBe(false);
    }

    // 官方 id 原样呈现：知识库不为它编造我方别称或中文名。
    expect(inferKnowledgePlan("doubao-seedance-2.0")?.label).toBeUndefined();
  });

  it("stays conservative outside Grok: prompt-only until a protocol profile fills in", () => {
    for (const id of ["sora-2", "gpt-image-1", "midjourney"]) {
      const plan = inferKnowledgePlan(id)!;
      expect(
        plan.uiParameters.map((parameter) => parameter.name),
        id,
      ).toEqual(["prompt"]);
      expect(
        plan.wireParameters.map((parameter) => parameter.name),
        id,
      ).toEqual(["prompt"]);
    }
    const midjourney = inferKnowledgePlan("midjourney")!;
    expect(midjourney.endpointPath).toBe("/v1/midjourney/generations");
    expect(inferKnowledgePlan("flux-1.1-pro")?.endpointPath).toBe("/v1/images/generations");
  });

  /**
   * 线上报障（2026-11-18）：mj-v8.2 走通用兼容档时被补了一个 resolution，
   * 上游按「该模型不支持 resolution 参数：画幅比例请改用 size 字段设置」拒绝。
   * 稳定版的比例只能放 size，2K 只能走 v8.1 / v8.2 的 hd。
   */
  it("declares Midjourney stable's size and hd instead of a resolution field", () => {
    const plan = inferKnowledgePlan("mj-v8.2")!;
    expect(plan.endpointPath).toBe("/v1/midjourney/generations");
    expect(plan.imageInput).toEqual({ min: 0, max: 5, multiple: true });
    expect(plan.wireParameters.map((parameter) => parameter.name)).toEqual([
      "prompt",
      "size",
      "quality",
      "hd",
      "raw",
      "negative_prompt",
      "image",
      "images",
    ]);
    expect(plan.wireParameters.some((parameter) => parameter.name === "resolution")).toBe(false);
    expect(plan.uiParameters.map((parameter) => parameter.name)).toEqual([
      "prompt",
      "size",
      "quality",
      "hd",
      "raw",
      "negative_prompt",
    ]);

    // v7 / v6.1 没有 hd 开关；niji7 连画质档也没有。
    expect(
      inferKnowledgePlan("mj-v7")!.wireParameters.some((parameter) => parameter.name === "hd"),
    ).toBe(false);
    expect(
      inferKnowledgePlan("mj-niji7")!.wireParameters.map((parameter) => parameter.name),
    ).not.toContain("quality");
  });

  /**
   * `mj-v82` 是「v8.2 高速」，上游认的是 resolution（1K/2K），没有 hd。它必须留在
   * 保守计划上，否则会被稳定版的 size + hd 顶掉，2K 直接失效。
   */
  it("keeps mj-v82 off the stable size/hd plan", () => {
    const plan = inferKnowledgePlan("mj-v82")!;
    expect(plan.endpointPath).toBe("/v1/midjourney/generations");
    expect(plan.wireParameters.map((parameter) => parameter.name)).toEqual(["prompt"]);
  });

  /**
   * 线上报障（2026-11-18）：可灵 v3.0 的参考图走通用 image / reference_images
   * 时被判成「该模型不接受参考图」。可灵只认首帧 / 尾帧的具名字段。
   */
  it("binds Kling references to the first/last frame fields", () => {
    const v3 = inferKnowledgePlan("kling-v3.0")!;
    expect(v3.imageInput).toEqual({ min: 0, max: 2, multiple: true });
    expect(v3.wireParameters.map((parameter) => parameter.name)).toEqual([
      "prompt",
      "duration_seconds",
      "aspect_ratio",
      "resolution",
      "first_frame_url",
      "last_frame_url",
    ]);
    expect(v3.wireParameters.some((parameter) => parameter.name === "reference_images")).toBe(
      false,
    );
    expect(
      v3.wireParameters.find((parameter) => parameter.name === "duration_seconds")?.fixed,
    ).toBe(10);
    expect(v3.imageInput?.max).toBe(2);

    // v2.1 只有首帧；v4 系列才有多图参考。
    expect(
      inferKnowledgePlan("kling-v2.1")!.wireParameters.map((parameter) => parameter.name),
    ).not.toContain("last_frame_url");
    expect(
      inferKnowledgePlan("kling-v4.0")!.wireParameters.map((parameter) => parameter.name),
    ).not.toContain("reference_images");

    // 带参考图时上游硬性要求 6 秒，时长档必须能选到 6（线上报障 2026-11-18）。
    const durationOptions = inferKnowledgePlan("kling-v4.0")!.uiParameters.find(
      (parameter) => parameter.name === "duration_seconds",
    )?.options;
    expect(durationOptions).toEqual(["5", "6", "10"]);
  });

  it("lets manual assignment win and knowledge fill the gap", () => {
    expect(modelSupportsModality("kling-v2", undefined, "video")).toBe(true);
    expect(modelSupportsModality("kling-v2", undefined, "image")).toBe(false);
    // 未知 id 手动标注后即可用：未识别不等于不可用。
    expect(modelSupportsModality("higgsfield-sd2", undefined, "video")).toBe(false);
    expect(modelSupportsModality("higgsfield-sd2", ["video"], "video")).toBe(true);
    // 手动标注可以覆盖知识库判断。
    expect(modelSupportsModality("kling-v2", ["image"], "image")).toBe(true);
  });
});
