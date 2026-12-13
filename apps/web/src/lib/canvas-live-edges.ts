import { Position, type InternalNode, type XYPosition } from "@xyflow/react";
import { createStore } from "zustand/vanilla";

type Rect = XYPosition & { width: number; height: number };

/** Conservative bounds in flow units, including returns. An edge can be
 * visible even if neither endpoint is inside the painted rectangle. */
export function edgeBounds(
  x: number,
  y: number,
  endX: number,
  endY: number,
  curvature: number,
): Rect {
  const dx = endX - x;
  const pad = dx >= 0 ? 12 : Math.max(50, 12 + 25 * curvature * Math.sqrt(-dx));
  return {
    x: Math.min(x, endX) - pad,
    y: Math.min(y, endY) - 50,
    width: Math.abs(dx) + pad * 2,
    height: Math.abs(endY - y) + 100,
  };
}

type LiveEdge = {
  bounds: Rect;
  setVisible: (visible: boolean) => void;
  source: string;
  target: string;
  paint: (from: XYPosition, to: XYPosition) => void;
};

type Port = XYPosition & { position: Position };
const stationary = { x: 0, y: 0 };

/** A transient, workspace-local index. Moving one node only wakes its own
 * incident paths; the graph and XYFlow are updated once at gesture commit. */
export function createLiveEdges() {
  const incident = new Map<string, Set<LiveEdge>>();
  const dirty = new Set<LiveEdge>();
  const registered = new Set<LiveEdge>();
  let viewport: Rect | undefined;
  const offsets = new Map<string, XYPosition>();
  const snap = createStore<Port | null>(() => null);
  const reconcile = (edge: LiveEdge) => {
    const r = edge.bounds;
    edge.setVisible(
      !viewport ||
        offsets.has(edge.source) ||
        offsets.has(edge.target) ||
        (r.x < viewport.x + viewport.width &&
          r.x + r.width > viewport.x &&
          r.y < viewport.y + viewport.height &&
          r.y + r.height > viewport.y),
    );
  };
  return {
    snap,
    cull(rect: Rect) {
      viewport = rect;
      for (const edge of registered) reconcile(edge);
    },
    register(edge: LiveEdge) {
      registered.add(edge);
      reconcile(edge);
      const ids = [edge.source, edge.target];
      for (const id of ids) {
        let links = incident.get(id);
        if (!links) incident.set(id, (links = new Set()));
        links.add(edge);
      }
      return () => {
        dirty.delete(edge);
        registered.delete(edge);
        for (const id of ids) {
          const links = incident.get(id);
          links?.delete(edge);
          if (!links?.size) incident.delete(id);
        }
      };
    },
    move(id: string, dx: number, dy: number) {
      const links = incident.get(id);
      if (!links) return;
      offsets.set(id, { x: dx, y: dy });
      for (const edge of links) dirty.add(edge);
    },
    paint() {
      for (const edge of dirty) {
        edge.setVisible(true);
        edge.paint(offsets.get(edge.source) ?? stationary, offsets.get(edge.target) ?? stationary);
      }
      dirty.clear();
    },
    reset() {
      offsets.clear();
      dirty.clear();
    },
  };
}

/** Match XYFlow's measured outer handle edge, not the decorative plus or the
 * middle of a media preview. Works in flow coordinates at any viewport zoom. */
export function bodyDropPort(
  node: InternalNode | undefined,
  side: "source" | "target",
): Port | null {
  if (!node) return null;
  const origin = node.internals.positionAbsolute;
  const handle = node.internals.handleBounds?.[side]?.[0];
  const right = side === "source";
  const width = handle?.width ?? node.measured.width ?? node.width ?? 0;
  const height = handle?.height ?? node.measured.height ?? node.height ?? 0;
  return {
    x: origin.x + (handle?.x ?? 0) + (right ? width : 0),
    y: origin.y + (handle?.y ?? 0) + height / 2,
    position: right ? Position.Right : Position.Left,
  };
}
