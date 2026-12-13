import {
  BaseEdge,
  getBezierPath,
  getSmoothStepPath,
  Position,
  type ConnectionLineComponentProps,
  type EdgeProps,
} from "@xyflow/react";
import { memo, useContext, useLayoutEffect, useRef, useSyncExternalStore } from "react";

import { useUiPreferencesStore } from "../state/ui-preferences-store";
import { bodyDropPort, edgeBounds } from "../lib/canvas-live-edges";
import { getAppearanceOption } from "../lib/appearance-registry";
import "../lib/builtin-appearance";
import type { WeftcanvasEdge } from "../types";
import {
  CanvasEdgeRuntimeContext,
  type CanvasEdgeRuntimeContextValue,
} from "./canvas-node-runtime-context";

type EdgePathInput = {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
};

type EdgePathGeometry = {
  path: string;
  focusX: number;
  focusY: number;
};

// The public canvas renders the same curves and selected paths without
// dispatching pointer interaction to the editor's active project.
type CanvasEdgeProps = EdgeProps<WeftcanvasEdge> & { onSelectEdge?: (id: string) => void };
export const CanvasEdgePath = memo(function CanvasEdgePath(props: CanvasEdgeProps) {
  const { ambientEnergyEdgeIds, endpointEnergyEdgeIds, live } =
    useContext(CanvasEdgeRuntimeContext);
  const active = Boolean(props.selected || endpointEnergyEdgeIds.has(props.id));
  // Selection invalidates the index, not the path geometry of every other
  // edge on the board. Keep the actual SVG behind a shallow prop boundary.
  return (
    <EdgeInk
      {...props}
      live={live}
      energyActive={active}
      energyAmbient={!active && ambientEnergyEdgeIds.has(props.id)}
    />
  );
});

const EdgeInk = memo(function EdgeInk({
  live,
  energyActive,
  energyAmbient,
  source,
  target,
  onSelectEdge,
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  interactionWidth,
}: CanvasEdgeProps & {
  live: CanvasEdgeRuntimeContextValue["live"];
  energyActive: boolean;
  energyAmbient: boolean;
}) {
  const edgePathStyle = useUiPreferencesStore((state) => state.edgePathStyle);
  const edgeFlowStyle = useUiPreferencesStore((state) => state.edgeFlowStyle);
  const group = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const node = group.current;
    if (!live || !node) return;
    // The effect layer is suspended during node drags; move only the stroke
    // and hit area. No layout reads, per-pointer store writes or React work.
    const line = node.querySelector(".react-flow__edge-path");
    const hit = node.querySelector(".react-flow__edge-interaction");
    // XYFlow owns one SVG per edge. Hide the empty SVG as well as its paths;
    // retain the edge and geometry so returning to it requires no remount.
    const shell = node.ownerSVGElement?.parentElement?.classList.contains("react-flow__edges")
      ? node.ownerSVGElement
      : node;
    let visible = !shell.hasAttribute("data-wc-edge-absent");
    const curvature = getAppearanceOption("edgePathStyle", edgePathStyle)?.pathCurvature ?? 0.42;
    return live.register({
      source,
      target,
      bounds: edgeBounds(sourceX, sourceY, targetX, targetY, curvature),
      setVisible(next) {
        if (visible === next) return;
        visible = next;
        shell.toggleAttribute("data-wc-edge-absent", !visible);
      },
      paint(from, to) {
        const { path } = getWeftcanvasEdgePath(
          {
            sourceX: sourceX + from.x,
            sourceY: sourceY + from.y,
            targetX: targetX + to.x,
            targetY: targetY + to.y,
            sourcePosition,
            targetPosition,
          },
          edgePathStyle,
        );
        line?.setAttribute("d", path);
        hit?.setAttribute("d", path);
      },
    });
  }, [
    live,
    source,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    edgePathStyle,
  ]);
  const energyVisible = energyActive || energyAmbient;
  const pathInput = {
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
  };
  const { path, focusX, focusY } = getWeftcanvasEdgePath(pathInput, edgePathStyle);
  const reversePath =
    energyVisible && edgeFlowStyle === "stardust"
      ? getWeftcanvasEdgePath(reversePathInput(pathInput), edgePathStyle).path
      : path;

  return (
    <g
      ref={group}
      className={`wc-edge-renderer ${geometryClass(edgePathStyle)}`}
      data-edge-path-style={edgePathStyle}
      data-edge-flow-style={edgeFlowStyle}
      data-edge-energy-active={energyActive ? "true" : "false"}
      data-edge-energy-ambient={energyAmbient ? "true" : "false"}
      onPointerDown={
        !onSelectEdge
          ? undefined
          : (event) => {
              event.stopPropagation();
              onSelectEdge(id);
            }
      }
      onClick={!onSelectEdge ? undefined : (event) => event.stopPropagation()}
    >
      <BaseEdge id={id} path={path} interactionWidth={interactionWidth ?? 28} />
      {energyVisible && edgeFlowStyle === "orbit" ? (
        <Comet path={path} ambient={energyAmbient} />
      ) : null}
      {energyVisible && edgeFlowStyle === "stream" ? (
        <g
          className={`wc-edge-effect wc-edge-effect--stream ${energyActive ? "is-active" : "is-ambient"}`}
        >
          <path className="wc-edge-aura" d={path} />
          {/* 浅色底上给白色流光垫一层墨色描边：保留原来的"白光"质感，
              只在白天把轮廓托出来，深色主题自动隐藏。 */}
          <path className="wc-edge-energy-rim" d={path} pathLength={156} />
          <path className="wc-edge-energy" d={path} pathLength={156} />
        </g>
      ) : null}
      {energyVisible && edgeFlowStyle === "dopamine" ? (
        <g
          className={`wc-edge-effect wc-edge-effect--dopamine ${energyActive ? "is-active" : "is-ambient"}`}
        >
          <path className="wc-edge-dopamine wc-edge-dopamine--rose" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--amber" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--coral" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--lime" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--teal" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--violet" d={path} pathLength={156} />
        </g>
      ) : null}
      {energyVisible && edgeFlowStyle === "stardust" ? (
        <StardustConvergence
          path={path}
          reversePath={reversePath}
          focusX={focusX}
          focusY={focusY}
          active={energyActive}
        />
      ) : null}
    </g>
  );
});

