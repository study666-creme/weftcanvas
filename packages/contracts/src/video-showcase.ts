import { z } from "zod";
import { mediaKindSchema, mediaProjectIdSchema } from "./media.js";

import { canvasReferenceModeSchema, referenceImagePurposeSchema } from "./canvas.js";

// Publications are their own public format. Never deserialize a project, credential,
// asset locator, arbitrary model parameters or historical job payload here.
const publicStepId = z.string().regex(/^n[0-9]{1,3}$/);
export const publicVideoStepSchema = z
  .object({
    id: publicStepId,
    kind: z.enum(["text", "config", "image", "video", "audio", "edit", "other"]),
    prompt: z.string().max(4000),
    modality: z.enum(["image", "video", "audio"]).optional(),
    model: z
      .string()
      .max(120)
      .regex(/^[\p{L}\p{N} ._+/-]+$/u)
      .optional(),
    settings: z
      .object({
        ratio: z
          .string()
          .max(12)
          .regex(/^(\d{1,4}[:/]\d{1,4}|auto)$/),
        resolution: z
          .string()
          .max(16)
          .regex(/^\d{1,5}([x×]\d{1,5}|[kKpP])?$/),
        duration: z
          .string()
          .max(10)
          .regex(/^\d{1,4}(\.\d+)?s?$/),
      })
      .partial()
      .strict(),
  })
  .strict();

export const videoWorkflowSchema = z
  .object({
    version: z.literal(1),
    result: publicStepId,
    nodes: z.array(publicVideoStepSchema).min(1).max(64),
    edges: z.array(z.object({ source: publicStepId, target: publicStepId }).strict()).max(192),
  })
  .strict()
  .refine((graph) => {
    const ids = new Set(graph.nodes.map((node) => node.id));
    if (
      ids.size !== graph.nodes.length ||
      !graph.nodes.some((node) => node.id === graph.result && node.kind === "video")
    )
      return false;
    const pairs = new Set<string>();
    for (const { source, target } of graph.edges) {
      const pair = source + "/" + target;
      if (!ids.has(source) || !ids.has(target) || source === target || pairs.has(pair))
        return false;
      pairs.add(pair);
    }
    const linked = new Set([graph.result]);
    for (const id of linked) {
      for (const edge of graph.edges) if (edge.target === id) linked.add(edge.source);
    }
    if (linked.size !== ids.size) return false;
    // Reject cycles. A public workflow must be traversable in creation order.
    const pending = new Set(ids);
    for (let pass = 0; pending.size && pass < ids.size; pass++) {
      const ready = [...pending].filter(
        (id) => !graph.edges.some((e) => e.target === id && pending.has(e.source)),
      );
      if (!ready.length) return false;
      for (const id of ready) pending.delete(id);
    }
    return !pending.size;
  }, "只能包含成片节点和它的上游节点");

// A publication has its own local names. Private identifiers are accepted only
// in the separate write-only binding list. Never extend this with a project blob.
const coordinate = z.number().finite().min(-10_000_000).max(10_000_000);
const dimension = z.number().positive().max(100_000);
const assetKey = z.string().regex(/^a[0-9]{1,3}$/);
const publicText = (limit: number) =>
  z
    .string()
    .max(limit)
    .refine(
      (value) =>
        !/(?:[a-z]+:\/\/|data:\w+\/|blob:|[A-Z]:\\|Bearer\s+[\w./+-]{6,}|sk-[\w./+-]{6,}|(?:api[_-]?key|token)\s*[=:]\s*[\w./+-]{6,})/i.test(
          value,
        ),
      "请先移除链接、文件路径和密钥",
    );
const publicCanvasNode = publicVideoStepSchema
  .extend({
    title: publicText(120),
    prompt: publicText(16_000),
    kind: z.enum(["text", "config", "image", "video", "audio", "edit"]),
    position: z.object({ x: coordinate, y: coordinate }).strict(),
    width: dimension,
    height: dimension,
    accent: z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/),
    asset: assetKey.optional(),
    stylize: z.number().min(0).max(10000).optional(),
    referenceMode: canvasReferenceModeSchema,
    references: z.array(publicStepId).max(32),
    purposes: z.record(publicStepId, referenceImagePurposeSchema),
  })
  .strict();
