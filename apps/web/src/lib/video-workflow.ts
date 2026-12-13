import {
  publicCanvasGraphSchema,
  type CanvasMedia,
  type CanvasGroup,
  type PublicCanvasGraph,
  publicVideoStepSchema,
  videoWorkflowSchema,
  type VideoWorkflow,
  type VideoStep,
  type CanvasNodeData,
} from "@weftcanvas/contracts";

type SourceGraph = {
  nodes: readonly { id: string; data: CanvasNodeData }[];
  edges: readonly { source: string; target: string }[];
};
export const stepName: Record<VideoStep["kind"], string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频",
  config: "配置",
  edit: "剪辑",
  other: "素材",
};
export function stepParameters(node: VideoStep) {
  const { ratio, resolution, duration } = node.settings;
  return [node.model, ratio, resolution, duration ? duration.replace(/s?$/, "s") : undefined]
    .filter(Boolean)
    .join(" · ");
}

function safeText(value: string, limit = 4000) {
  return value
    .replace(/(?:[a-z]+:\/\/|data:\w+\/|blob:|[A-Z]:\\)[^\s，。；]+/gi, "[链接已省略]")
    .replace(/(?:Bearer\s+|sk-|api[_-]?key\s*[=:]\s*|token\s*[=:]\s*)[\w./+-]{6,}/gi, "[已隐藏]")
    .slice(0, limit);
}

function projectStep(id: string, data: CanvasNodeData): VideoStep {
  const generation = data.generation;
  const parameters = generation.parameters;
  const settings: VideoStep["settings"] = {};
  const fields = {
    ratio: parameters.aspect_ratio ?? parameters.ratio ?? parameters.aspectRatio,
    resolution: parameters.resolution,
    duration: parameters.duration_seconds ?? parameters.seconds ?? parameters.duration,
  };
  for (const key of ["ratio", "resolution", "duration"] as const) {
    const value = fields[key];
    if (typeof value !== "string" && typeof value !== "number") continue;
    const parsed = publicVideoStepSchema.shape.settings.shape[key].safeParse(String(value));
    if (parsed.success) settings[key] = parsed.data;
  }
  const model = publicVideoStepSchema.shape.model.safeParse(generation.modelId);
  const kind = publicVideoStepSchema.shape.kind.safeParse(data.kind);
  return {
    id,
    kind: kind.success ? kind.data : "other",
    prompt: safeText(data.body),
    settings,
    ...(model.success &&
    model.data &&
    !/(?:custom|byok|sk-|token|secret|password)/i.test(model.data)
      ? { model: model.data }
      : {}),
    ...(data.kind === "config" && data.config ? { modality: data.config.modality } : {}),
  };
}

type GraphSource = {
  nodes: readonly {
    id: string;
    data: CanvasNodeData;
    position: { x: number; y: number };
    width?: number;
    height?: number;
  }[];
  edges: SourceGraph["edges"];
  groups: readonly CanvasGroup[];
};

export function extractPublicCanvas(source: GraphSource, resultId: string, mediaId: string) {
  if (source.nodes.find((node) => node.id === resultId)?.data.media?.id !== mediaId) return null;
  const ids = new Map(source.nodes.map(({ id }, index) => [id, "n" + index]));
  const files = new Map<string, CanvasMedia>();
  const keys = new Map<string, string>();
  const referenceNodes = new Map<string, string>();
  for (const { id, data } of source.nodes) {
    if (data.media) {
      const file = data.media;
      if (!keys.has(file.id)) {
        const key = "a" + files.size;
        files.set(key, file);
        keys.set(file.id, key);
      }
      referenceNodes.set(file.id, ids.get(id)!);
      if (file.serverId) referenceNodes.set(file.serverId, ids.get(id)!);
    }
  }
  const graph = publicCanvasGraphSchema.safeParse({
    version: 2,
    result: ids.get(resultId),
    nodes: source.nodes.map((node) => {
      const { data, id } = node;
      const gen = data.generation;
      const purposes = Object.fromEntries(
        Object.entries(gen.referenceImagePurposes ?? {}).flatMap(([key, value]) => {
          const ref = referenceNodes.get(key);
          return ref && ref !== ids.get(id) ? [[ref, value]] : [];
        }),
      );
      return {
        ...projectStep(ids.get(id)!, data),
        title: safeText(data.title ?? "", 120),
        prompt: safeText(data.body, 16000),
        position: node.position,
        width: node.width ?? 308,
        height: node.height ?? 176,
        accent: data.accent,
        asset: data.media ? keys.get(data.media.id) : undefined,
        stylize: typeof gen.parameters.stylize === "number" ? gen.parameters.stylize : undefined,
        referenceMode: gen.referenceMode ?? "auto",
        references: gen.referenceNodeIds.flatMap((key) => ids.get(key) ?? []),
        purposes,
      };
    }),
    edges: source.edges.map(({ source, target }) => ({
      source: ids.get(source),
      target: ids.get(target),
    })),
    groups: source.groups.map((group) => ({
      name: safeText(group.name, 32),
      color: group.color,
      nodeIds: group.nodeIds.map((id) => ids.get(id)),
      frame: group.frame ?? null,
    })),
  });
  if (!graph.success || files.size > 128) return null;
  return { graph: graph.data, files };
}

