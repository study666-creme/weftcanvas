import { memo } from "react";
import type { EdgeProps } from "@xyflow/react";
import { useCanvasStore } from "../state/canvas-store";
import type { WeftcanvasEdge } from "../types";
import { CanvasEdgePath } from "./canvas-edge-path";
export { getWeftcanvasEdgePath, WeftcanvasConnectionLine } from "./canvas-edge-path";

const selectEdge = (id: string) => useCanvasStore.getState().selectEdge(id);

export const WeftcanvasEdgeComponent = memo(function WeftcanvasEdgeComponent(
  props: EdgeProps<WeftcanvasEdge>,
) {
  return <CanvasEdgePath {...props} onSelectEdge={selectEdge} />;
});
