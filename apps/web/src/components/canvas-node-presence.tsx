import { useStoreApi } from "@xyflow/react";
import { memo, startTransition, useCallback, useContext, useEffect, useState } from "react";

import { CanvasEdgeRuntimeContext } from "./canvas-node-runtime-context";
import type { WeftcanvasEdge, WeftcanvasNode } from "../types";

/**
 * Keep the React tree, handle measurements and media identity across pans.
 * Only paint nodes inside an overscanned viewport. The inner guard is smaller
 * than the painted rect, so a new row arrives *before* it crosses the screen.
 */
const MARGIN_PX = 224;
const SETTLE_MS = 100;

type FlowStore = ReturnType<typeof useStoreApi<WeftcanvasNode, WeftcanvasEdge>>;
type FlowState = ReturnType<FlowStore["getState"]>;

type CullRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

// ---------------------------------------------------------------------------
// 可见集计算（纯函数，供测试）
// ---------------------------------------------------------------------------

export function viewportRectFromTransform(
  width: number,
  height: number,
  transform: readonly [number, number, number],
): CullRect | null {
  if (!width || !height || !transform[2]) return null;
  return {
    x: -transform[0] / transform[2],
    y: -transform[1] / transform[2],
    width: width / transform[2],
    height: height / transform[2],
  };
}

export function expandRect(rect: CullRect, margin: number): CullRect {
  return {
    x: rect.x - margin,
    y: rect.y - margin,
    width: rect.width + margin * 2,
    height: rect.height + margin * 2,
  };
}

export function rectContainsRect(outer: CullRect, inner: CullRect): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height
  );
}

/** 节点与余量视口的重叠判定（部分可见即算可见）。 */
export function nodeIntersectsRect(
  node: { positionAbsoluteX: number; positionAbsoluteY: number; width: number; height: number },
  rect: CullRect,
): boolean {
  const { positionAbsoluteX: x, positionAbsoluteY: y } = node;
  return (
    x < rect.x + rect.width &&
    x + node.width > rect.x &&
    y < rect.y + rect.height &&
    y + node.height > rect.y
  );
}

type PresenceCandidate = {
  selected?: boolean;
  dragging?: boolean;
  measured?: { width?: number; height?: number } | null;
  position: { x: number; y: number } | null;
};

/**
 * 单个节点是否保持可见（纯函数，供测试）。
 *
 * React Flow 只在节点元素有盒子时读取端口 handleBounds。若一个节点在首次测量
 * 前就被 display:none 隐藏，它的 handleBounds 会一直是空的，所有挂在它身上的
 * 连线都锚定到 flow (0,0)——而且即使节点重新滚回视口也不会恢复（React Flow
 * 不会重新读取已登记的节点）。所以未测量过的节点必须保持可见，等 React Flow
 * 量过一次后再按余量视口裁剪；测量会改动 nodeLookup，触发防抖重算。
 */
export function nodeStaysVisible(node: PresenceCandidate, cullRect: CullRect): boolean {
  if (node.selected === true || node.dragging === true) return true;
  const width = node.measured?.width ?? 0;
  const height = node.measured?.height ?? 0;
  if (width <= 0 || height <= 0) return true;
  if (!node.position) return true;
  return nodeIntersectsRect(
    {
      positionAbsoluteX: node.position.x,
      positionAbsoluteY: node.position.y,
      width,
      height,
    },
    cullRect,
  );
}

// A ref, not a React subscription per node: revealing a row should not run
// every media, toolbar and editor hook again. Key by the flow store itself so
// a simultaneous read-only canvas can safely have the same node ids.
type Presence = { element: HTMLElement; reveal?: () => void };
const elementsByStore = new WeakMap<FlowStore["getState"], Map<string, Presence>>();

function nearViewport(state: FlowState, id: string) {
  if (state.nodeLookup.size < 48) return true;
  const item = state.nodeLookup.get(id);
  if (!item || item.selected) return true;
  const rect = visibleRect(state);
  if (!rect) return false;
  return nodeIntersectsRect(
    {
      positionAbsoluteX: item.internals.positionAbsolute.x,
      positionAbsoluteY: item.internals.positionAbsolute.y,
      width: item.measured.width ?? item.width ?? 400,
      height: item.measured.height ?? item.height ?? 320,
    },
    expandRect(rect, MARGIN_PX / state.transform[2]),
  );
}

