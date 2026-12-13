import type { Hono } from "hono";

import { mediaKindSchema, mediaProjectIdSchema, mediaResponseSchema } from "@weftcanvas/contracts";

import { errorResponse } from "../http/errors.js";
import {
  refreshIdentityCookie,
  requireIdentitySession,
  type IdentityCookie,
} from "../identity/http-session.js";
import type { IdentityProvider } from "../identity/provider.js";
import type { HostedMediaVariant } from "../generation/hosted-result.js";
import { resolveProjectMediaAccess, type MediaAccessDependencies } from "./access.js";
import {
  hostedMediaResponse,
  MEDIA_CONTENT_CACHE_CONTROL,
  MEDIA_NO_STORE_CACHE_CONTROL,
  MEDIA_THUMB_CACHE_CONTROL,
  mediaContentResponse,
  mediaUnavailable,
  parseByteRange,
} from "./http.js";
import type { MediaService } from "./service.js";
import type { SignedMediaAccess } from "./signed-access.js";

export type MediaContentRouteDependencies = MediaAccessDependencies & {
  media?: MediaService;
  signedMedia?: Pick<SignedMediaAccess, "verify" | "createUrl">;
  /** 托管生成提供方的素材读取通道（`phm_` 前缀 id）。 */
  generation?: {
    openMedia?(
      ownerId: string,
      mediaId: string,
      token?: string,
      range?: string,
      projectId?: string,
      signal?: AbortSignal,
      variant?: HostedMediaVariant,
    ): Promise<{
      data: Response;
      refreshedToken?: string;
      expiresAt?: string;
      cacheControl?: string;
    }>;
    /**
     * 托管结果归档后的正式素材 id：`phm_` 只是提交期的合成 id，字节落在画布
     * 自己的对象存储里。拿到正式 id 就能按普通素材交付（307 直连 + 浏览器
     * 缓存），不必让每个 Range 请求都经源站中转。未归档返回 null。
     */
    resolveArchivedMediaId?(ownerId: string, mediaId: string): Promise<string | null>;
  };
  allowedOrigins?: readonly string[];
  identity?: IdentityProvider;
  identityCookie: IdentityCookie;
};

/**
 * 素材读取面（从 app.ts 抽出，纯搬移）：元数据、内容字节（缩略/范围/下载/
 * 307 直链）、以及公网签名投递。上传写入面在 `upload-routes.ts`。
 */