const group = z
  .object({
    name: publicText(32).refine((name) => !!name.trim()),
    color: z.string().regex(/^#[0-9a-f]{6}$/i),
    nodeIds: z.array(publicStepId).max(256),
    frame: z
      .object({ x: coordinate, y: coordinate, width: dimension, height: dimension })
      .strict()
      .nullable(),
  })
  .strict();
const canvasGraph = z
  .object({
    version: z.literal(2),
    result: publicStepId,
    nodes: z.array(publicCanvasNode).min(1).max(256),
    edges: z.array(z.object({ source: publicStepId, target: publicStepId }).strict()).max(1024),
    groups: z.array(group).max(128),
  })
  .strict();
function validGraph(graph: z.infer<typeof canvasGraph>) {
  const ids = new Map(graph.nodes.map((node) => [node.id, node]));
  const result = ids.get(graph.result);
  if (ids.size !== graph.nodes.length || result?.kind !== "video" || !result.asset) return false;
  const pairs = new Set<string>();
  const kinds = new Map<string, string>();
  for (const node of graph.nodes) {
    if (node.asset) {
      if (
        !mediaKindSchema.safeParse(node.kind).success ||
        (kinds.has(node.asset) && kinds.get(node.asset) !== node.kind)
      )
        return false;
      kinds.set(node.asset, node.kind);
    }
    if (node.model && /(?:custom|byok|sk-|token|secret|password|\/\/)/i.test(node.model))
      return false;
    if (
      new Set(node.references).size !== node.references.length ||
      [...node.references, ...Object.keys(node.purposes)].some(
        (id) => id === node.id || !ids.has(id),
      )
    )
      return false;
  }
  for (const edge of graph.edges) {
    const key = edge.source + "/" + edge.target;
    if (
      !ids.has(edge.source) ||
      !ids.has(edge.target) ||
      edge.source === edge.target ||
      pairs.has(key)
    )
      return false;
    pairs.add(key);
  }
  const grouped = new Set<string>();
  for (const item of graph.groups) {
    if (!item.nodeIds.length && !item.frame) return false;
    for (const id of item.nodeIds) {
      if (!ids.has(id) || grouped.has(id)) return false;
      grouped.add(id);
    }
  }
  return true;
}
export const publicCanvasGraphSchema = canvasGraph.refine(validGraph, "画布节点、分组或连线无效");
const publishedAsset = z
  .object({
    key: assetKey,
    kind: mediaKindSchema,
    hasPoster: z.boolean().optional(),
    mimeType: z
      .string()
      .regex(
        /^(image\/(png|jpeg|webp|gif|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|mp4|ogg|wav|x-wav|webm|flac|aac))$/,
      ),
    size: z
      .number()
      .int()
      .positive()
      .max(512 * 1024 * 1024),
    width: z.number().int().positive().nullable(),
    height: z.number().int().positive().nullable(),
    durationMs: z.number().int().positive().nullable(),
  })
  .strict()
  .refine((item) => item.mimeType.startsWith(item.kind + "/"));
function matchesAssets(
  graph: z.infer<typeof canvasGraph>,
  items: { key: string; kind?: string }[],
) {
  const used = new Map(graph.nodes.filter((n) => n.asset).map((n) => [n.asset!, n.kind]));
  return (
    used.size === items.length &&
    new Set(items.map((i) => i.key)).size === used.size &&
    items.every((i) => used.has(i.key) && (!i.kind || used.get(i.key) === i.kind))
  );
}
export const publicCanvasSchema = canvasGraph
  .extend({
    revision: z.string().uuid(),
    assets: z.array(publishedAsset).min(1).max(128),
  })
  .strict()
  .refine((g) => validGraph(g) && matchesAssets(g, g.assets));
const uploadedId = z.union([z.string().uuid(), z.string().regex(/^phm_[a-zA-Z0-9._:-]{1,192}$/)]);
export const canvasSubmissionSchema = z
  .object({
    graph: publicCanvasGraphSchema,
    bindings: z
      .array(
        z
          .object({
            key: assetKey,
            mediaId: uploadedId,
            projectId: mediaProjectIdSchema.optional(),
            poster: z
              .string()
              .max(45000)
              .regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/)
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(128),
  })
  .strict()
  .refine(({ graph, bindings }) => matchesAssets(graph, bindings));
export type PublicCanvasGraph = z.infer<typeof publicCanvasGraphSchema>;
export type PublicCanvas = z.infer<typeof publicCanvasSchema>;
export type PublicCanvasNode = PublicCanvasGraph["nodes"][number];
export type CanvasSubmission = z.infer<typeof canvasSubmissionSchema>;

// Both a chosen frame and an uploaded image travel as one bounded JPEG.
// Never accept an external URL, a storage key, or a workflow on a cover edit.
export const videoPosterMaxLength = 200_000;
const videoPosterSchema = z
  .string()
  .max(videoPosterMaxLength)
  .regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+={0,2}$/);
export const updateVideoPosterSchema = z.object({ poster: videoPosterSchema }).strict();

export const publishVideoSchema = z
  .object({
    title: z.string().trim().min(1).max(72),
    mediaId: uploadedId,
    updatePostId: z.string().uuid().optional(),
    canvas: canvasSubmissionSchema.optional(),
    projectId: mediaProjectIdSchema.optional(),
    poster: videoPosterSchema.optional(),
    workflow: videoWorkflowSchema.nullable().default(null),
  })
  .strict();

export const videoPostSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(72),
  author: z.string().min(1).max(80),
  publishedAt: z.number().int().nonnegative(),
  width: z.number().positive().nullable(),
  height: z.number().positive().nullable(),
  durationMs: z.number().nonnegative().nullable(),
  hasWorkflow: z.boolean(),
  hasPoster: z.boolean(),
});
export const videoPostPageSchema = z.object({
  posts: z.array(videoPostSchema).max(48),
  nextOffset: z.number().int().nonnegative().nullable(),
});
export const videoPostDetailSchema = videoPostSchema.extend({
  workflow: videoWorkflowSchema.nullable(),
  canvas: publicCanvasSchema.optional(),
});
export type VideoWorkflow = z.infer<typeof videoWorkflowSchema>;
export type VideoStep = VideoWorkflow["nodes"][number];
export type PublishVideoInput = z.input<typeof publishVideoSchema>;
export type VideoPost = z.infer<typeof videoPostSchema>;
export type VideoPostDetail = z.infer<typeof videoPostDetailSchema>;
export type VideoPostPage = z.infer<typeof videoPostPageSchema>;

export const videoPostResponseSchema = z.object({ ok: z.literal(true), data: videoPostSchema });
export const videoPostPageResponseSchema = z.object({
  ok: z.literal(true),
  data: videoPostPageSchema,
});
export const videoPostDetailResponseSchema = z.object({
  ok: z.literal(true),
  data: videoPostDetailSchema,
});
export const videoRemovalResponseSchema = z.object({ ok: z.literal(true) });
