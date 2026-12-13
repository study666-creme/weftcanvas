import type { CanvasMedia } from "@weftcanvas/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AssetLibraryItem } from "./asset-library-store";
import type { HomeWork } from "./home-data";

const io = vi.hoisted(() => ({
  changeAssetBatch: vi.fn(),
  listAssetLibraryItems: vi.fn(),
  removeAssetLibraryItem: vi.fn(),
  readDirectGenerationHistory: vi.fn(),
  readDirectGenerationHiddenArtifacts: vi.fn(),
  writeDirectGenerationHiddenArtifacts: vi.fn(),
  addDirectGenerationDeletedMedia: vi.fn(),
  readDirectGenerationDeletedMedia: vi.fn(),
  removeMedia: vi.fn(),
  collectProjectMediaIds: vi.fn(),
  readAllProjects: vi.fn(),
  scheduleServerMediaDeletion: vi.fn(),
}));

vi.mock("./asset-library-store", () => ({
  changeAssetBatch: io.changeAssetBatch,
  listAssetLibraryItems: io.listAssetLibraryItems,
  removeAssetLibraryItem: io.removeAssetLibraryItem,
}));

vi.mock("./direct-generation-history", () => ({
  directGenerationArtifactKey: (jobId: string, artifactId: string) => `${jobId}:${artifactId}`,
  readDirectGenerationHistory: io.readDirectGenerationHistory,
  readDirectGenerationHiddenArtifacts: io.readDirectGenerationHiddenArtifacts,
  writeDirectGenerationHiddenArtifacts: io.writeDirectGenerationHiddenArtifacts,
  addDirectGenerationDeletedMedia: io.addDirectGenerationDeletedMedia,
  readDirectGenerationDeletedMedia: io.readDirectGenerationDeletedMedia,
}));

vi.mock("./media-store", () => ({ removeMedia: io.removeMedia }));

vi.mock("./project-library", () => ({
  collectProjectMediaIds: io.collectProjectMediaIds,
  readAllProjects: io.readAllProjects,
}));

vi.mock("./server-media-deletion", () => ({
  scheduleServerMediaDeletion: io.scheduleServerMediaDeletion,
}));

import {
  deleteAssetLibraryItem,
  deleteAssetBatch,
  deleteGeneratedArtifactCopy,
  deleteHomeWork,
  homeWorkTitle,
  isHomeWorkDeletable,
  purgeDeletedMediaCopies,
} from "./work-deletion";

const serverMedia: CanvasMedia = {
  id: "media-generated-1",
  name: "生成结果.png",
  mimeType: "image/png",
  size: 4_096,
  source: "server",
  serverId: "media-generated-1",
  width: 1_024,
  height: 768,
  durationMs: null,
};

const localMedia: CanvasMedia = {
  ...serverMedia,
  id: "media-local-1",
  name: "本地上传.png",
  source: "local",
  serverId: null,
};

