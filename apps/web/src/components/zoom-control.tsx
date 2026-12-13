import { LocateFixed, Map, Minus, Plus } from "lucide-react";
import { useReactFlow, useStoreApi } from "@xyflow/react";
import { memo, useLayoutEffect, useRef } from "react";

import { MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM } from "../lib/canvas-viewport";
import { prefersInstantMotion } from "../lib/motion-preference";
import type { WeftcanvasEdge, WeftcanvasNode } from "../types";

export const ZoomControl = memo(function ZoomControl({
  miniMapOpen,
  onToggleMiniMap,
}: {
  miniMapOpen: boolean;
  onToggleMiniMap: () => void;
}) {
  const { fitView, zoomTo, zoomIn, zoomOut } = useReactFlow<WeftcanvasNode, WeftcanvasEdge>();
  const flow = useStoreApi();
  const slider = useRef<HTMLInputElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const input = slider.current;
    const label = readout.current;
    if (!input || !label) return;
    let last = -1;
    const update = (zoom: number) => {
      const percent = Math.round(zoom * 100);
      if (last === percent) return;
      last = percent;
      const ratio = (zoom - MIN_CANVAS_ZOOM) / (MAX_CANVAS_ZOOM - MIN_CANVAS_ZOOM);
      input.value = String(percent);
      input.setAttribute("aria-valuetext", percent + "%");
      input.style.setProperty("--wc-zoom-progress", Math.min(100, Math.max(0, ratio * 100)) + "%");
      label.textContent = percent + "%";
    };
    update(flow.getState().transform[2]);
    return flow.subscribe(({ transform }, previous) => {
      if (transform[2] !== previous.transform[2]) update(transform[2]);
    });
  }, [flow]);

  return (
    <div className="wc-zoom-control" aria-label="缩放控制" data-wc-tour="zoom">
      <button
        type="button"
        className={miniMapOpen ? "is-active" : ""}
        aria-label={miniMapOpen ? "隐藏小地图" : "显示小地图"}
        title={miniMapOpen ? "隐藏小地图" : "显示小地图"}
        aria-pressed={miniMapOpen}
        onClick={onToggleMiniMap}
      >
        <Map aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="定位全部内容"
        title="定位全部内容"
        onClick={() => void fitView({ duration: prefersInstantMotion() ? 0 : 260, padding: 0.18 })}
      >
        <LocateFixed aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label="缩小"
        title="缩小"
        onClick={() => void zoomOut({ duration: prefersInstantMotion() ? 0 : 165 })}
      >
        <Minus aria-hidden="true" />
      </button>
      <input
        type="range"
        min={String(MIN_CANVAS_ZOOM * 100)}
        max={String(MAX_CANVAS_ZOOM * 100)}
        step="5"
        ref={slider}
        aria-label="画布缩放"
        onChange={(event) => {
          // Zoom about the viewport centre, not the top-left origin.
          void zoomTo(Number(event.target.value) / 100, { duration: 0 });
        }}
      />
      <span ref={readout} />
      <button
        type="button"
        aria-label="放大"
        title="放大"
        onClick={() => void zoomIn({ duration: prefersInstantMotion() ? 0 : 165 })}
      >
        <Plus aria-hidden="true" />
      </button>
    </div>
  );
});
