import { randomUUID } from "node:crypto";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { getCookie } from "hono/cookie";
import {
  publishVideoSchema,
  updateVideoPosterSchema,
  publicCanvasSchema,
  type PublicCanvas,
  videoPostResponseSchema,
  videoPostDetailResponseSchema,
  videoPostPageResponseSchema,
} from "@weftcanvas/contracts";
import { isTrustedBrowserRequest } from "../http/browser-request.js";
import { errorResponse } from "../http/errors.js";
import { readJsonBody } from "../http/json-body.js";
import { requireIdentitySession, type IdentityCookie } from "../identity/http-session.js";
import type { IdentityProvider } from "../identity/provider.js";
import type { GenerationApi } from "../generation/api.js";
import { mediaContentResponse, parseByteRange } from "./http.js";
import type { MediaService } from "./service.js";
import type { Publication, ShowcaseStore } from "./showcase-store.js";

type Dependencies = {
  store?: ShowcaseStore;
  media?: Pick<
    MediaService,
    | "get"
    | "prepareVideoCover"
    | "saveVideoPoster"
    | "openForSignedDelivery"
    | "openPublishedPoster"
  > &
    Partial<Pick<MediaService, "openThumb">>;
  generation?: Pick<GenerationApi, "resolveArchivedMediaId">;
  identity?: IdentityProvider;
  identityCookie: IdentityCookie;
  allowedOrigins?: readonly string[];
};
const path = "/api/v1/showcase/videos";
const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(48).default(24),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  mine: z.literal("1").optional(),
  workflow: z.literal("1").optional(),
});
const publicationId = z.string().uuid();
const unavailable = (c: Context) =>
  errorResponse(c, 503, "SHOWCASE_UNAVAILABLE", "视频社区服务暂未配置");
const missing = (c: Context) => errorResponse(c, 404, "POST_NOT_FOUND", "作品不存在或已撤回");
const forbidden = (c: Context) =>
  errorResponse(c, 403, "CROSS_SITE_REQUEST_REJECTED", "无法从其他站点修改作品");

