import { useStoreApi } from "@xyflow/react";
import { memo, useId, useLayoutEffect, useRef } from "react";

const BASE_GRID_SIZE = 48;
const MIN_GRID_SIZE = 8;
const MAX_GRID_SIZE = 192;

type ViewportLike = {
  x: number;
  y: number;
  zoom: number;
};

// One world-space tile. Keep the four-cell registration marks even at 10%,
// but lose the minor points before they can turn into a noisy 3px screen.
const TILE = 128;
const cells = [16, 48, 80, 112];

export function getRegistrationGridMetrics(viewport: ViewportLike) {
  const { x, y, zoom } = viewport;
  const size = TILE * zoom;
  const fade = Math.max(0, Math.min(1, (zoom - 0.32) / 0.32));
  return {
    size,
    x: -positiveModulo(16 * zoom - x, size),
    y: -positiveModulo(16 * zoom - y, size),
    fade,
    radius: Math.min(1.18, 0.65 + zoom * 0.3) / zoom,
    tick: (1 + 2.5 * fade) / zoom,
  };
}

/** Follow the same store write as the viewport. No React updates, layout
 * reads or extra animation frame between the artwork and its registration. */
function useGridViewport(draw: (viewport: ViewportLike, resized: boolean) => void) {
  const store = useStoreApi();
  useLayoutEffect(() => {
    draw(viewportFromTransform(store.getState().transform), true);
    return store.subscribe(({ transform }, { transform: previous }) => {
      if (transform === previous) return;
      const [x, y, zoom] = transform;
      if (x === previous[0] && y === previous[1] && zoom === previous[2]) return;
      draw({ x, y, zoom }, zoom !== previous[2]);
    });
  }, [draw, store]);
}

export const CanvasRegistrationGrid = memo(function CanvasRegistrationGrid() {
  const id = useId();
  const gridRef = useRef<SVGSVGElement>(null);
  const tileRef = useRef<SVGPatternElement>(null);
  const markRef = useRef<SVGPathElement>(null);
  useGridViewport((viewport, resized) => {
    const grid = gridRef.current;
    const tile = tileRef.current;
    if (!grid || !tile) return;
    const { x, y, size, fade, tick, radius } = getRegistrationGridMetrics(viewport);
    // One tile of overscan lets a pan translate the existing surface rather
    // than repaint two viewport-sized SVG backgrounds on every pointer move.
    grid.style.transform = `translate(${x}px, ${y}px)`;
    if (!resized) return;
    tile.setAttribute("width", String(size));
    tile.setAttribute("height", String(size));
    tile.style.setProperty("--grid-detail", String(fade));
    tile.style.setProperty("--grid-radius", `${radius}px`);
    tile.style.strokeWidth = String(1 / viewport.zoom);
    markRef.current?.setAttribute("d", `M${16 - tick} 16h${2 * tick}M16 ${16 - tick}v${2 * tick}`);
  });

  return (
    <svg ref={gridRef} className="wc-registration-grid" aria-hidden="true" focusable="false">
      <defs>
        <pattern ref={tileRef} id={id} patternUnits="userSpaceOnUse" viewBox="0 0 128 128">
          <path className="react-flow__background-pattern lines" d="M16 0V128M0 16H128" />
          <g className="react-flow__background-pattern dots">
            {cells.flatMap((x) =>
              cells.map((y) =>
                x === 16 && y === 16 ? null : <circle key={x + "-" + y} cx={x} cy={y} />,
              ),
            )}
          </g>
          <path className="wc-grid-registration" ref={markRef} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${id})`} />
    </svg>
  );
});

export const CanvasZoomDotGrid = memo(function CanvasZoomDotGrid() {
  const gridRef = useRef<HTMLDivElement>(null);
  useGridViewport((viewport, resized) => {
    const grid = gridRef.current;
    if (!grid) return;
    const { size, halfSize, x, y } = getZoomDotGridMetrics(viewport);
    if (resized) {
      grid.style.setProperty("--wc-zoom-dot-grid-size", `${size}px`);
      grid.style.setProperty("--wc-zoom-dot-grid-half-size", `${halfSize}px`);
    }
    grid.style.setProperty("--wc-zoom-dot-grid-x", `${x}px`);
    grid.style.setProperty("--wc-zoom-dot-grid-y", `${y}px`);
  });

  return (
    <div
      ref={gridRef}
      className="wc-canvas-zoom-dot-grid"
      data-testid="canvas-zoom-dot-grid"
      aria-hidden="true"
    />
  );
});

// The chart stays on the desk like a viewfinder. Only a small repeating
// star plate moves with the camera; no canvas redraw or idle RAF loop.
export const CanvasOrbitChart = memo(function CanvasOrbitChart() {
  const stars = useRef<HTMLDivElement>(null);
  useGridViewport(({ x, y, zoom }) => {
    if (!stars.current) return;
    const phase = Math.log2(zoom) * 24;
    const dx = positiveModulo(x * 0.16 + phase, 384) - 384;
    const dy = positiveModulo(y * 0.16 + phase, 384) - 384;
    stars.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  });
  return (
    <div className="wc-orbit-chart" aria-hidden="true">
      <div ref={stars} className="wc-orbit-stars" />
      <svg viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none">
        <g transform="rotate(-24 720 450)" stroke="currentColor">
          <ellipse cx="720" cy="450" rx="838" ry="370" />
          <ellipse cx="720" cy="450" rx="848" ry="382" strokeDasharray="1 8" strokeWidth="4" />
          <ellipse cx="720" cy="450" rx="946" ry="484" />
          <ellipse cx="720" cy="450" rx="1048" ry="568" strokeDasharray="3 7" />
          <path d="M720 65v29m0 711v31M-131 450h27m1648 0h28" />
          <g className="wc-orbit-chart-marks">
            <circle cx="720" cy="80" r="4" />
            <circle cx="720" cy="820" r="4" />
            <circle cx="179" cy="167.4" r="3" />
            <circle cx="1261" cy="732.6" r="3" />
          </g>
        </g>
      </svg>
    </div>
  );
});

function viewportFromTransform(transform: readonly [number, number, number]): ViewportLike {
  return { x: transform[0], y: transform[1], zoom: transform[2] };
}

export function getZoomDotGridMetrics(viewport: ViewportLike) {
  const zoom = Number.isFinite(viewport.zoom) && viewport.zoom > 0 ? viewport.zoom : 1;
  const x = Number.isFinite(viewport.x) ? viewport.x : 0;
  const y = Number.isFinite(viewport.y) ? viewport.y : 0;
  const size = roundToThree(
    Math.min(MAX_GRID_SIZE, Math.max(MIN_GRID_SIZE, BASE_GRID_SIZE * zoom)),
  );

  return {
    size,
    halfSize: roundToThree(size / 2),
    x: roundToThree(positiveModulo(x, size)),
    y: roundToThree(positiveModulo(y, size)),
  };
}

function positiveModulo(value: number, divisor: number) {
  return ((value % divisor) + divisor) % divisor;
}

function roundToThree(value: number) {
  return Math.round(value * 1_000) / 1_000;
}
