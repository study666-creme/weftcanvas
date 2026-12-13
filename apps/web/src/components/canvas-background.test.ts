import { describe, expect, it } from "vitest";

import { getRegistrationGridMetrics, getZoomDotGridMetrics } from "./canvas-background";

describe("zoom-responsive canvas dot grid", () => {
  it("tracks canvas zoom using a stable world-space rhythm", () => {
    expect(getZoomDotGridMetrics({ x: 0, y: 0, zoom: 0.33 })).toEqual({
      size: 15.84,
      halfSize: 7.92,
      x: 0,
      y: 0,
    });
    expect(getZoomDotGridMetrics({ x: 0, y: 0, zoom: 2.98 }).size).toBe(143.04);
  });

  it("bounds extreme densities and keeps negative pan offsets aligned", () => {
    expect(getZoomDotGridMetrics({ x: -17, y: 13, zoom: 0.1 })).toEqual({
      size: 8,
      halfSize: 4,
      x: 7,
      y: 5,
    });
    expect(getZoomDotGridMetrics({ x: 0, y: 0, zoom: 20 }).size).toBe(192);
  });
});

describe("registration grid", () => {
  it.each([0.1, 0.45, 1, 2.4])("registers world origin across negative pans at %sx", (zoom) => {
    const view = { x: -432.2, y: 82.75, zoom };
    const metrics = getRegistrationGridMetrics(view);
    for (const axis of ["x", "y"] as const) {
      const phase = (metrics[axis] + 16 * zoom - view[axis]) / metrics.size;
      expect(phase).toBeCloseTo(Math.round(phase));
      expect(metrics[axis]).toBeGreaterThanOrEqual(-metrics.size);
      expect(metrics[axis]).toBeLessThanOrEqual(0);
    }
    expect(metrics.size).toBeCloseTo(128 * zoom);
    if (zoom < 0.32) expect(metrics.fade).toBe(0);
    if (zoom >= 1) expect(metrics.fade).toBe(1);
  });
});
