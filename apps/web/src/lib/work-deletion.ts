import type { CanvasMedia } from "@weftcanvas/contracts";

import {
  changeAssetBatch,
  type AssetLibraryItem,
  listAssetLibraryItems,
  removeAssetLibraryItem,
} from "./asset-library-store";
import {
  addDirectGenerationDeletedMedia,
  directGenerationArtifactKey,
  readDirectGenerationDeletedMedia,
  readDirectGenerationHiddenArtifacts,
  readDirectGenerationHistory,
  writeDirectGenerationHiddenArtifacts,
} from "./direct-generation-history";
import type { HomeWork } from "./home-data";
import { removeMedia } from "./media-store";
import { collectProjectMediaIds, readAllProjects } from "./project-library";
import { scheduleServerMediaDeletion } from "./server-media-deletion";

/**
 * 首页「创作历史 / 资产库 / 作品预览」与快速生成结果卡的删除动作。
 *
 * 之前的删除只往 localStorage 写一条「隐藏产物」标记，作业记录、资产库副本和媒体
 * 字节都留在原处：首页创作历史与资产库照样能看到（因为它们读的是资产库），侧栏
 * 的「本地存储」也降不下来。这里统一按来源做真删除，并在删完记录后释放媒体。
 */

export type WorkDeletionOutcome =
  | {
      ok: true;
      /** 顺带清掉多少条资产库记录（同一份媒体可能同时是卡片和媒体资产）。 */
      removedItems: number;
      /** 是否真的回收了媒体字节（被画布继续引用的本地素材会保留）。 */
      releasedMedia: boolean;
    }
  | { ok: false; reason: "project" | "missing" | "failed"; message: string };

/** 画布项目里的作品不归首页管：删节点要在画布里做，这里只负责提示。 */
export function isHomeWorkDeletable(work: HomeWork) {
  return work.origin.type !== "project";
}

export function homeWorkTitle(work: HomeWork) {
  const title = (work.prompt || work.media.name || "").trim().replace(/\s+/g, " ");
  return title.length > 36 ? `${title.slice(0, 36)}…` : title || "这件作品";
}

/**
 * 删除一份作品：先删掉资产库里所有引用它的记录，再把工作台历史里对应产物标记为
 * 已删除，最后释放媒体占用。工作台历史标记必须做——否则下次打开快速生成读取历史
 * 时，产物会重新出现在首页。
 */
export async function deleteHomeWork(
  work: HomeWork,
  userId: string | null,
): Promise<WorkDeletionOutcome> {
  if (work.origin.type === "project") {
    return {
      ok: false,
      reason: "project",
      message: "这件作品来自画布项目，请在画布中删除对应节点。",
    };
  }
  try {
    const removedItems = await removeLibraryItemsForMedia(work.media.id);
    hideWorkbenchArtifactsForMedia(userId, [work.media.id]);
    const releasedMedia = await releaseMedia(work.media);
    return { ok: true, removedItems, releasedMedia };
  } catch {
    return { ok: false, reason: "failed", message: "删除失败，请稍后再试。" };
  }
}

/**
 * 删除资产库里的一条记录（提示词资产没有媒体）。媒体资产的字节只在确认没有
 * 其他画布/资产继续引用时才回收，避免删一条资产把画布里的图删没。
 */
export async function deleteAssetBatch(items: AssetLibraryItem[], userId: string | null) {
  // Validate the whole selection inside IndexedDB before any cleanup, so a
  // conflicting edit in another tab never hides history or releases files.
  await changeAssetBatch(items, { remove: true });
  const media = new Map<string, CanvasMedia>();
  for (const item of items) {
    if (item.media) media.set(item.media.id, item.media);
    for (const extra of item.gallery) media.set(extra.id, extra);
  }
  hideWorkbenchArtifactsForMedia(userId, [...media.keys()]);
  for (const file of media.values()) await releaseMedia(file).catch(() => false);
  return 0;
}

export async function deleteAssetLibraryItem(
  itemId: string,
  userId: string | null,
): Promise<WorkDeletionOutcome> {
  try {
    const items = await listAssetLibraryItems();
    const item = items.find((candidate) => candidate.id === itemId);
    if (!item) return { ok: false, reason: "missing", message: "这条资产已经不存在了。" };
    await removeAssetLibraryItem(itemId);
    const mediaIds = [item.media?.id, ...item.gallery.map((media) => media.id)].filter(
      (id): id is string => Boolean(id),
    );
    hideWorkbenchArtifactsForMedia(userId, mediaIds);
    // 多图卡片除封面外还有附图：逐份释放，避免卡片删了、附图字节还挂着。
    const released = [await releaseMedia(item.media)];
    for (const extra of item.gallery) released.push(await releaseMedia(extra));
    return { ok: true, removedItems: 1, releasedMedia: released.some(Boolean) };
  } catch {
    return { ok: false, reason: "failed", message: "删除失败，请稍后再试。" };
  }
}