export function registerMediaContentRoutes(app: Hono, deps: MediaContentRouteDependencies) {
  const { media, signedMedia, generation, entitlements, projects, identity, identityCookie } = deps;
  const accessDeps = { entitlements, projects };

  app.get("/api/v1/media/:mediaId", async (context) => {
    if (!media) return mediaUnavailable(context);
    const session = await requireIdentitySession(context, identity, identityCookie);
    if (session instanceof Response) return session;
    const projectId = mediaProjectIdSchema.optional().parse(context.req.query("projectId"));
    const mediaAccess = await resolveProjectMediaAccess(
      context,
      accessDeps,
      identityCookie,
      session.user.id,
      projectId,
    );
    if (mediaAccess instanceof Response) return mediaAccess;
    const found = await media.get(mediaAccess.ownerId, context.req.param("mediaId"), projectId);
    context.header("Cache-Control", "private, no-store");
    return context.json(mediaResponseSchema.parse({ ok: true, data: found }));
  });

  app.get("/api/v1/media/:mediaId/content", async (context) => {
    const mediaId = context.req.param("mediaId");
    if (!media && !(mediaId.startsWith("phm_") && generation?.openMedia)) {
      return mediaUnavailable(context);
    }
    const session = await requireIdentitySession(context, identity, identityCookie);
    if (session instanceof Response) return session;
    const projectId = mediaProjectIdSchema.optional().parse(context.req.query("projectId"));
    const mediaAccess = await resolveProjectMediaAccess(
      context,
      accessDeps,
      identityCookie,
      session.user.id,
      projectId,
    );
    if (mediaAccess instanceof Response) return mediaAccess;
    const download = context.req.query("download") === "1";
    // 画布节点内的展示图请求缩略变体；全屏预览、下载、离线落盘都不带此参数，仍取原图。
    const wantsThumb = context.req.query("variant") === "thumb";

    /**
     * 正式素材的交付面：对象存储直链（307）+ 浏览器私有缓存 + 范围请求。
     * 托管成片归档后也走这一条——`phm_` 只是提交期的别名，真正的字节早已在
     * 画布自己的存储里；继续按托管通道逐段回源，跨洋链路下就是「视频一直
     * 转圈、最后加载失败」。`scopeProjectId` 必须是这条素材自己的归属：
     * 归档产物的 projectId 为空，普通素材用请求里的 projectId。
     */
    const serveDurable = async (
      found: Awaited<ReturnType<MediaService["get"]>>,
      scopeProjectId?: string,
    ) => {
      if (found.status !== "ready")
        return errorResponse(context, 409, "MEDIA_NOT_READY", "素材尚未处理完成");
      if (wantsThumb && !download && found.kind === "image") {
        const thumb = await media!.openThumb(mediaAccess.ownerId, found.id, scopeProjectId);
        // 缩略响应附原始宽高：前端节点尺寸记录必须用原图宽高（缩略图是等比
        // 缩小，比例相同但绝对值不同，直接写入会让全屏缩放/元数据失真）。
        if (found.width && found.height) {
          context.header("X-Media-Original-Width", String(found.width));
          context.header("X-Media-Original-Height", String(found.height));
        }
        return mediaContentResponse(thumb, false, false, MEDIA_THUMB_CACHE_CONTROL);
      }
      let range: { start: number; end: number } | undefined;
      try {
        range = parseByteRange(context.req.header("Range"), found.size);
      } catch {
        context.header("Content-Range", `bytes */${found.size}`);
        return errorResponse(context, 416, "MEDIA_RANGE_INVALID", "请求的素材范围无效");
      }
      const direct = await media!.createPrivateDownload(
        mediaAccess.ownerId,
        found.id,
        scopeProjectId,
      );
      if (direct && !download) {
        // 307 本身不进缓存（预签名有时效），但目标地址由对象存储直出，
        // 不再占用源站带宽。
        context.header("Cache-Control", "private, no-store");
        return context.redirect(direct.url, 307);
      }
      const content = await media!.open(
        mediaAccess.ownerId,
        found.id,
        range,
        scopeProjectId,
        context.req.raw.signal,
      );
      // 显式下载仍然强制回源（用户点「下载」要的是当下这一份）；画布内展示的
      // 原图/视频字节允许落在浏览器私有缓存里，见 MEDIA_CONTENT_CACHE_CONTROL。
      return mediaContentResponse(
        content,
        range !== undefined,
        download,
        download ? MEDIA_NO_STORE_CACHE_CONTROL : MEDIA_CONTENT_CACHE_CONTROL,
      );
    };

    if (mediaId.startsWith("phm_") && generation?.openMedia) {
      // 已经落盘的成片优先按正式素材交付：大视频不再逐段经源站中转，
      // 浏览器也能按 MEDIA_CONTENT_CACHE_CONTROL 缓存已取到的区间。
      const archivedId = media
        ? await generation.resolveArchivedMediaId?.(mediaAccess.ownerId, mediaId).catch(() => null)
        : null;
      if (archivedId) {
        const archived = await media!.get(mediaAccess.ownerId, archivedId).catch(() => null);
        if (archived) return serveDurable(archived);
      }
      const result = await generation.openMedia(
        mediaAccess.ownerId,
        mediaId,
        mediaAccess.token,
        context.req.header("Range"),
        projectId,
        context.req.raw.signal,
        // 显式下载永远要原图；缩略变体只服务展示。
        wantsThumb && !download ? "thumb" : undefined,
      );
      refreshIdentityCookie(context, identityCookie, result);
      return hostedMediaResponse(result.data, result.cacheControl);
    }
    if (!media) return mediaUnavailable(context);
    const found = await media.get(mediaAccess.ownerId, mediaId, projectId);
    return serveDurable(found, projectId);
  });

  app.get("/api/v1/provider-media/:mediaId/content", async (context) => {
    if (!media || !signedMedia) return errorResponse(context, 404, "NOT_FOUND", "没有找到这个接口");
    const parsedKind = mediaKindSchema.safeParse(context.req.query("kind"));
    if (
      !parsedKind.success ||
      !signedMedia.verify(
        context.req.param("mediaId"),
        parsedKind.data,
        context.req.query("expires"),
        context.req.query("signature"),
      )
    )
      return errorResponse(
        context,
        404,
        "MEDIA_NOT_FOUND",
        "这张素材在服务器上已失效，请重新上传或重新生成",
      );
    const found = await media.getForSignedDelivery(context.req.param("mediaId"), parsedKind.data);
    let range: { start: number; end: number } | undefined;
    try {
      range = parseByteRange(context.req.header("Range"), found.size);
    } catch {
      context.header("Content-Range", `bytes */${found.size}`);
      return errorResponse(context, 416, "MEDIA_RANGE_INVALID", "请求的素材范围无效");
    }
    const content = await media.openForSignedDelivery(found.id, parsedKind.data, range);
    return mediaContentResponse(content, range !== undefined);
  });
}
