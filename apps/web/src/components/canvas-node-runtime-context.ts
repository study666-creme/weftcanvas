import { createContext } from "react";
import type { ThumbLodLevel } from "../lib/local-media-thumb";
import { createLiveEdges } from "../lib/canvas-live-edges";

export type CanvasNodeRuntimeContextValue = {
  overviewZoom: boolean;
  marqueeActive: boolean;
  multipleSelectionActive: boolean;
  projectId: string;
  cloudLinked: boolean;
  mediaLod: ThumbLodLevel;
};

export type CanvasEdgeRuntimeContextValue = {
  live?: ReturnType<typeof createLiveEdges>;
  endpointEnergyEdgeIds: ReadonlySet<string>;
  ambientEnergyEdgeIds: ReadonlySet<string>;
};

export const CanvasNodeRuntimeContext = createContext<CanvasNodeRuntimeContextValue>({
  overviewZoom: false,
  marqueeActive: false,
  multipleSelectionActive: false,
  projectId: "",
  cloudLinked: false,
  mediaLod: 1,
});

export const CanvasEdgeRuntimeContext = createContext<CanvasEdgeRuntimeContextValue>({
  endpointEnergyEdgeIds: new Set(),
  ambientEnergyEdgeIds: new Set(),
});