/**
 * 快速生成结果卡删除时调用：结果入库时 media.id 就是产物 id，因此按 media.id
 * 清掉资产库副本，再释放本地缓存与服务端素材，并留下墓碑防止下次拉历史再入库。
 */
export async function deleteGeneratedArtifactCopy(media: CanvasMedia, userId: string | null) {
  if (userId) addDirectGenerationDeletedMedia(userId, [media.id]);
  const removedItems = await removeLibraryItemsForMedia(media.id).catch(() => 0);
  await releaseMedia(media).catch(() => false);
  return removedItems;
}

/**
 * 清理「已经删过、却被旧版本历史回填又写回资产库」的记录与字节。登录进入首页时
 * 调一次即可：墓碑是用户删除意图的持久记录，命中的生成资产不该继续占着本地空间。
 * 返回释放了多少份媒体。
 */
export async function purgeDeletedMediaCopies(userId: string | null) {
  if (!userId) return 0;
  const deleted = readDirectGenerationDeletedMedia(userId);
  if (!deleted.size) return 0;
  const items = await listAssetLibraryItems();
  const doomed = items.filter(
    (item) => item.source === "canvas" && item.media && deleted.has(item.media.id),
  );
  if (!doomed.length) return 0;
  await Promise.all(doomed.map((item) => removeAssetLibraryItem(item.id).catch(() => undefined)));
  let released = 0;
  for (const item of doomed) {
    if (await releaseMedia(item.media).catch(() => false)) released += 1;
  }
  return released;
}

/** 删除资产库里所有引用这份媒体的记录（含多图卡片把同一媒体放在附图里的情况）。 */
async function removeLibraryItemsForMedia(mediaId: string) {
  const items = await listAssetLibraryItems();
  const targets = items.filter(
    (item) => item.media?.id === mediaId || item.gallery.some((media) => media.id === mediaId),
  );
  await Promise.all(targets.map((item) => removeAssetLibraryItem(item.id)));
  return targets.length;
}

/**
 * 把工作台历史里产出这份媒体的产物标记为已删除，并按媒体 id 落墓碑：
 * 隐藏键只能盖住本机历史里存在的 artifact，墓碑能挡住「下次从服务端拉历史再入库」。
 * 没有账号就没有可持久化的位置，与快速生成页原来的行为一致（本次会话内生效）。
 */
function hideWorkbenchArtifactsForMedia(userId: string | null, mediaIds: readonly string[]) {
  if (!userId || !mediaIds.length) return;
  addDirectGenerationDeletedMedia(userId, mediaIds);
  const ids = new Set(mediaIds);
  const history = readDirectGenerationHistory(userId);
  const hidden = readDirectGenerationHiddenArtifacts(userId);
  let changed = false;
  for (const job of [...history.image, ...history.video, ...history.audio]) {
    for (const artifact of job.artifacts) {
      if (artifact.kind === "text" || !ids.has(artifact.mediaId)) continue;
      // 两套键都写：产物 id 是快速生成页读的，媒体 id 是首页读的。
      for (const key of [
        directGenerationArtifactKey(job.id, artifact.id),
        directGenerationArtifactKey(job.id, artifact.mediaId),
      ]) {
        if (hidden.has(key)) continue;
        hidden.add(key);
        changed = true;
      }
    }
  }
  if (changed) writeDirectGenerationHiddenArtifacts(userId, hidden);
}

/**
 * 释放一份媒体的占用。
 * - 服务端产物：本地缓存先删（侧栏「本地存储」主要被它占着），再排队释放服务端
 *   素材；scheduleServerMediaDeletion 自己会复查画布引用，被引用就推迟，不误删。
 * - 本地素材：只有画布项目也不再引用时才删字节，否则保留。
 * 两种来源都先看资产库：还有别的记录引用这份媒体时不动它（多图卡片常共用媒体）。
 */
async function releaseMedia(media: CanvasMedia | null) {
  if (!media) return false;
  if (await isMediaReferencedByLibrary(media.id)) return false;
  if (media.source === "server") {
    await removeMedia(media.id).catch(() => undefined);
    scheduleServerMediaDeletion(media);
    return true;
  }
  if (isMediaReferencedByProject(media.id)) return false;
  await removeMedia(media.id).catch(() => undefined);
  return true;
}

/** 资产库里是否还有别的记录引用这份媒体。 */
async function isMediaReferencedByLibrary(mediaId: string) {
  try {
    const items = await listAssetLibraryItems();
    return items.some(
      (item) => item.media?.id === mediaId || item.gallery.some((media) => media.id === mediaId),
    );
  } catch {
    return true;
  }
}

/**
 * 画布节点是否还引用这份本地媒体。读不到项目库时按「仍被引用」处理，宁可留着
 * 字节也不误删用户画布里的素材。
 */
function isMediaReferencedByProject(mediaId: string) {
  try {
    return collectProjectMediaIds(readAllProjects()).has(mediaId);
  } catch {
    return true;
  }
}
