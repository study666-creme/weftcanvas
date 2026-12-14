import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ViewportPortal,
  type ReactFlowInstance,
} from "@xyflow/react";
import { Copy, LoaderCircle } from "lucide-react";
import type { PublicCanvas } from "@weftcanvas/contracts";
import { canvasAssetUrl } from "../../lib/api-client";
import { stepName } from "../../lib/video-workflow";
import { prefersInstantMotion } from "../../lib/motion-preference";
import { getGroupBounds } from "../../lib/node-groups";
import { MAX_CANVAS_ZOOM } from "../../lib/canvas-viewport";
import { useUiPreferencesStore } from "../../state/ui-preferences-store";
import { ZoomControl } from "../zoom-control";
import { CanvasMiniMap } from "../canvas-mini-map";
import { CanvasEdgePath } from "../canvas-edge-path";
import { CanvasEdgeRuntimeContext } from "../canvas-node-runtime-context";
import { CanvasZoomDotGrid } from "../canvas-background";
import { CanvasStarfield } from "../canvas-starfield";
import { CanvasWaterSurface } from "../canvas-water-surface";
import { ShareLink } from "../share-link";
import { SharedCanvasNode, type SharedNode } from "./shared-canvas-node";
import { SharedMediaPreview } from "./shared-media-preview";
import { SharedNodePrompt } from "./shared-node-prompt";
import "../../xyflow-base.css";
import "../../workbench-styles.css";
import "../../shared-canvas.css";

const nodeTypes = { weftcanvas: SharedCanvasNode };
const edgeTypes = { weftcanvas: CanvasEdgePath };
const fit = { maxZoom: 1.05, padding: 0.18 };
const empty = new Set<string>();

// On a short landscape screen, leave the right column to the prompt. On
// taller screens the prompt follows the selected node, as in the editor.
const compactLandscape = () =>
  window.matchMedia("(min-width: 620px) and (max-height: 680px)").matches;

function frames(graph: PublicCanvas) {
  const lookup = new Map(graph.nodes.map((n) => [n.id, n]));
  return graph.groups.map((group, i) => {
    const bounds = getGroupBounds(group, graph.nodes, lookup) ?? group.frame;
    if (!bounds) return null;
    const style = {
      left: bounds.x,
      top: bounds.y,
      width: bounds.width,
      height: bounds.height,
      "--wc-group-color": group.color,
    } as CSSProperties;
    return (
      <section className="wc-group-frame" data-wc-group-frame={"g" + i} style={style} key={i}>
        <header className="wc-group-frame-header nodrag nowheel">
          <span>{group.name}</span>
          <small>{group.nodeIds.length}</small>
        </header>
      </section>
    );
  });
}

type Props = {
  graph: PublicCanvas;
  videoId: string;
  title: string;
  author: string;
  poster?: string;
  shareUrl: string;
  busy: boolean;
  onBusy: (v: boolean) => void;
  onEnter: () => void;
};

