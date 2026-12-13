import { createId } from "@weftcanvas/canvas-core";
import { canvasAssetUrl } from "./api-client";
import {
  CANVAS_SCHEMA_VERSION,
  type PublicCanvas,
  type CanvasMedia,
  canvasProjectSchema,
  type VideoWorkflow,
} from "@weftcanvas/contracts";
import { createCanvasEdge, createCanvasNode } from "./node-factory";
import { workflowLayout } from "./video-workflow";

export function newWorkflowProject(
  title: string,
  graph: VideoWorkflow,
  width: number,
  height: number,
) {
  const layout = workflowLayout(graph, 490, 382);
  const nodes = layout.map(({ step, position }) => {
    const kind = step.kind === "other" || step.kind === "edit" ? "text" : step.kind;
    const node = createCanvasNode(kind, position, { body: step.prompt });
    if (step.modality && kind === "config") node.data.config = { modality: step.modality };
    const { ratio, resolution, duration } = step.settings;
    const parameters: Record<string, string | number> = {};
    if (ratio) parameters.aspect_ratio = ratio;
    if (resolution) parameters.resolution = resolution;
    if (duration) parameters.seconds = Number(duration.replace(/s$/, ""));
    node.data.generation.parameters = parameters;
    node.data.generation.modelId = step.model ?? null;
    node.selected = false;
    return node;
  });
  const remap = new Map(layout.map(({ step }, index) => [step.id, nodes[index]!.id]));
  const edges = graph.edges.map((edge) =>
    createCanvasEdge(remap.get(edge.source)!, remap.get(edge.target)!),
  );
  const w = Math.max(...nodes.map((node) => node.position.x + (node.width ?? 340)));
  const h = Math.max(...nodes.map((node) => node.position.y + (node.height ?? 224)));
  const zoom = Math.max(0.08, Math.min((width - 160) / w, (height - 220) / h, 0.92));
  const now = Date.now();
  return canvasProjectSchema.parse({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    id: createId("project"),
    name: title + " · 创作副本",
    nodes,
    edges,
    viewport: { x: (width - w * zoom) / 2, y: (height - h * zoom) / 2, zoom },
    createdAt: now,
    updatedAt: now,
  });
}

export function projectFromCanvas(
  title: string,
  graph: PublicCanvas,
  media: ReadonlyMap<string, CanvasMedia>,
  width: number,
  height: number,
) {
  const now = Date.now();
  const left = Math.min(...graph.nodes.map((n) => n.position.x));
  const top = Math.min(...graph.nodes.map((n) => n.position.y));
  const w = Math.max(...graph.nodes.map((n) => n.position.x + n.width)) - left;
  const h = Math.max(...graph.nodes.map((n) => n.position.y + n.height)) - top;
  const zoom = Math.max(0.08, Math.min((width - 120) / w, (height - 180) / h, 1));
  const nodes = graph.nodes.map((step) => {
    const file = step.asset ? media.get(step.asset) : null;
    if (step.asset && !file) throw new Error("画布素材不完整");
    const node = createCanvasNode(step.kind, step.position, {
      body: step.prompt,
      title: step.title,
      accent: step.accent,
      media: file ?? null,
      status: file ? "success" : "idle",
    });
    node.id = step.id;
    node.selected = false;
    node.width = step.width;
    node.height = step.height;
    if (step.modality && step.kind === "config") node.data.config = { modality: step.modality };
    const gen = node.data.generation;
    gen.modelId = step.model ?? null;
    const { ratio, resolution, duration } = step.settings;
    if (ratio) gen.parameters.aspect_ratio = ratio;
    if (resolution) gen.parameters.resolution = resolution;
    if (duration) gen.parameters.seconds = Number(duration.replace(/s$/, ""));
    if (step.stylize !== undefined) gen.parameters.stylize = step.stylize;
    gen.referenceMode = step.referenceMode;
    gen.referenceNodeIds = step.references;
    gen.referenceImagePurposes = Object.fromEntries(
      Object.entries(step.purposes).flatMap(([key, purpose]) => {
        const found = graph.nodes.find((n) => n.id === key)?.asset;
        const local = found ? media.get(found) : null;
        return local ? [[local.id, purpose]] : [];
      }),
    );
    return node;
  });
  return canvasProjectSchema.parse({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    id: createId("project"),
    name: title + " · 创作副本",
    nodes,
    edges: graph.edges.map((edge) => createCanvasEdge(edge.source, edge.target)),
    groups: graph.groups.map((group) => ({
      ...group,
      id: createId("group"),
      createdAt: now,
      updatedAt: now,
    })),
    viewport: {
      x: (width - w * zoom) / 2 - left * zoom,
      y: (height - h * zoom) / 2 - top * zoom,
      zoom,
    },
    createdAt: now,
    updatedAt: now,
  });
}