describe("home work deletion", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    io.listAssetLibraryItems.mockResolvedValue([]);
    io.removeAssetLibraryItem.mockResolvedValue(undefined);
    io.readDirectGenerationHistory.mockReturnValue({ image: [], video: [], audio: [] });
    io.readDirectGenerationHiddenArtifacts.mockReturnValue(new Set<string>());
    io.addDirectGenerationDeletedMedia.mockReturnValue(true);
    io.readDirectGenerationDeletedMedia.mockReturnValue(new Set<string>());
    io.readAllProjects.mockReturnValue([]);
    io.collectProjectMediaIds.mockReturnValue(new Set<string>());
    io.removeMedia.mockResolvedValue(undefined);
  });

  it("guards batch deletion against edits elsewhere and keeps shared media", async () => {
    const selected = [
      assetItem({ id: "one", media: serverMedia }),
      assetItem({ id: "two", media: localMedia, gallery: [serverMedia] }),
    ];
    io.changeAssetBatch.mockRejectedValueOnce(new Error("changed"));
    await expect(deleteAssetBatch(selected, "user-1")).rejects.toThrow("changed");
    expect(io.removeMedia).not.toHaveBeenCalled();
    expect(io.addDirectGenerationDeletedMedia).not.toHaveBeenCalled();
    io.collectProjectMediaIds.mockReturnValue(new Set([localMedia.id]));
    await deleteAssetBatch(selected, "user-1");
    expect(io.changeAssetBatch).toHaveBeenCalledWith(selected, { remove: true });
    expect(io.removeMedia).toHaveBeenCalledTimes(1);
    expect(io.removeMedia).toHaveBeenCalledWith(serverMedia.id);
  });

  it("keeps canvas-project works out of the home delete path", async () => {
    const outcome = await deleteHomeWork(projectWork(), "user-1");

    expect(outcome).toEqual({
      ok: false,
      reason: "project",
      message: "这件作品来自画布项目，请在画布中删除对应节点。",
    });
    expect(io.removeAssetLibraryItem).not.toHaveBeenCalled();
    expect(io.removeMedia).not.toHaveBeenCalled();
  });

  it("removes every library copy, hides the workbench artifact and frees the server media", async () => {
    io.listAssetLibraryItems
      .mockResolvedValueOnce([
        assetItem({ id: "asset-media", media: serverMedia }),
        assetItem({ id: "asset-card", media: null, gallery: [serverMedia] }),
        assetItem({ id: "asset-other" }),
      ])
      .mockResolvedValue([]);
    io.readDirectGenerationHistory.mockReturnValue({
      image: [jobWithArtifact("job-1", serverMedia.id)],
      video: [],
      audio: [],
    });

    const outcome = await deleteHomeWork(workbenchWork(serverMedia), "user-1");

    expect(outcome).toMatchObject({ ok: true, removedItems: 2, releasedMedia: true });
    expect(io.removeAssetLibraryItem.mock.calls.map(([id]) => id)).toEqual([
      "asset-media",
      "asset-card",
    ]);
    expect(io.writeDirectGenerationHiddenArtifacts).toHaveBeenCalledWith(
      "user-1",
      new Set([`job-1:artifact-job-1`, `job-1:${serverMedia.id}`]),
    );
    expect(io.addDirectGenerationDeletedMedia).toHaveBeenCalledWith("user-1", [serverMedia.id]);
    expect(io.removeMedia).toHaveBeenCalledWith(serverMedia.id);
    expect(io.scheduleServerMediaDeletion).toHaveBeenCalledWith(serverMedia);
  });

  it("keeps local bytes that a canvas project still references", async () => {
    io.listAssetLibraryItems
      .mockResolvedValueOnce([assetItem({ id: "asset-local", media: localMedia })])
      .mockResolvedValue([]);
    io.collectProjectMediaIds.mockReturnValue(new Set([localMedia.id]));

    const outcome = await deleteHomeWork(libraryWork(localMedia), "user-1");

    expect(outcome).toMatchObject({ ok: true, removedItems: 1, releasedMedia: false });
    expect(io.removeAssetLibraryItem).toHaveBeenCalledWith("asset-local");
    expect(io.removeMedia).not.toHaveBeenCalled();
  });

  it("leaves media alone while another library record still references it", async () => {
    io.listAssetLibraryItems
      .mockResolvedValueOnce([
        assetItem({ id: "asset-a", media: serverMedia }),
        assetItem({ id: "asset-b", media: serverMedia }),
      ])
      .mockResolvedValue([assetItem({ id: "asset-b", media: serverMedia })]);

    const outcome = await deleteHomeWork(libraryWork(serverMedia), "user-1");

    expect(outcome).toMatchObject({ ok: true, removedItems: 2, releasedMedia: false });
    expect(io.removeMedia).not.toHaveBeenCalled();
    expect(io.scheduleServerMediaDeletion).not.toHaveBeenCalled();
  });

  it("tombstones the media even when local history no longer holds the artifact", async () => {
    // 服务端历史（或换设备）里才有任务时，隐藏键写不出来；墓碑必须照样落下。
    io.listAssetLibraryItems
      .mockResolvedValueOnce([assetItem({ id: "asset-media", media: serverMedia })])
      .mockResolvedValue([]);

    const outcome = await deleteHomeWork(libraryWork(serverMedia), "user-1");

    expect(outcome.ok).toBe(true);
    expect(io.addDirectGenerationDeletedMedia).toHaveBeenCalledWith("user-1", [serverMedia.id]);
    expect(io.writeDirectGenerationHiddenArtifacts).not.toHaveBeenCalled();
  });

  it("frees unreferenced local bytes", async () => {
    // 记录删除后资产库已经读不到这个词条：第二次 list 必须为空，才贴近真实 IndexedDB。
    io.listAssetLibraryItems
      .mockResolvedValueOnce([assetItem({ id: "asset-local", media: localMedia })])
      .mockResolvedValue([]);

    const outcome = await deleteHomeWork(libraryWork(localMedia), "user-1");

    expect(outcome).toMatchObject({ ok: true, releasedMedia: true });
    expect(io.removeMedia).toHaveBeenCalledWith(localMedia.id);
    expect(io.scheduleServerMediaDeletion).not.toHaveBeenCalled();
  });

  it("reports a missing asset instead of pretending the delete worked", async () => {
    const outcome = await deleteAssetLibraryItem("asset-gone", "user-1");

    expect(outcome).toEqual({ ok: false, reason: "missing", message: "这条资产已经不存在了。" });
    expect(io.removeAssetLibraryItem).not.toHaveBeenCalled();
  });

  it("removes prompt assets without touching media", async () => {
    io.listAssetLibraryItems.mockResolvedValue([
      assetItem({ id: "asset-prompt", kind: "prompt", media: null }),
    ]);

    const outcome = await deleteAssetLibraryItem("asset-prompt", "user-1");

    expect(outcome).toMatchObject({ ok: true, removedItems: 1, releasedMedia: false });
    expect(io.removeAssetLibraryItem).toHaveBeenCalledWith("asset-prompt");
    expect(io.removeMedia).not.toHaveBeenCalled();
  });

  it("cleans the library copy when a quick-generation result is deleted", async () => {
    io.listAssetLibraryItems
      .mockResolvedValueOnce([assetItem({ id: "asset-media", media: serverMedia })])
      .mockResolvedValue([]);
    io.readDirectGenerationHistory.mockReturnValue({ image: [], video: [], audio: [] });

    await deleteGeneratedArtifactCopy(serverMedia, "user-1");

    expect(io.removeAssetLibraryItem).toHaveBeenCalledWith("asset-media");
    expect(io.addDirectGenerationDeletedMedia).toHaveBeenCalledWith("user-1", [serverMedia.id]);
    expect(io.removeMedia).toHaveBeenCalledWith(serverMedia.id);
    expect(io.scheduleServerMediaDeletion).toHaveBeenCalledWith(serverMedia);
  });

  it("purges records and bytes that reappeared for tombstoned media", async () => {
    const keptMedia = { ...serverMedia, id: "media-kept" };
    io.readDirectGenerationDeletedMedia.mockReturnValue(new Set([serverMedia.id]));
    io.listAssetLibraryItems
      .mockResolvedValueOnce([
        assetItem({ id: "asset-media", media: serverMedia }),
        assetItem({ id: "asset-kept", media: keptMedia }),
      ])
      .mockResolvedValue([]);

    const released = await purgeDeletedMediaCopies("user-1");

    expect(released).toBe(1);
    expect(io.removeAssetLibraryItem).toHaveBeenCalledTimes(1);
    expect(io.removeAssetLibraryItem).toHaveBeenCalledWith("asset-media");
    expect(io.removeMedia).toHaveBeenCalledWith(serverMedia.id);
    expect(io.removeMedia).not.toHaveBeenCalledWith(keptMedia.id);
  });
});