export default function SharedCanvas({
  graph,
  videoId,
  title,
  author,
  poster,
  shareUrl,
  busy,
  onBusy,
  onEnter,
}: Props) {
  const canvas = useRef<ReactFlowInstance<SharedNode> | null>(null);
  const root = useRef<HTMLElement>(null);
  const [active, select] = useState<string | null>(null);
  const [enlarged, enlarge] = useState(false);
  const [previewAt, setPreviewAt] = useState<number | null>(null);
  const focusTimer = useRef(0);
  const cancelFocus = () => window.clearTimeout(focusTimer.current);
  useEffect(() => () => window.clearTimeout(focusTimer.current), []);
  const [progress, report] = useState(0);
  const [failure, setFailure] = useState("");
  const [miniMap, toggleMap] = useState(false);
  const background = useUiPreferencesStore((s) => s.canvasBackgroundStyle);
  const light = document.documentElement.dataset.theme === "light";
  const groups = useMemo(() => frames(graph), [graph]);
  const graphNodes = useMemo<SharedNode[]>(() => {
    const assets = new Map(graph.assets.map((a) => [a.key, a]));
    return graph.nodes.map((item) => {
      const asset = item.asset ? assets.get(item.asset) : undefined;
      const url = asset ? canvasAssetUrl(videoId, graph.revision, asset.key) : undefined;
      return {
        id: item.id,
        type: "weftcanvas",
        position: item.position,
        width: item.width,
        height: item.height,
        draggable: false,
        connectable: false,
        deletable: false,
        selectable: false,
        ariaLabel: item.title || stepName[item.kind],
        ariaRole: "button",
        data: {
          item,
          asset,
          url,
          poster:
            item.id === graph.result
              ? poster
              : asset?.hasPoster
                ? url + "?variant=poster"
                : undefined,
        },
      };
    });
  }, [graph, videoId, poster]);
  const nodes = useMemo(
    () => graphNodes.map((n) => (n.id === active ? { ...n, selected: true } : n)),
    [graphNodes, active],
  );
  const index = nodes.findIndex((n) => n.id === active);
  const chosen = nodes[index];
  const byId = useMemo(() => new Map(graphNodes.map((n) => [n.id, n])), [graphNodes]);
  const edges = useMemo(
    () =>
      graph.edges.map((e, i) => ({
        ...e,
        type: "weftcanvas",
        id: "e" + i,
        selectable: false,
        deletable: false,
        focusable: false,
      })),
    [graph],
  );
  const links = useMemo(() => {
    const incoming = edges.filter((e) => e.target === active);
    const outgoing = edges.filter((e) => e.source === active);
    const ids = Array.from(
      new Set([...(chosen?.data.item.references ?? []), ...incoming.map((e) => e.source)]),
    );
    return {
      inputs: ids.flatMap((id) => byId.get(id) ?? []),
      outputs: outgoing.flatMap((e) => byId.get(e.target) ?? []),
      runtime: {
        endpointEnergyEdgeIds: new Set([...incoming, ...outgoing].map((e) => e.id)),
        ambientEnergyEdgeIds: empty,
      },
    };
  }, [active, byId, chosen, edges]);
  const focusNode = (id: string) => {
    const item = byId.get(id)?.data.item;
    if (!item) return;
    const w = window.innerWidth,
      h = window.innerHeight;
    const side = compactLandscape();
    const availableWidth = side ? w - Math.min(580, Math.max(300, w * 0.47)) - 16 : w;
    const gutter = w <= 720 ? 60 : 80;
    const promptHeight = side ? 0 : 160 + (w <= 510 ? h * 0.18 : Math.min(132, h * 0.16));
    const maxH = Math.max(64, h - gutter * 2 - promptHeight - 32);
    const zoom = Math.max(
      0.015,
      Math.min(1.15, (availableWidth - 52) / item.width, maxH / item.height),
    );
    const middle = side
      ? h / 2 + 8
      : Math.min(
          h - gutter - promptHeight - 14 - (item.height * zoom) / 2,
          Math.max(gutter + 18 + (item.height * zoom) / 2, h * 0.31),
        );
    void canvas.current?.setViewport(
      {
        x: availableWidth / 2 - (item.position.x + item.width / 2) * zoom,
        y: middle - (item.position.y + item.height / 2) * zoom,
        zoom,
      },
      { duration: prefersInstantMotion() ? 0 : 220 },
    );
  };
  const inspect = (id: string | null, center = false) => {
    cancelFocus();
    select(id);
    enlarge(false);
    setPreviewAt(null);
    if (id && center) focusNode(id);
  };
  const needsFocus = () => compactLandscape() || (canvas.current?.getZoom() ?? 1) < 0.62;
  useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !active || previewAt !== null) return;
      event.preventDefault();
      window.clearTimeout(focusTimer.current);
      if (enlarged) enlarge(false);
      else select(null);
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [active, previewAt, enlarged]);

  const copy = async () => {
    if (busy) return;
    onBusy(true);
    report(0);
    setFailure("");
    try {
      const { copyPublicCanvas } = await import("../../lib/workflow-project");
      await copyPublicCanvas(videoId, title, graph, report);
      onEnter();
    } catch (error) {
      setFailure(
        error instanceof Error && error.name === "Error" ? error.message : "复刻失败，请稍后重试",
      );
    } finally {
      onBusy(false);
    }
  };
  const preview = (id: string) => {
    cancelFocus();
    let time = 0;
    root.current
      ?.querySelectorAll<HTMLMediaElement>(".react-flow__node video,.react-flow__node audio")
      .forEach((media) => {
        if (media.closest(".react-flow__node")?.getAttribute("data-id") === id && !media.ended)
          time = media.currentTime;
        media.pause();
      });
    setPreviewAt(time);
  };

  return (
    <section
      className="wc-original wc-workspace"
      aria-label="只读创作画布"
      ref={root}
      onPointerDownCapture={cancelFocus}
      onWheelCapture={cancelFocus}
      onKeyDownCapture={cancelFocus}
      onPlayCapture={(event) => {
        root.current?.querySelectorAll<HTMLMediaElement>("video,audio").forEach((m) => {
          if (m !== event.target && !m.paused) m.pause();
        });
        const id = (event.target as Element).closest(".react-flow__node")?.getAttribute("data-id");
        if (id && (id !== active || needsFocus())) inspect(id, needsFocus());
      }}
    >
      <div className="wc-original-map wc-flow-shell" data-canvas-background={background}>
        <CanvasEdgeRuntimeContext.Provider value={links.runtime}>
          <ReactFlow<SharedNode>
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={fit}
            minZoom={0.01}
            maxZoom={MAX_CANVAS_ZOOM}
            onInit={(instance) => {
              canvas.current = instance;
            }}
            onNodeClick={(e, n) => {
              if ((e.target as Element).closest("button,input")) return;
              inspect(n.id);
              // Details appear immediately. Keep the hit target still until a
              // possible second press; another gesture cancels the camera move.
              if (needsFocus() && e.detail <= 1)
                focusTimer.current = window.setTimeout(() => focusNode(n.id), 320);
            }}
            onNodeDoubleClick={(e, n) => {
              if ((e.target as Element).closest("button,input")) return;
              inspect(n.id);
              if (n.data.url) preview(n.id);
              else enlarge(true);
            }}
            onPaneClick={() => inspect(null)}
            onMoveStart={() => root.current?.classList.add("is-viewport-moving")}
            onMoveEnd={() => root.current?.classList.remove("is-viewport-moving")}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              const el = event.target as Element;
              if (!el.classList.contains("react-flow__node")) return;
              const id = el.getAttribute("data-id");
              if (id) {
                event.preventDefault();
                inspect(id, true);
              }
            }}
            nodesDraggable={false}
            nodesConnectable={false}
            elementsSelectable={false}
            edgesReconnectable={false}
            deleteKeyCode={null}
            selectionKeyCode={null}
            disableKeyboardA11y
            zoomOnDoubleClick={false}
            panOnDrag
            paneClickDistance={4}
            noPanClassName="nodrag"
            noWheelClassName="wc-node-prompt-composer"
            zoomOnScroll
            zoomOnPinch
            preventScrolling
            proOptions={{ hideAttribution: true }}
          >
            {background === "zoom-dots" ? (
              <CanvasZoomDotGrid />
            ) : background === "starfield" ? (
              <CanvasStarfield />
            ) : background === "water" ? (
              <CanvasWaterSurface />
            ) : background === "layered-grid" ? (
              <>
                <Background
                  id="canvas-dot-field"
                  variant={BackgroundVariant.Lines}
                  gap={light ? 32 : 30}
                  size={1}
                  color={light ? "#c7ccc7" : "#252826"}
                />
                <Background
                  id="canvas-dot-depth"
                  variant={BackgroundVariant.Dots}
                  gap={light ? 128 : 120}
                  size={light ? 1.3 : 1.45}
                  color={light ? "#a9b0aa" : "#343a36"}
                />
              </>
            ) : null}
            <ViewportPortal>{groups}</ViewportPortal>
            <CanvasMiniMap open={miniMap} theme={light ? "light" : "dark"} />
            <ZoomControl miniMapOpen={miniMap} onToggleMiniMap={() => toggleMap((v) => !v)} />
            {chosen && (
              <SharedNodePrompt
                key={chosen.id}
                index={index}
                nodes={nodes}
                inputs={links.inputs}
                outputs={links.outputs}
                onInspect={(id) => inspect(id, true)}
                onClose={() => inspect(null)}
                onExpand={() => preview(chosen.id)}
                enlarged={enlarged}
                onEnlarge={enlarge}
              />
            )}
          </ReactFlow>
        </CanvasEdgeRuntimeContext.Provider>
        <div className="wc-original-fork">
          <ShareLink title={title} href={shareUrl} kind="画布" compact />
          <button
            className="wc-home-button is-primary"
            type="button"
            disabled={busy}
            onClick={() => void copy()}
            aria-label={busy ? "正在复刻" : "复刻到我的画布"}
          >
            {busy ? (
              <>
                <LoaderCircle className="is-spinning" />
                正在复刻 {progress}/{graph.assets.length}
              </>
            ) : (
              <>
                <Copy />
                <span>复刻到我的画布</span>
              </>
            )}
          </button>
          {failure && <p role="alert">{failure}</p>}
        </div>
        <div className="wc-original-top">
          <div>
            <strong>{author}</strong>
            <span>
              {nodes.length} 个节点 · {edges.length} 条连线 · {graph.groups.length} 个分组
            </span>
          </div>
          <select
            aria-label="定位节点"
            value={active ?? ""}
            onChange={(e) => inspect(e.target.value || null, true)}
          >
            <option value="">定位节点</option>
            {nodes.map(({ id, data: { item } }, i) => (
              <option key={id} value={id}>
                {i + 1} · {item.title || stepName[item.kind]}
              </option>
            ))}
          </select>
        </div>
      </div>
      {previewAt !== null && chosen?.data.url && chosen.data.asset && (
        <SharedMediaPreview
          url={chosen.data.url}
          title={chosen.data.item.title || stepName[chosen.data.item.kind]}
          poster={chosen.data.poster}
          kind={chosen.data.asset.kind}
          startAt={previewAt}
          onClose={() => setPreviewAt(null)}
        />
      )}
    </section>
  );
}
