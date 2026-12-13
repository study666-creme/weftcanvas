import { useMemo, useRef, useState } from "react";
import {
  Background,
  Handle,
  Panel,
  Position,
  ReactFlow,
  useReactFlow,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import "../../xyflow-base.css";
import {
  ArrowUpRight,
  Clapperboard,
  FileText,
  Image as ImageIcon,
  Maximize,
  Minus,
  Music,
  Plus,
  ScanLine,
  SlidersHorizontal,
  Video,
  Workflow,
} from "lucide-react";
import type { VideoStep, VideoWorkflow } from "@weftcanvas/contracts";
import { stepName, stepParameters, workflowLayout } from "../../lib/video-workflow";
import { prefersInstantMotion } from "../../lib/motion-preference";
import type { GalleryActions } from "./home-inspiration";

type StepNode = Node<
  { step: VideoStep; poster?: string; active: boolean; result: boolean; index: number },
  "stage"
>;
const icons = {
  text: FileText,
  image: ImageIcon,
  video: Video,
  audio: Music,
  edit: Clapperboard,
  config: SlidersHorizontal,
  other: ScanLine,
};

function StageNode({ data: { step, result, poster, active, index } }: NodeProps<StepNode>) {
  const Icon = icons[step.kind];
  return (
    <div className={"wc-stage-node" + (active ? " is-selected" : "")}>
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <div>
        <Icon />
        <strong>{result ? "成片" : stepName[step.kind]}</strong>
        <span>{String(index + 1).padStart(2, "0")}</span>
      </div>
      {poster ? (
        <img src={poster} alt="成片封面" />
      ) : (
        <p>{step.prompt || stepParameters(step) || "未分享素材"}</p>
      )}
      {!result && <Handle type="source" position={Position.Right} isConnectable={false} />}
    </div>
  );
}
const nodeTypes = { stage: StageNode };
const fitOptions = { maxZoom: 1.15, padding: 0.14 };
export function CanvasControls() {
  const flow = useReactFlow();
  const duration = prefersInstantMotion() ? 0 : 170;
  return (
    <Panel position="bottom-left" className="wc-stage-controls">
      <button title="缩小" type="button" onClick={() => void flow.zoomOut({ duration })}>
        <Minus />
      </button>
      <button
        title="适应窗口"
        type="button"
        onClick={() => void flow.fitView({ ...fitOptions, duration })}
      >
        <Maximize />
      </button>
      <button title="放大" type="button" onClick={() => void flow.zoomIn({ duration })}>
        <Plus />
      </button>
    </Panel>
  );
}

export default function WorkflowCanvas({
  graph,
  poster,
  title,
  onEnter,
  onFill,
}: GalleryActions & { graph: VideoWorkflow; poster?: string; title: string }) {
  const [active, setActive] = useState(graph.result);
  const canvas = useRef<ReactFlowInstance<StepNode> | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const layout = useMemo(() => workflowLayout(graph), [graph]);
  const nodes = useMemo<StepNode[]>(
    () =>
      layout.map(({ step, position }, index) => ({
        id: step.id,
        type: "stage",
        position,
        ariaLabel: "查看" + stepName[step.kind] + "节点 " + (index + 1),
        data: {
          step,
          result: step.id === graph.result,
          poster: step.id === graph.result ? poster : undefined,
          active: step.id === active,
          index,
        },
      })),
    [active, layout, poster, graph.result],
  );
  const edges = useMemo(
    () =>
      graph.edges.map((edge) => ({
        ...edge,
        id: edge.source + "-" + edge.target,
        type: "default",
        selectable: false,
        className: edge.target === active || edge.source === active ? "is-relevant" : undefined,
      })),
    [graph, active],
  );
  const inspect = (id: string, center = false) => {
    setActive(id);
    panel.current?.scrollTo({ top: 0 });
    if (!center || !canvas.current) return;
    const node = canvas.current.getNode(id);
    if (!node) return;
    const { x, y } = node.position;
    void canvas.current.setCenter(x + 111, y + 74, {
      zoom: Math.min(1.4, Math.max(0.95, canvas.current.getZoom())),
      duration: prefersInstantMotion() ? 0 : 240,
    });
  };
  const current = nodes.find((n) => n.id === active)!.data;
  const { step } = current;
  const create = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { createPublicWorkflowCopy } = await import("../../lib/workflow-project");
      await createPublicWorkflowCopy(title, graph);
      onEnter();
    } catch {
      setError("创建副本失败，请检查可用存储空间后重试。");
      setBusy(false);
    }
  };
  return (
    <>
      <div className="wc-stage-map">
        <ReactFlow<StepNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={fitOptions}
          minZoom={0.04}
          maxZoom={2.25}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          deleteKeyCode={null}
          onInit={(instance) => {
            canvas.current = instance;
          }}
          onNodeClick={(_, node) => inspect(node.id)}
          panOnDrag
          zoomOnDoubleClick={false}
          onNodeDoubleClick={(_, node) => inspect(node.id, true)}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={22} size={1.2} color="var(--home-line-strong)" />
          <CanvasControls />
        </ReactFlow>
      </div>
      <aside className="wc-screen-info">
        <div className="wc-screen-description" ref={panel}>
          <small>{title}</small>
          <h2>
            步骤 {current.index + 1} · {current.result ? "成片" : stepName[step.kind]}
          </h2>
          <nav aria-label="流程节点" className="wc-step-list">
            {nodes.map(({ data, id }) => (
              <button
                type="button"
                key={id}
                aria-pressed={active === id}
                onClick={() => inspect(id, true)}
              >
                {data.index + 1} {data.result ? "成片" : stepName[data.step.kind]}
              </button>
            ))}
          </nav>
          {stepParameters(step) && (
            <>
              <h3>模型与参数</h3>
              <p>{stepParameters(step)}</p>
            </>
          )}
          <h3>{step.kind === "text" ? "文本" : "提示词"}</h3>
          <p>{step.prompt || "这个步骤没有附带文字。"}</p>
        </div>
        <div className="wc-screen-actions">
          {error && <p role="alert">{error}</p>}
          <p>副本只包含这些节点、连线和公开参数，需自行补充素材，生成前可调整模型。</p>
          <button
            type="button"
            className="wc-home-button is-primary"
            disabled={busy}
            onClick={() => void create()}
          >
            <Workflow />
            {busy ? "正在创建…" : "用此流程新建画布"}
          </button>
          {step.prompt && (
            <button
              type="button"
              disabled={busy}
              className="wc-home-button"
              onClick={() =>
                onFill(
                  step.prompt,
                  step.kind === "video" || step.kind === "audio" ? step.kind : "image",
                )
              }
            >
              用这段文字创作
              <ArrowUpRight />
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