describe("work labels", () => {
  it("marks project works as not deletable from home", () => {
    expect(isHomeWorkDeletable(projectWork())).toBe(false);
    expect(isHomeWorkDeletable(workbenchWork(serverMedia))).toBe(true);
  });

  it("builds a bounded title from the prompt, then the media name", () => {
    expect(homeWorkTitle(workbenchWork(serverMedia, "一只戴墨镜的猫，赛博城市夜景"))).toBe(
      "一只戴墨镜的猫，赛博城市夜景",
    );
    expect(homeWorkTitle(workbenchWork(serverMedia, "长".repeat(60)))).toBe(`${"长".repeat(36)}…`);
    expect(homeWorkTitle(workbenchWork(serverMedia, ""))).toBe("生成结果.png");
  });
});

function projectWork(): HomeWork {
  return {
    key: serverMedia.id,
    kind: "image",
    media: serverMedia,
    prompt: "画布里的图",
    model: null,
    createdAt: 1_760_000_000_000,
    origin: { type: "project", projectId: "project-1", projectName: "项目一", nodeId: "node-1" },
  };
}

function workbenchWork(media: CanvasMedia, prompt = "测试提示词"): HomeWork {
  return {
    key: media.id,
    kind: "image",
    media,
    prompt,
    model: null,
    createdAt: 1_760_000_000_000,
    origin: { type: "workbench", jobId: "job-1" },
  };
}

function libraryWork(media: CanvasMedia): HomeWork {
  return {
    key: media.id,
    kind: "image",
    media,
    prompt: "",
    model: null,
    createdAt: 1_760_000_000_000,
    origin: { type: "library", assetId: "asset-local" },
  };
}

function assetItem(patch: Partial<AssetLibraryItem>): AssetLibraryItem {
  return {
    id: "asset",
    kind: "image",
    name: "资产",
    prompt: "",
    media: null,
    gallery: [],
    categoryId: null,
    source: "canvas",
    sourceId: null,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function jobWithArtifact(jobId: string, mediaId: string) {
  return {
    id: jobId,
    artifacts: [
      {
        id: `artifact-${jobId}`,
        kind: "image" as const,
        mediaId,
        name: "a.png",
        mimeType: "image/png",
        size: 1,
      },
    ],
  };
}
