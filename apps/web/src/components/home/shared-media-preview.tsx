import { useCallback, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Maximize, Minus, Music, Plus, RefreshCw, X } from "lucide-react";

type Props = {
  url: string;
  title: string;
  kind: "image" | "video" | "audio";
  poster?: string;
  startAt: number;
  onClose: () => void;
};

// Only an explicit preview opens the original file. The nested modal keeps
// keyboard focus and Escape inside the player, without closing the graph.
export function SharedMediaPreview({ url, title, kind, poster, startAt, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const playback = {
    src: url,
    controls: true,
    autoPlay: true,
    "aria-label": title,
    onLoadedMetadata: ({ currentTarget }: { currentTarget: HTMLMediaElement }) => {
      if (startAt > 0 && startAt < currentTarget.duration) currentTarget.currentTime = startAt;
    },
    onError: () => setFailed(true),
  };
  return (
    <dialog
      ref={dialog}
      className="wc-original-overlay"
      aria-label={"素材预览 · " + title}
      onCancel={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <header>
        <strong>{title}</strong>
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭素材预览"
          title="关闭素材预览 (Esc)"
        >
          <X />
        </button>
      </header>
      {failed ? (
        <div role="alert">
          素材暂时无法读取
          <button type="button" onClick={() => setFailed(false)}>
            <RefreshCw /> 重新加载
          </button>
        </div>
      ) : kind === "image" ? (
        <ZoomPhoto url={url} title={title} onError={playback.onError} />
      ) : kind === "video" ? (
        <video playsInline poster={poster} {...playback} />
      ) : (
        <div className="wc-original-audio">
          <Music aria-hidden="true" />
          <audio {...playback} />
        </div>
      )}
    </dialog>
  );
}

type Point = { x: number; y: number };
type Bounds = { width: number; height: number; fit: number; max: number };
const home = { x: 0, y: 0, zoom: 1 };
const origin = { x: 0, y: 0 };
function limit(offset: number, size: number, room: number) {
  const extent = Math.max(0, (size - room) / 2);
  return Math.max(-extent, Math.min(extent, offset));
}
function gesture(pointers: Map<number, Point>) {
  const [a, b] = pointers.values();
  if (!a || !b) return { center: a ?? origin, distance: 0 };
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

function ZoomPhoto({
  url,
  title,
  onError,
}: Pick<Props, "url" | "title"> & { onError: () => void }) {
  const stage = useRef<HTMLDivElement>(null);
  const photo = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const [bounds, setBounds] = useState<Bounds | null>(null);
  const [view, setView] = useState(home);
  const measure = useCallback(() => {
    const image = photo.current;
    const frame = stage.current;
    if (!image?.naturalWidth || !frame?.clientWidth || !frame.clientHeight) return;
    const width = frame.clientWidth;
    const height = frame.clientHeight;
    const fit = Math.min(width / image.naturalWidth, height / image.naturalHeight, 1);
    setBounds({ width, height, fit, max: Math.max(2, fit * 5) });
    setView({ ...home, zoom: fit });
  }, []);

  // Scale around the pointer or pinch midpoint. Panning never exposes an
  // empty frame, and never changes the underlying graph's camera.
  const adjust = useCallback(
    (factor: number, from = origin, to = from) => {
      const image = photo.current;
      if (!bounds || !image) return;
      const { width, height, fit, max } = bounds;
      setView((prev) => {
        const zoom = Math.min(max, Math.max(fit, prev.zoom * factor));
        const ratio = zoom / prev.zoom;
        return {
          zoom,
          x: limit(to.x + (prev.x - from.x) * ratio, image.naturalWidth * zoom, width),
          y: limit(to.y + (prev.y - from.y) * ratio, image.naturalHeight * zoom, height),
        };
      });
    },
    [bounds],
  );
  const point = (e: { clientX: number; clientY: number }) => {
    const rect = stage.current!.getBoundingClientRect();
    return { x: e.clientX - rect.x - rect.width / 2, y: e.clientY - rect.y - rect.height / 2 };
  };
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure);
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, [measure]);
  useLayoutEffect(() => {
    const frame = stage.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      adjust(
        Math.exp(-Math.min(240, Math.max(-240, delta)) * (event.ctrlKey ? 0.009 : 0.002)),
        point(event),
      );
    };
    frame.addEventListener("wheel", wheel, { passive: false });
    return () => frame.removeEventListener("wheel", wheel);
  }, [adjust]);
  const move = (e: PointerEvent) => {
    const active = pointers.current;
    if (!active.has(e.pointerId)) return;
    const prev = gesture(active);
    active.set(e.pointerId, point(e));
    const next = gesture(active);
    adjust(
      prev.distance && next.distance ? next.distance / prev.distance : 1,
      prev.center,
      next.center,
    );
  };
  const fit = bounds?.fit ?? 1;
  const reset = () => setView({ ...home, zoom: fit });
  return (
    <>
      <div
        className="wc-original-photo"
        ref={stage}
        data-zoomed={view.zoom > fit}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          pointers.current.set(e.pointerId, point(e));
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={move}
        onLostPointerCapture={(e) => pointers.current.delete(e.pointerId)}
        onDoubleClick={(e) => {
          if (view.zoom > fit) reset();
          else adjust(Math.max(2, 1 / fit), point(e));
        }}
      >
        <img
          src={url}
          alt={title}
          ref={photo}
          draggable={false}
          onLoad={measure}
          onError={onError}
          style={{
            visibility: bounds ? "visible" : "hidden",
            transform:
              "translate(-50%, -50%) translate(" +
              view.x +
              "px," +
              view.y +
              "px) scale(" +
              view.zoom +
              ")",
          }}
        />
      </div>
      <div className="wc-original-photo-controls" role="group" aria-label="原图缩放">
        <button
          type="button"
          aria-label="缩小图片"
          disabled={view.zoom <= fit}
          onClick={() => adjust(1 / 1.3)}
        >
          <Minus />
        </button>
        <output>{bounds ? Math.round(view.zoom * 100) + "%" : "加载中"}</output>
        <button
          type="button"
          aria-label="放大图片"
          disabled={!bounds || view.zoom >= bounds.max}
          onClick={() => adjust(1.3)}
        >
          <Plus />
        </button>
        <button type="button" aria-label="原始大小" title="原始大小" onClick={() => setView(home)}>
          1:1
        </button>
        <button type="button" aria-label="适应窗口" title="适应窗口" onClick={reset}>
          <Maximize />
        </button>
      </div>
    </>
  );
}
