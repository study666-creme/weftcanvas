import type { CanvasMedia } from "@weftcanvas/contracts";

import { MediaCacheIdleQueue, workspaceMediaGestureActive } from "./server-media-cache";
import { readBlobImageDimensions } from "./image-dimensions";
import {
  MEDIA_THUMB_STORE_NAME,
  __resetMediaDatabaseForTests,
  openMediaDatabase,
} from "./media-database";

/**
 * 本地图片缩略管线（多级）。
 *
 * 画布节点的图片展示此前直接使用 IndexedDB 里的原始字节：2K 原图解码后
 * 每张约 9MB 位图内存，60+ 张就是 500MB+ 解码位图常驻，集显/软渲染机器
 * 上平移与缩放直接掉到个位数帧率（服务端图片已有 variant=thumb，本地没有）。
 *
 * 多级缩略（mipmap 思路，Figma/tldraw 同款）：节点展示位图成本应随
 * 「屏上可见像素数」而不是「节点数」走。缩放越远、同屏节点越多，每个
 * 节点用越小的缩略图，达到动态平衡：
 * - L1 = 512px 长边（节点常态展示，zoom > 0.45）
 * - L2 = 256px（远观，0.22 < zoom <= 0.45）
 * - L3 = 128px（全图纵览，zoom <= 0.22）
 *
 * 档位切换只在缩放跨档时发生，同一档内平移/微调不换图（切换抖动由
 * 调用方按档位缓存避免）。各级缩略独立落盘复用；全屏预览/下载/编辑
 * 仍走原始字节。
 */

/** 原图长边不超过该值时不生成缩略：原图本身就是节点展示级别，存缩略反而翻倍。 */
const THUMB_SOURCE_MIN_EDGE = 640;
const THUMB_MIME = "image/jpeg";
const THUMB_QUALITY = 0.86;

export type ThumbLodLevel = 1 | 2 | 3;

export const THUMB_LOD_EDGES: Record<ThumbLodLevel, number> = {
  1: 512,
  2: 256,
  3: 128,
};

/** zoom -> 缩略档位：档位少（3 档）且边界远离常用缩放区，跨档是低频事件。 */
export function thumbLodLevelForZoom(zoom: number): ThumbLodLevel {
  if (!Number.isFinite(zoom) || zoom >= 0.45) return 1;
  if (zoom >= 0.22) return 2;
  return 3;
}

type ThumbCacheEntry = {
  token: symbol;
  promise: Promise<Blob | null>;
};

const inFlightThumbs = new Map<string, ThumbCacheEntry>();

// Display the decoded result immediately. Persist previews separately so
// navigating a large board cannot evict queued full-resolution originals.
const thumbWrites = new MediaCacheIdleQueue(
  {
    isGestureActive: workspaceMediaGestureActive,
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  },
  64,
  180,
  2,
);

export function queueThumbBlob(key: string, blob: Blob) {
  return thumbWrites.enqueue(key, () => storeThumbBlob(key, blob));
}

/**
 * 为本地媒体生成（或复用）指定档位的缩略图。失败时返回 null，调用方回退原图。
 * 并发去重：同一媒体同一档位同时只有一个生成任务。
 */
export async function ensureLocalThumbBlob(
  media: CanvasMedia,
  blob: Blob,
  level: ThumbLodLevel = 1,
  cacheChecked = false,
): Promise<Blob | null> {
  if (!blob.type.startsWith("image/") || blob.type === "image/svg+xml") return null;
  const cacheKey = thumbKey(media.id, level);
  const cached = cacheChecked ? null : await readStoredThumbBlob(cacheKey);
  if (cached) return cached;
  const existing = inFlightThumbs.get(cacheKey);
  if (existing) return existing.promise;
  const token = Symbol();
  const promise = (async () => {
    try {
      const thumb = await generateThumbBlob(blob, THUMB_LOD_EDGES[level]);
      if (thumb && inFlightThumbs.get(cacheKey)?.token === token)
        void queueThumbBlob(cacheKey, thumb);
      return thumb;
    } catch {
      return null;
    } finally {
      if (inFlightThumbs.get(cacheKey)?.token === token) inFlightThumbs.delete(cacheKey);
    }
  })();
  inFlightThumbs.set(cacheKey, { token, promise });
  return promise;
}