// Older readers may still render the steps. Derive them only from the text
// reviewed for this publication, never from unedited project data.
export function legacyFromCanvas(graph: PublicCanvasGraph): VideoWorkflow | null {
  const used = new Set([graph.result]);
  for (const id of used)
    for (const edge of graph.edges) if (edge.target === id) used.add(edge.source);
  const result = videoWorkflowSchema.safeParse({
    version: 1,
    result: graph.result,
    nodes: graph.nodes
      .filter((node) => used.has(node.id))
      .map(({ id, kind, prompt, modality, model, settings }) => ({
        id,
        kind,
        prompt: prompt.slice(0, 4000),
        modality,
        model,
        settings,
      })),
    edges: graph.edges.filter((edge) => used.has(edge.target)),
  });
  return result.success ? result.data : null;
}

// Build from a positive list of fields. Neither raw project data nor any media
// locations ever cross the public boundary. The creator reviews this exact graph.
export function extractVideoWorkflow(
  { nodes, edges }: SourceGraph,
  resultId: string,
): VideoWorkflow | null {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  if (byId.get(resultId)?.data.kind !== "video") return null;
  const incoming = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!byId.has(edge.source)) continue;
    const inputs = incoming.get(edge.target) ?? new Set<string>();
    inputs.add(edge.source);
    incoming.set(edge.target, inputs);
  }
  const selected = new Set([resultId]);
  for (const id of selected) {
    for (const source of incoming.get(id) ?? []) {
      selected.add(source);
      if (selected.size > 64) return null;
    }
  }
  const ordered = [...selected].reverse();
  const keys = new Map(ordered.map((id, index) => [id, "n" + index]));
  const graph = videoWorkflowSchema.safeParse({
    version: 1,
    result: keys.get(resultId),
    nodes: ordered.map((id) => projectStep(keys.get(id)!, byId.get(id)!.data)),
    edges: ordered.flatMap((id) =>
      [...(incoming.get(id) ?? [])].map((source) => ({
        source: keys.get(source),
        target: keys.get(id),
      })),
    ),
  });
  return graph.success ? graph.data : null;
}

/** The validated graph is acyclic. Place each step after its deepest input,
 * centring parallel inputs on the result. Never expose private project coordinates. */
export function workflowLayout(graph: VideoWorkflow, dx = 300, dy = 205) {
  const columns = new Map<string, number>();
  function depth(id: string): number {
    if (!columns.has(id)) {
      const inputs = graph.edges.filter((edge) => edge.target === id);
      columns.set(id, Math.max(0, ...inputs.map((edge) => depth(edge.source) + 1)));
    }
    return columns.get(id)!;
  }
  const groups = new Map<number, VideoStep[]>();
  for (const node of graph.nodes) {
    const column = depth(node.id);
    const group = groups.get(column) ?? [];
    group.push(node);
    groups.set(column, group);
  }
  const rows = Math.max(...[...groups.values()].map((group) => group.length));
  return [...groups]
    .sort(([a], [b]) => a - b)
    .flatMap(([column, group]) =>
      group.map((step, index) => ({
        step,
        position: { x: column * dx, y: (index + (rows - group.length) / 2) * dy },
      })),
    );
}