export function registerShowcaseRoutes(
  app: Hono,
  { store, media, generation, identity, identityCookie, allowedOrigins }: Dependencies,
) {
  app.use("/api/v1/showcase/*", async (c, next) => {
    // Publication and access to the workflow are both revocable.
    c.header("Cache-Control", "private, no-store");
    await next();
  });
  app.get(path, async (c) => {
    if (!store || !media) return unavailable(c);
    const query = listQuery.parse(c.req.query());
    let ownerId: string | undefined;
    if (query.mine) {
      const session = await requireIdentitySession(c, identity, identityCookie);
      if (session instanceof Response) return session;
      ownerId = session.user.id;
    }
    const data = await store.list({
      limit: query.limit,
      offset: query.offset,
      ownerId,
      workflow: Boolean(query.workflow),
    });
    return c.json(videoPostPageResponseSchema.parse({ ok: true, data }));
  });

  app.post(path, async (c) => {
    if (!store || !media) return unavailable(c);
    if (!isTrustedBrowserRequest(c.req.raw, allowedOrigins)) return forbidden(c);
    const session = await requireIdentitySession(c, identity, identityCookie);
    if (session instanceof Response) return session;
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const value = publishVideoSchema.parse(body);
    const ownerId = session.user.id;
    const hosted = value.mediaId.startsWith("phm_");
    // Never publish ephemeral upstream URLs or credentials. Only a completed
    // archival binding owned by this account can authorize a hosted result.
    const mediaId = hosted
      ? await generation?.resolveArchivedMediaId?.(ownerId, value.mediaId)
      : value.mediaId;
    if (!mediaId)
      return errorResponse(c, 409, "VIDEO_ARCHIVING", "视频还没有完成云端归档，请稍后再发布。");
    const projectId = hosted ? undefined : value.projectId;
    const result = await media.get(ownerId, mediaId, projectId);
    if (result.kind !== "video" || result.status !== "ready")
      return errorResponse(c, 422, "VIDEO_REQUIRED", "请先选择一个已经完成的视频");
    let canvas: Publication["canvas"];
    if (value.canvas) {
      const { graph, bindings } = value.canvas;
      const files: Record<string, string> = {};
      const assets: PublicCanvas["assets"] = [];
      const resultKey = graph.nodes.find((node) => node.id === graph.result)!.asset!;
      const expected = new Map(graph.nodes.filter((n) => n.asset).map((n) => [n.asset!, n.kind]));
      let total = 0;
      for (const binding of bindings) {
        const archived = binding.mediaId.startsWith("phm_");
        const id = archived
          ? await generation?.resolveArchivedMediaId?.(ownerId, binding.mediaId)
          : binding.mediaId;
        if (!id || (binding.key === resultKey && id !== mediaId))
          return errorResponse(c, 409, "CANVAS_BINDING", "请核对画布成片与素材归档状态");
        const asset =
          binding.key === resultKey
            ? result
            : await media.get(ownerId, id, archived ? undefined : binding.projectId);
        if (asset.status !== "ready" || asset.kind !== expected.get(binding.key) || asset.id !== id)
          return errorResponse(c, 422, "CANVAS_MEDIA", "画布素材尚未就绪或类型不符");
        total += asset.size;
        if (total > 1024 * 1024 * 1024)
          return errorResponse(c, 413, "CANVAS_TOO_LARGE", "公开画布的素材不能超过 1 GB");
        const { kind, mimeType, size, width, height, durationMs } = asset;
        if (binding.poster && (kind !== "video" || binding.key === resultKey))
          return errorResponse(c, 422, "CANVAS_POSTER", "只有镜头视频可附预览图");
        assets.push({
          key: binding.key,
          kind,
          mimeType,
          size,
          width,
          height,
          durationMs,
          ...(binding.poster ? { hasPoster: true } : {}),
        });
        files[binding.key] = id;
      }
      const snapshot = publicCanvasSchema.safeParse({ ...graph, revision: randomUUID(), assets });
      if (!snapshot.success)
        return errorResponse(c, 422, "CANVAS_FORMAT", "画布中含有不能公开的素材格式");
      canvas = { snapshot: snapshot.data, files };
    }
    const name = identity?.publicationName
      ? await identity.publicationName(session.user.id, getCookie(c, identityCookie.name))
      : session.user.displayName;
    if (!name?.trim())
      return errorResponse(c, 503, "AUTHOR_UNAVAILABLE", "未能确认公开昵称，请稍后再试");
    const writeCover = value.poster
      ? await media.prepareVideoCover(Buffer.from(value.poster.split(",")[1]!, "base64"))
      : undefined;
    if (canvas && value.canvas) {
      for (const binding of value.canvas.bindings) {
        if (!binding.poster) continue;
        await media.saveVideoPoster(
          ownerId,
          canvas.files[binding.key]!,
          Buffer.from(binding.poster.split(",")[1]!, "base64"),
          binding.mediaId.startsWith("phm_") ? undefined : binding.projectId,
        );
      }
    }
    const data = await store.publish(
      {
        ownerId,
        mediaId,
        title: value.title,
        workflow: value.workflow,
        hasPoster: !!value.poster,
        author: name.trim().slice(0, 80),
        canvas,
        updatePostId: value.updatePostId,
      },
      writeCover,
    );
    if (!data && value.updatePostId)
      return errorResponse(c, 409, "POST_MISMATCH", "与原作品或当前账号不一致，未修改或新建作品");
    if (!data) return missing(c);
    return c.json(videoPostResponseSchema.parse({ ok: true, data }));
  });

  app.get(path + "/:id", async (c) => {
    if (!store || !media) return unavailable(c);
    const data = await store.read(publicationId.parse(c.req.param("id")));
    return data ? c.json(videoPostDetailResponseSchema.parse({ ok: true, data })) : missing(c);
  });

  app.get(path + "/:id/poster", async (c) => {
    if (!store || !media) return unavailable(c);
    const post = await store.lookup(publicationId.parse(c.req.param("id")));
    if (!post?.hasPoster) return missing(c);
    return mediaContentResponse(await media.openPublishedPoster(post.mediaId), false);
  });

  app.put(path + "/:id/poster", async (c) => {
    if (!store || !media) return unavailable(c);
    if (!isTrustedBrowserRequest(c.req.raw, allowedOrigins)) return forbidden(c);
    const session = await requireIdentitySession(c, identity, identityCookie);
    if (session instanceof Response) return session;
    const id = publicationId.parse(c.req.param("id"));
    const body = await readJsonBody(c);
    if (body instanceof Response) return body;
    const { poster } = updateVideoPosterSchema.parse(body);
    const write = await media.prepareVideoCover(Buffer.from(poster.split(",")[1]!, "base64"));
    const data = await store.updatePoster(session.user.id, id, write);
    return data ? c.json(videoPostResponseSchema.parse({ ok: true, data })) : missing(c);
  });

  app.get(path + "/:id/canvas/:revision/:key", async (c) => {
    if (!store || !media) return unavailable(c);
    const id = c.req.param("id")!,
      revision = c.req.param("revision")!,
      key = c.req.param("key")!;
    if (
      !publicationId.safeParse(id).success ||
      !publicationId.safeParse(revision).success ||
      !/^a[0-9]{1,3}$/.test(key)
    )
      return missing(c);
    const asset = await store.lookupAsset(id, revision, key);
    if (!asset) return missing(c);
    if (c.req.query("variant") === "poster") {
      if (asset.kind !== "video" || !asset.hasPoster) return missing(c);
      return mediaContentResponse(await media.openPublishedPoster(asset.mediaId, true), false);
    }
    if (c.req.query("variant") === "thumb" && asset.kind === "image" && media.openThumb) {
      const preview = await media
        .openThumb(asset.ownerId, asset.mediaId, asset.projectId ?? undefined)
        .catch(() => null);
      if (preview)
        return mediaContentResponse(
          { ...preview, media: { ...preview.media, mimeType: "image/png" } },
          false,
        );
    }
    let range;
    try {
      range = parseByteRange(c.req.header("Range"), asset.size);
    } catch {
      c.header("Content-Range", "bytes */" + asset.size);
      return errorResponse(c, 416, "MEDIA_RANGE_INVALID", "播放范围无效");
    }
    return mediaContentResponse(
      await media.openForSignedDelivery(asset.mediaId, asset.kind, range),
      !!range,
    );
  });

  app.get(path + "/:id/content", async (c) => {
    if (!store || !media) return unavailable(c);
    const post = await store.lookup(publicationId.parse(c.req.param("id")));
    if (!post) return missing(c);
    let range: { start: number; end: number } | undefined;
    try {
      range = parseByteRange(c.req.header("Range"), post.size);
    } catch {
      c.header("Content-Range", "bytes */" + post.size);
      return errorResponse(c, 416, "MEDIA_RANGE_INVALID", "播放范围无效");
    }
    // Stream through this revocable route, never redirect to a private object.
    const content = await media.openForSignedDelivery(post.mediaId, "video", range);
    return mediaContentResponse(content, !!range);
  });

  for (const workflowOnly of [false, true]) {
    app.delete(path + "/:id" + (workflowOnly ? "/workflow" : ""), async (c) => {
      if (!store || !media) return unavailable(c);
      if (!isTrustedBrowserRequest(c.req.raw, allowedOrigins)) return forbidden(c);
      const session = await requireIdentitySession(c, identity, identityCookie);
      if (session instanceof Response) return session;
      const changed = await store.remove(
        session.user.id,
        publicationId.parse(c.req.param("id")),
        workflowOnly,
      );
      return changed ? c.json({ ok: true }) : missing(c);
    });
  }
}
