import { describe, expect, it } from "vitest";
import {
  canvasProjectSchema,
  publishVideoSchema,
  updateVideoPosterSchema,
  videoWorkflowSchema,
} from "@weftcanvas/contracts";
import { createCanvasNode } from "./node-factory";
import {
  extractPublicCanvas,
  legacyFromCanvas,
  extractVideoWorkflow,
  workflowLayout,
} from "./video-workflow";
import { newWorkflowProject } from "./workflow-project";

function source() {
  const draft = createCanvasNode(
    "text",
    { x: 888, y: 666 },
    { body: "夜幕降临 https://private.example/test?token=private" },
  );
  const image = createCanvasNode("image", { x: 0, y: 0 }, { body: "雨后的街道" });
  const video = createCanvasNode("video", { x: 0, y: 0 }, { body: "镜头前推" });
  const other = createCanvasNode("text", { x: 0, y: 0 }, { body: "PRIVATE unrelated work" });
  image.data.generation.modelId = "custom:personal";
  video.data.generation.modelId = "video-v2";
  video.data.generation.parameters = {
    aspect_ratio: "16:9",
    duration: 6,
    resolution: "720p",
    internal: "private parameter",
  };
  const edges = [
    { source: draft.id, target: image.id },
    { source: image.id, target: video.id },
    { source: draft.id, target: video.id },
    { source: video.id, target: other.id },
  ];
  return { nodes: [draft, image, video, other], edges, video, draft, other };
}