function Comet({ path, ambient }: { path: string; ambient?: boolean }) {
  return (
    <g className={`wc-edge-effect wc-edge-effect--comet ${ambient ? "is-ambient" : "is-active"}`}>
      <path className="wc-comet-tail" d={path} pathLength={100} />
      <path className="wc-comet-spark" d={path} pathLength={100} />
    </g>
  );
}

const emptySnap = () => null;
const noSubscription = () => () => {};

export const WeftcanvasConnectionLine = memo(function WeftcanvasConnectionLine({
  fromX,
  fromY,
  fromNode,
  fromHandle,
  toX,
  toY,
  fromPosition,
  toPosition,
  connectionStatus,
}: ConnectionLineComponentProps) {
  const { live } = useContext(CanvasEdgeRuntimeContext);
  const snap = useSyncExternalStore(
    live?.snap.subscribe ?? noSubscription,
    live?.snap.getState ?? emptySnap,
    emptySnap,
  );
  const edgePathStyle = useUiPreferencesStore((state) => state.edgePathStyle);
  const edgeFlowStyle = useUiPreferencesStore((state) => state.edgeFlowStyle);
  // XYFlow starts a preview at the centre of the source handle, but
  // commits to its outside edge. Use the final anchor from the first frame.
  const origin = bodyDropPort(fromNode, fromHandle.type);
  const pathInput = {
    sourceX: origin?.x ?? fromX,
    sourceY: origin?.y ?? fromY,
    targetX: snap?.x ?? toX,
    targetY: snap?.y ?? toY,
    sourcePosition: fromPosition,
    targetPosition: snap?.position ?? toPosition,
  };
  const { path, focusX, focusY } = getWeftcanvasEdgePath(pathInput, edgePathStyle);
  const statusClass = snap
    ? "is-valid is-snapped"
    : connectionStatus
      ? `is-${connectionStatus}`
      : "";
  const reversePath =
    edgeFlowStyle === "stardust"
      ? getWeftcanvasEdgePath(reversePathInput(pathInput), edgePathStyle).path
      : path;
  return (
    <g
      className={`wc-connection-preview ${geometryClass(edgePathStyle)} ${statusClass}`}
      data-edge-path-style={edgePathStyle}
      data-edge-flow-style={edgeFlowStyle}
    >
      <path className="wc-connection-preview-base" d={path} />
      {snap ? <circle className="wc-port-lock" cx={snap.x} cy={snap.y} r={4} /> : null}
      {edgeFlowStyle === "orbit" ? (
        <Comet path={path} />
      ) : edgeFlowStyle === "stream" ? (
        <g className="wc-edge-effect wc-edge-effect--stream">
          <path className="wc-edge-aura wc-edge-aura--preview" d={path} />
          <path className="wc-edge-energy wc-edge-energy--preview" d={path} pathLength={156} />
        </g>
      ) : edgeFlowStyle === "dopamine" ? (
        <g className="wc-edge-effect wc-edge-effect--dopamine is-preview">
          <path className="wc-edge-dopamine wc-edge-dopamine--rose" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--amber" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--coral" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--lime" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--teal" d={path} pathLength={156} />
          <path className="wc-edge-dopamine wc-edge-dopamine--violet" d={path} pathLength={156} />
        </g>
      ) : (
        <StardustConvergence
          path={path}
          reversePath={reversePath}
          focusX={focusX}
          focusY={focusY}
          preview
        />
      )}
    </g>
  );
});