// Each import gets new local media. Stage and validate all bytes before the
// ordinary project importer remaps nodes, edges, references and groups.
export async function copyPublicCanvas(
  id: string,
  title: string,
  graph: PublicCanvas,
  onProgress: (done: number) => void,
) {
  const [{ useProjectLibraryStore }, { useCanvasStore }, storage] = await Promise.all([
    import("../state/project-library-store"),
    import("../state/canvas-store"),
    import("./media-store"),
  ]);
  const size = graph.assets.reduce((v, item) => v + item.size, 0);
  const space = await navigator.storage?.estimate?.().catch(() => null);
  if (space?.quota && space.quota - (space.usage ?? 0) < size)
    throw new Error("本地可用空间不足，未创建副本");
  const files = new Map<string, CanvasMedia>();
  let next = 0;
  let failed = false;
  const abort = new AbortController();
  const worker = async () => {
    while (next < graph.assets.length && !failed) {
      const asset = graph.assets[next++]!;
      const response = await fetch(canvasAssetUrl(id, graph.revision, asset.key), {
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(180000)]),
      });
      if (!response.ok) throw Error("素材已撤回或读取失败");
      const blob = await storage.boundedResponseBlob(
        response,
        Math.min(asset.size, storage.localMediaMaxBytes[asset.kind]),
        asset.mimeType,
      );
      if (blob.size !== asset.size) throw Error("素材未完整下载");
      const name = graph.nodes.find((n) => n.asset === asset.key)?.title || asset.key;
      const ext = asset.mimeType.split("/")[1]!.replace("mpeg", "mp3").replace("x-wav", "wav");
      const file = await storage.storeMedia(
        new File([blob], name.replace(/[\\/:*?"<>|]/g, "_") + "." + ext, { type: asset.mimeType }),
        asset.kind,
      );
      files.set(asset.key, file);
      onProgress(files.size);
    }
  };
  try {
    const results = await Promise.allSettled(
      Array.from({ length: 3 }, async () => {
        try {
          await worker();
        } catch (e) {
          failed = true;
          abort.abort();
          throw e;
        }
      }),
    );
    if (results.some((r) => r.status === "rejected"))
      throw Error("部分素材读取失败，请检查网络和存储空间。未创建副本。");
    const project = projectFromCanvas(title, graph, files, window.innerWidth, window.innerHeight);
    const previous = useCanvasStore.getState().projectId;
    useProjectLibraryStore.getState().importProject(project);
    if (useCanvasStore.getState().projectId === previous)
      throw Error("无法保存副本，请检查浏览器存储空间。");
  } catch (error) {
    await Promise.all(
      [...files.values()].map((file) => storage.removeMedia(file.id).catch(() => undefined)),
    );
    throw error;
  }
}

export async function createPublicWorkflowCopy(title: string, graph: VideoWorkflow) {
  const [{ useProjectLibraryStore }, { useCanvasStore }] = await Promise.all([
    import("../state/project-library-store"),
    import("../state/canvas-store"),
  ]);
  const project = newWorkflowProject(title, graph, window.innerWidth, window.innerHeight);
  const previous = useCanvasStore.getState().projectId;
  useProjectLibraryStore.getState().importProject(project);
  if (useCanvasStore.getState().projectId === previous)
    throw new Error("无法保存副本，请检查浏览器存储空间。");
}