export function useNodePresenceRef(id: string, hasMedia: boolean) {
  const { getState } = useStoreApi<WeftcanvasNode, WeftcanvasEdge>();
  const [mediaReady, setMediaReady] = useState(() => !hasMedia || nearViewport(getState(), id));
  const presenceRef = useCallback(
    (element: HTMLDivElement | null) => {
      let elements = elementsByStore.get(getState);
      if (!elements) {
        elements = new Map();
        elementsByStore.set(getState, elements);
      }
      if (!element) {
        elements.delete(id);
        return;
      }
      elements.set(id, { element, reveal: mediaReady ? undefined : () => setMediaReady(true) });
    },
    [getState, id, mediaReady],
  );
  return { presenceRef, mediaReady };
}

function visibleRect({ width, height, transform }: FlowState) {
  return viewportRectFromTransform(width, height, transform);
}

function reconcile(state: FlowState, elements: Map<string, Presence>, rect: CullRect) {
  for (const node of state.nodeLookup.values()) {
    const presence = elements.get(node.id);
    if (!presence || node.hidden) continue;
    const { element } = presence;
    const visible =
      !node.internals.handleBounds ||
      nodeStaysVisible(
        {
          selected: node.selected,
          dragging: node.dragging,
          measured: node.measured,
          position: node.internals.positionAbsolute,
        },
        rect,
      );
    if (visible) {
      if (presence.reveal && nearViewport(state, node.id)) {
        const reveal = presence.reveal;
        presence.reveal = undefined;
        startTransition(reveal);
      }
      if (element.hasAttribute("data-wc-node-absent"))
        element.removeAttribute("data-wc-node-absent");
    } else if (!element.hasAttribute("data-wc-node-absent")) {
      element.dataset.wcNodeAbsent = "true";
    }
  }
}

export const CanvasNodePresence = memo(function CanvasNodePresence() {
  const store = useStoreApi<WeftcanvasNode, WeftcanvasEdge>();
  const { live } = useContext(CanvasEdgeRuntimeContext);

  useEffect(() => {
    let guard: CullRect | null = null;
    let frame = 0;
    let timer = 0;
    const compute = () => {
      frame = 0;
      const state = store.getState();
      const rect = visibleRect(state);
      const elements = elementsByStore.get(store.getState);
      if (!rect || !elements) return;
      // Use screen pixels for overscan, not flow units. At 10% zoom a
      // 224-unit margin would cover only 22px of a fast trackpad gesture.
      const margin = MARGIN_PX / state.transform[2];
      guard = expandRect(rect, margin * 0.5);
      const overscan = expandRect(rect, margin);
      reconcile(state, elements, overscan);
      live?.cull(overscan);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(compute);
    };
    const settle = () => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(schedule, SETTLE_MS);
    };

    const unsubscribe = store.subscribe((next, previous) => {
      // XYFlow mutates nodeLookup in place. Waiting for a new Map missed
      // first measurement, project changes, undo and off-screen insertions.
      if (
        next.nodesInitialized !== previous.nodesInitialized ||
        next.width !== previous.width ||
        next.height !== previous.height ||
        next.nodes.length !== previous.nodes.length
      ) {
        schedule();
      } else if (next.nodes !== previous.nodes) {
        settle();
      }
      if (next.transform === previous.transform) return;
      const rect = visibleRect(next);
      if (!guard || !rect || !rectContainsRect(guard, rect)) schedule();
      // Zooming in shrinks the viewport inside the previous guard. Reclaim
      // the now distant rows on settle instead of at every zoom tick.
      if (next.transform[2] !== previous.transform[2]) settle();
    });
    schedule();
    // Handle bounds can arrive via an in-place update after the first frame.
    settle();

    return () => {
      unsubscribe();
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [live, store]);

  return null;
});