function StardustConvergence({
  path,
  reversePath,
  focusX,
  focusY,
  preview = false,
  active = true,
}: {
  path: string;
  reversePath: string;
  focusX: number;
  focusY: number;
  preview?: boolean;
  active?: boolean;
}) {
  return (
    <g
      className={`wc-edge-effect wc-edge-effect--stardust ${preview ? "is-preview" : ""} ${active ? "is-active" : "is-ambient"}`}
    >
      <path className="wc-edge-star-field" d={path} pathLength={100} />
      <path
        className="wc-edge-star-inbound wc-edge-star-inbound--source"
        d={path}
        pathLength={100}
      />
      <path
        className="wc-edge-star-inbound wc-edge-star-inbound--target"
        d={reversePath}
        pathLength={100}
      />
      <circle className="wc-edge-star-focus-ring" cx={focusX} cy={focusY} r={6.2} />
      <circle className="wc-edge-star-focus-core" cx={focusX} cy={focusY} r={1.65} />
    </g>
  );
}

/**
 * 线形档的几何解析：注册档可声明复用哪种内置几何（琥珀包 = 张力），
 * 未注册/历史值回落张力。曲率取注册声明的 pathCurvature。
 */
function geometryClass(style: string) {
  const geometry = getAppearanceOption("edgePathStyle", style)?.geometry;
  return geometry === "gravity" ? "is-soft-curve" : geometry === "orbit" ? "is-orbit" : "is-taut";
}

export function getWeftcanvasEdgePath(input: EdgePathInput, style: string): EdgePathGeometry {
  const option = getAppearanceOption("edgePathStyle", style);
  const curvature = option?.pathCurvature ?? 0.42;
  const {
    sourceX: x,
    sourceY: y,
    targetX: endX,
    targetY: endY,
    sourcePosition: start,
    targetPosition: end,
  } = input;
  const dx = endX - x;
  const dy = endY - y;
  const horizontal =
    (start === Position.Right && end === Position.Left && dx >= 0) ||
    (start === Position.Left && end === Position.Right && dx <= 0);
  if (option?.geometry === "orbit") {
    // Long straight rails with two equal-radius bends. Short links shrink the
    // bends continuously instead of doubling back across a port.
    if (horizontal) {
      const mid = (x + endX) / 2;
      const r = Math.min(32, Math.abs(dx) * 0.39, Math.abs(dy) / 2);
      const rx = Math.sign(dx) * r;
      const ry = Math.sign(dy) * r;
      const path =
        r === 0
          ? `M${x},${y} L${endX},${endY}`
          : `M${x},${y} H${mid - rx} Q${mid},${y} ${mid},${y + ry} V${endY - ry} Q${mid},${endY} ${mid + rx},${endY} H${endX}`;
      return { path, focusX: mid, focusY: (y + endY) / 2 };
    }
    const [path, focusX, focusY] = getSmoothStepPath({ ...input, borderRadius: 28, offset: 38 });
    return { path, focusX, focusY };
  }
  if (option?.geometry === "gravity" && horizontal && dy !== 0) {
    // XYFlow ignores curvature for forward edges. Give 柔弧 shorter tangent
    // handles so it opens out sooner than 张力, without a sag on flat links.
    const reach = dx * 0.29;
    return {
      path: `M${x},${y} C${x + reach},${y} ${endX - reach},${endY} ${endX},${endY}`,
      focusX: (x + endX) / 2,
      focusY: (y + endY) / 2,
    };
  }
  const [path, focusX, focusY] = getBezierPath({ ...input, curvature });
  return { path, focusX, focusY };
}

function reversePathInput(input: EdgePathInput): EdgePathInput {
  return {
    sourceX: input.targetX,
    sourceY: input.targetY,
    targetX: input.sourceX,
    targetY: input.sourceY,
    sourcePosition: input.targetPosition,
    targetPosition: input.sourcePosition,
  };
}
