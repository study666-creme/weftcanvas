import { Position, type InternalNode } from "@xyflow/react";
import { describe, expect, it, vi } from "vitest";

import { bodyDropPort, createLiveEdges, edgeBounds } from "./canvas-live-edges";

const link = (source: string, target: string) => ({
  source,
  target,
  bounds: edgeBounds(-100, 40, 200, 40, 0.42),
  setVisible: vi.fn(),
  paint: vi.fn(),
});

describe("live edge index", () => {
  it("paints the union of incident links once per step, not the graph", () => {
    const live = createLiveEdges();
    const through = link("a", "b");
    const tail = link("b", "c");
    const distant = link("x", "y");
    live.register(through);
    const removeTail = live.register(tail);
    live.register(distant);
    live.move("a", 4, 8);
    live.move("a", 8, -12);
    live.move("b", 8, -12);
    live.paint();
    live.paint();
    expect(through.paint).toHaveBeenCalledTimes(1);
    expect(through.paint).toHaveBeenCalledWith({ x: 8, y: -12 }, { x: 8, y: -12 });
    expect(tail.paint).toHaveBeenCalledWith({ x: 8, y: -12 }, { x: 0, y: 0 });
    expect(distant.paint).not.toHaveBeenCalled();

    live.reset();
    live.move("b", -5, 0);
    removeTail();
    live.paint();
    expect(through.paint).toHaveBeenLastCalledWith({ x: 0, y: 0 }, { x: -5, y: 0 });
    expect(tail.paint).toHaveBeenCalledTimes(1);
  });

  it("keeps links crossing the viewport and wakes culled links on drag", () => {
    const live = createLiveEdges();
    const across = link("a", "b");
    const outside = link("c", "d");
    outside.bounds = edgeBounds(300, 100, 510, 120, 0.25);
    live.cull({ x: 0, y: 0, width: 100, height: 100 });
    live.register(across);
    live.register(outside);
    expect(across.setVisible).toHaveBeenLastCalledWith(true);
    expect(outside.setVisible).toHaveBeenLastCalledWith(false);
    live.move("d", -500, -50);
    live.paint();
    expect(outside.setVisible).toHaveBeenLastCalledWith(true);
    const reverse = edgeBounds(600, 10, 0, 10, 0.42);
    expect(reverse.x).toBeLessThan(-38);
    expect(reverse.x + reverse.width).toBeGreaterThan(638);
  });

  it("snaps to the outside of the measured handle, not the node centre", () => {
    const node = {
      measured: { width: 140, height: 82 },
      internals: {
        positionAbsolute: { x: -100, y: 12 },
        handleBounds: {
          source: [{ x: 138, y: 32, width: 8, height: 12 }],
          target: [{ x: -6, y: 32, width: 8, height: 12 }],
        },
      },
    } as InternalNode;
    expect(bodyDropPort(node, "source")).toEqual({ x: 46, y: 50, position: Position.Right });
    expect(bodyDropPort(node, "target")).toEqual({ x: -106, y: 50, position: Position.Left });
    expect(bodyDropPort(undefined, "target")).toBeNull();
    node.internals.handleBounds = undefined;
    expect(bodyDropPort(node, "source")).toMatchObject({ x: 40, y: 53 });
  });
});