async function generateThumbBlob(blob: Blob, longEdge: number): Promise<Blob | null> {
  const dimensions = await readBlobImageDimensions(blob);
  if (!dimensions) return null;
  const longest = Math.max(dimensions.width, dimensions.height);
  if (longest <= THUMB_SOURCE_MIN_EDGE) return null;
  const scale = Math.min(1, longEdge / longest);

  let bitmap: ImageBitmap | null = null;
  if (typeof createImageBitmap === "function") {
    bitmap = await createImageBitmap(blob, {
      resizeWidth: Math.max(1, Math.round(dimensions.width * scale)),
      resizeHeight: Math.max(1, Math.round(dimensions.height * scale)),
      resizeQuality: "high",
    });
  } else {
    return null;
  }

  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    // Preserve cutouts and transparency in node previews.
    const alpha = !/^image\/jpe?g$/i.test(blob.type);
    const context = canvas.getContext("2d", { alpha });
    if (!context) return null;
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), alpha ? "image/webp" : THUMB_MIME, THUMB_QUALITY);
    });
  } finally {
    if (typeof bitmap.close === "function") bitmap.close();
  }
}

export function thumbKey(mediaId: string, level: ThumbLodLevel) {
  return `${mediaId}@${level}`;
}

/**
 * Reuse the frame a viewer has already decoded. A passive video node never
 * downloads the movie just to paint a cover. Covers share image L1 cleanup.
 */
export async function rememberVideoFrame(mediaId: string, video: HTMLVideoElement) {
  const key = thumbKey(mediaId, 1);
  if (!mediaId || inFlightThumbs.has(key) || video.readyState < 2) return;
  const source = video.currentSrc;
  const token = Symbol();
  const task = (async () => {
    try {
      if (await readStoredThumbBlob(key)) return null;
      // Chromium can fire loadeddata before an actual frame is available to
      // drawImage. Let the compositor present one frame first.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      const { videoWidth: width, videoHeight: height } = video;
      if (
        !video.isConnected ||
        video.currentSrc !== source ||
        !width ||
        !height ||
        video.readyState < 2
      )
        return null;
      const scale = Math.min(1, THUMB_LOD_EDGES[1] / Math.max(width, height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      // Don't pin an undecoded frame or a black opening fade as the poster.
      // A later preview can then supply a useful frame.
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let visible = false;
      for (let i = 0; i < pixels.length; i += 4 * 137) {
        if (pixels[i]! + pixels[i + 1]! + pixels[i + 2]! > 32) {
          visible = true;
          break;
        }
      }
      if (!visible) return null;
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, THUMB_MIME, 0.78),
      );
      if (blob && inFlightThumbs.get(key)?.token === token) void queueThumbBlob(key, blob);
      return blob;
    } catch {
      return null;
    }
  })();
  inFlightThumbs.set(key, { token, promise: task });
  try {
    await task;
  } finally {
    if (inFlightThumbs.get(key)?.token === token) inFlightThumbs.delete(key);
  }
}

// ---------------------------------------------------------------------------
// 缩略图落盘：与主媒体记录同库不同 store，版本由 media-database 统一管理。
// ---------------------------------------------------------------------------

async function storeThumbBlob(cacheKey: string, blob: Blob): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  try {
    const database = await openMediaDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(MEDIA_THUMB_STORE_NAME, "readwrite");
      transaction
        .objectStore(MEDIA_THUMB_STORE_NAME)
        .put({ mediaId: cacheKey, blob, storedAt: Date.now() });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("缩略图保存失败"));
    });
    return true;
  } catch {
    return false; // 缩略图落盘失败不阻断展示：调用方会回退原图。
  }
}

export async function readStoredThumbBlob(cacheKey: string): Promise<Blob | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const database = await openMediaDatabase();
    return await new Promise<Blob | null>((resolve, reject) => {
      const request = database
        .transaction(MEDIA_THUMB_STORE_NAME, "readonly")
        .objectStore(MEDIA_THUMB_STORE_NAME)
        .get(cacheKey);
      request.onsuccess = () =>
        resolve((request.result as { blob: Blob } | undefined)?.blob ?? null);
      request.onerror = () => reject(request.error ?? new Error("缩略图读取失败"));
    });
  } catch {
    return null;
  }
}

/** 删除媒体的所有档位缩略（媒体删除/清理时调用）。 */
export async function removeStoredThumbBlob(mediaId: string): Promise<void> {
  for (const level of [1, 2, 3] as const) {
    const key = thumbKey(mediaId, level);
    inFlightThumbs.delete(key);
    thumbWrites.cancel(key);
  }
  if (typeof indexedDB === "undefined") return;
  try {
    const database = await openMediaDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(MEDIA_THUMB_STORE_NAME, "readwrite");
      const store = transaction.objectStore(MEDIA_THUMB_STORE_NAME);
      for (const level of [1, 2, 3] as const) store.delete(thumbKey(mediaId, level));
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("缩略图删除失败"));
    });
  } catch {
    // 删除失败无碍：媒体清理流程的孤儿缩略图不会复用（媒体 id 不存在即不展示）。
  }
}

/** 仅供测试重置内部状态。 */
export function resetThumbPipelineForTests() {
  inFlightThumbs.clear();
  thumbWrites.clear();
  __resetMediaDatabaseForTests();
}