describe("sharing a finished video", () => {
  it("allows only a single bounded JPEG in a cover update", () => {
    const poster = "data:image/jpeg;base64,AAAA";
    expect(updateVideoPosterSchema.safeParse({ poster }).success).toBe(true);
    for (const body of [
      {},
      { poster: "https://example.org/poster.jpg" },
      { poster: "data:image/png;base64,AAAA" },
      { poster: poster + "A".repeat(200000) },
      { poster, mediaId: "other" },
      { poster, canvas: {} },
    ])
      expect(updateVideoPosterSchema.safeParse(body).success).toBe(false);
  });
  it("keeps full layout and detached branches on explicit canvas sharing, excluding private locators and job data", () => {
    const s = source();
    s.video.data.media = {
      id: "local-film",
      serverId: "private-id",
      name: "my private title",
      size: 8,
      mimeType: "video/mp4",
      width: 64,
      height: 48,
      durationMs: 3000,
      source: "local",
    };
    s.video.data.generation.jobId = "private";
    s.video.data.generation.parameters.stylize = 300;
    s.other.data.body = "其他分支";
    const input = {
      ...s,
      edges: s.edges.slice(0, 3),
      groups: [
        {
          id: "private-group",
          name: "旅行",
          color: "#88bbcc",
          nodeIds: [s.video.id, s.draft.id],
          frame: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    };
    const { graph, files } = extractPublicCanvas(input, s.video.id, "local-film")!;
    expect(files.size).toBe(1);
    expect(graph.nodes).toHaveLength(4);
    expect(graph.groups[0]?.nodeIds).toEqual(["n2", "n0"]);
    expect(graph.nodes[0]?.position).toEqual(s.draft.position);
    expect(graph.nodes[2]?.stylize).toBe(300);
    expect(JSON.stringify(graph)).not.toMatch(/private|personal|https:|serverId|local-film/i);
    expect(legacyFromCanvas(graph)?.nodes).toHaveLength(3);
    expect(extractPublicCanvas(input, s.video.id, "wrong")).toBeNull();
    const mediaId = "22222222-2222-4222-8222-222222222222";
    const valid = { title: "旅行", mediaId, canvas: { graph, bindings: [{ key: "a0", mediaId }] } };
    expect(publishVideoSchema.safeParse(valid).success).toBe(true);
    for (const invalid of [
      { ...graph, groups: [{ ...graph.groups[0], nodeIds: ["n7"] }] },
      { ...graph, edges: [{ source: "n2", target: "n100" }] },
      { ...graph, nodes: [...graph.nodes, graph.nodes[0]] },
      { ...graph, nodes: graph.nodes.map((n) => ({ ...n, mediaId })) },
      {
        ...graph,
        nodes: graph.nodes.map((n) => ({ ...n, prompt: "https://private.example/file" })),
      },
    ])
      expect(
        publishVideoSchema.safeParse({ ...valid, canvas: { ...valid.canvas, graph: invalid } })
          .success,
      ).toBe(false);
    expect(
      publishVideoSchema.safeParse({
        ...valid,
        canvas: {
          graph,
          bindings: [
            { key: "a0", mediaId },
            { key: "a1", mediaId },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it("projects only the upstream graph, never the source project or personal settings", () => {
    const original = source();
    const workflow = extractVideoWorkflow(original, original.video.id)!;
    expect(workflow.nodes).toHaveLength(3);
    expect(workflow.edges).toHaveLength(3);
    expect(JSON.stringify(workflow)).not.toMatch(/private|personal|https:|position|serverId/i);
    expect(JSON.stringify(workflow)).not.toContain(original.video.id);
    expect(workflow.nodes.find((s) => s.id === workflow.result)).toMatchObject({
      kind: "video",
      model: "video-v2",
      settings: { ratio: "16:9", duration: "6", resolution: "720p" },
    });
    expect(original.draft.data.body).toContain("private.example");
    const layout = workflowLayout(workflow);
    expect(layout.map((n) => n.step.kind)).toEqual(["text", "image", "video"]);
    for (const edge of workflow.edges) {
      const x = (id: string) => layout.find((n) => n.step.id === id)!.position.x;
      expect(x(edge.source)).toBeLessThan(x(edge.target));
    }
  });
  it("leaves cycles and unconnected branches out of the publication format", () => {
    const s = source();
    const workflow = extractVideoWorkflow(s, s.video.id)!;
    const extra = { id: "n55", kind: "text", settings: {}, prompt: "unrelated" };
    expect(
      videoWorkflowSchema.safeParse({ ...workflow, nodes: [...workflow.nodes, extra] }).success,
    ).toBe(false);
    expect(
      videoWorkflowSchema.safeParse({ ...workflow, nodes: [...workflow.nodes, workflow.nodes[0]] })
        .success,
    ).toBe(false);
    s.edges.push({ source: s.video.id, target: s.draft.id });
    expect(extractVideoWorkflow(s, s.video.id)).toBeNull();
    expect(extractVideoWorkflow(s, s.other.id)).toBeNull();
  });
  it("shares only the film by default and rejects extra fields including raw references", () => {
    const s = source();
    const graph = extractVideoWorkflow(s, s.video.id)!;
    const publication = { title: "雨夜", mediaId: "f383281d-1541-4846-b013-2e1d5fdf66eb" };
    expect(publishVideoSchema.parse(publication).workflow).toBeNull();
    expect(publishVideoSchema.safeParse({ ...publication, ownerId: "forged" }).success).toBe(false);
    expect(
      publishVideoSchema.safeParse({ ...publication, poster: "https://example.test/cover.jpg" })
        .success,
    ).toBe(false);
    expect(
      publishVideoSchema.safeParse({
        ...publication,
        mediaId: "------------------------------------",
      }).success,
    ).toBe(false);
    expect(
      videoWorkflowSchema.safeParse({
        ...graph,
        nodes: graph.nodes.map((n) => ({ ...n, clientSecret: "x" })),
      }).success,
    ).toBe(false);
    expect(
      videoWorkflowSchema.safeParse({
        ...graph,
        nodes: graph.nodes.map((n) => ({ ...n, settings: { url: "private" } })),
      }).success,
    ).toBe(false);
  });
  it("creates an independent runnable draft without inheriting outputs or starting any job", () => {
    const s = source();
    const workflow = extractVideoWorkflow(s, s.video.id)!;
    const copy = newWorkflowProject("风景", workflow, 1340, 760);
    const again = newWorkflowProject("风景", workflow, 1340, 760);
    expect(again.id).not.toBe(copy.id);
    expect(canvasProjectSchema.parse(copy).nodes).toHaveLength(3);
    expect(copy.edges).toHaveLength(3);
    expect(copy.nodes.every((n) => n.data.media === null && n.data.status === "idle")).toBe(true);
    expect(
      copy.nodes.find((n) => n.data.kind === "video")?.data.generation.parameters,
    ).toMatchObject({ seconds: 6, resolution: "720p", aspect_ratio: "16:9" });
    for (const edge of copy.edges) {
      expect(copy.nodes.some((n) => n.id === edge.source)).toBe(true);
      expect(copy.nodes.some((n) => n.id === edge.target)).toBe(true);
    }
    expect(copy.nodes.some((n) => again.nodes.some((a) => a.id === n.id))).toBe(false);
  });
});
