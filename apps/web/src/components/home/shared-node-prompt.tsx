import { useLayoutEffect, useRef, useState } from "react";
import { useReactFlow, useStoreApi } from "@xyflow/react";
import { publicNodePrompt } from "../../lib/public-node-prompts";
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Scan,
  Focus,
  Play,
  Copy,
  Check,
  ArrowUpRight,
  Music,
  Video,
  FileText,
  X,
} from "lucide-react";
import { stepName, stepParameters } from "../../lib/video-workflow";
import { Photo, type SharedNode } from "./shared-canvas-node";

const purposes = { images: "参考图", elementImages: "元素参考", styleImages: "风格参考" };

function RelatedNode({
  node,
  description,
  onInspect,
}: {
  node: SharedNode;
  description: string;
  onInspect: (id: string) => void;
}) {
  const { item, url, poster } = node.data;
  const label = item.title || stepName[item.kind];
  return (
    <button
      type="button"
      className="wc-node-reference-chip is-selected"
      onClick={() => onInspect(node.id)}
      aria-label={description + " · " + label}
      title={description + " · " + label}
    >
      {item.kind === "image" && url ? (
        <Photo url={url} alt={label} />
      ) : poster ? (
        <img alt={label} src={poster} draggable={false} />
      ) : item.kind === "audio" ? (
        <Music />
      ) : item.kind === "video" ? (
        <Video />
      ) : (
        <FileText />
      )}
      <small>{description}</small>
    </button>
  );
}

type Props = {
  nodes: SharedNode[];
  index: number;
  inputs: SharedNode[];
  outputs: SharedNode[];
  onInspect: (id: string) => void;
  onFocus: () => void;
  onClose: () => void;
  onExpand: () => void;
  enlarged: boolean;
  onEnlarge: (full: boolean) => void;
};
export function SharedNodePrompt({
  nodes,
  index,
  inputs,
  outputs,
  onInspect,
  onFocus,
  onClose,
  onExpand,
  enlarged,
  onEnlarge,
}: Props) {
  const current = nodes[index]!;
  const { item, asset } = current.data;
  const { text: prompt, label } = publicNodePrompt(item);
  const hasPrompt = !!prompt.trim();
  const isText = item.kind === "text";
  const shell = useRef<HTMLDivElement>(null);
  const [feedback, notify] = useState<"copied" | "manual" | null>(null);
  // Unlike the editor, this is a full-screen, immutable graph. Anchor from
  // the same transform as the node: measuring the previous DOM frame while
  // jumping between nodes or resizing can leave the reader on top of a shot.
  const flow = useStoreApi();
  const { getViewport, setViewport } = useReactFlow();
  useLayoutEffect(() => {
    const box = shell.current;
    if (!box) return;
    // The scrollable prompt consumes ordinary wheel events. A modified
    // wheel still zooms the canvas at the pointer, not the whole webpage.
    const zoomAtPointer = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (box.classList.contains("wc-node-prompt-shell--expanded")) return;
      const { minZoom, maxZoom } = flow.getState();
      const current = getViewport();
      const zoom = Math.min(
        maxZoom,
        Math.max(minZoom, current.zoom * 1.1 ** (-event.deltaY / 100)),
      );
      const ratio = zoom / current.zoom;
      void setViewport({
        x: event.clientX - (event.clientX - current.x) * ratio,
        y: event.clientY - (event.clientY - current.y) * ratio,
        zoom,
      });
    };
    box.addEventListener("wheel", zoomAtPointer, { passive: false });
    return () => box.removeEventListener("wheel", zoomAtPointer);
  }, [flow, getViewport, setViewport]);
  useLayoutEffect(() => {
    const box = shell.current;
    if (!box) return;
    const compact = window.matchMedia("(min-width: 620px) and (max-height: 680px)");
    let height = 0;
    const position = ([x, y, zoom]: [number, number, number]) => {
      const center = x + (item.position.x + item.width / 2) * zoom;
      const top = y + item.position.y * zoom;
      const bottom = top + item.height * zoom;
      const gutter = window.innerWidth <= 720 ? 60 : 80;
      // Follow the node without pinning an off-screen selection to the
      // viewport. An expanded reader stays available until explicitly closed.
      box.toggleAttribute(
        "data-outside",
        center + (item.width * zoom) / 2 < 0 ||
          center - (item.width * zoom) / 2 > window.innerWidth ||
          bottom < 0 ||
          top > window.innerHeight,
      );
      box.toggleAttribute("data-overview", zoom < 0.62);
      const above = top - gutter - 14;
      const below = window.innerHeight - gutter - bottom - 14;
      const room = Math.max(above, below);
      box.toggleAttribute(
        "data-tight",
        (compact.matches ? window.innerHeight - gutter * 2 : room) < 255,
      );
      const up = below < height && above > below;
      const yPos = up ? top - height - 14 : bottom + 14;
      box.style.setProperty("--reader-room", Math.floor(Math.max(176, room)) + "px");
      box.style.setProperty("--reader-center", Math.round(center) + "px");
      box.style.setProperty("--reader-y", Math.round(yPos) + "px");
      box.toggleAttribute("data-reader-left", center > window.innerWidth / 2);
    };
    const resize = () => {
      height = box.offsetHeight;
      position(flow.getState().transform);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    window.addEventListener("resize", resize);
    resize();
    box.dataset.positioned = "true";
    const stop = flow.subscribe((state, previous) => {
      if (state.transform !== previous.transform) position(state.transform);
    });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
      stop();
    };
  }, [flow, item]);
  const refs = inputs.filter(
    (n) =>
      n.data.asset?.kind === "image" &&
      (item.references.includes(n.id) ||
        (item.referenceMode !== "explicit" && hasPrompt && !label)),
  );
  const sources = inputs.filter((n) => !refs.includes(n));
  const move = (offset: number) =>
    onInspect(nodes[(index + offset + nodes.length) % nodes.length]!.id);
  const args = [
    stepParameters(item),
    item.stylize === undefined ? "" : "风格化 " + item.stylize,
  ].filter(Boolean);
  const details = [
    asset?.width && asset?.height && asset.width + " × " + asset.height,
    asset?.durationMs && (asset.durationMs / 1000).toFixed(1) + " 秒",
  ].filter(Boolean);
  const previewLabel = item.kind === "image" ? "放大原图" : "预览" + stepName[item.kind];
  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(prompt);
      notify("copied");
    } catch {
      notify("manual");
    }
  }
  return (
    <>
      {enlarged && <div className="wc-node-prompt-backdrop" onClick={() => onEnlarge(false)} />}
      <div
        ref={shell}
        className={
          "wc-original-inspector wc-node-prompt-shell wc-node-prompt-shell--generation" +
          (enlarged ? " wc-node-prompt-shell--expanded" : "")
        }
        role="region"
        aria-label="只读节点详情"
        data-node-prompt-composer
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="wc-node-prompt-composer nodrag nowheel nopan">
          <div className="wc-original-nav">
            <strong>{item.title || stepName[item.kind]}</strong>
            <small>
              {index + 1} / {nodes.length}
            </small>
            <button type="button" aria-label="聚焦节点" title="聚焦节点" onClick={onFocus}>
              <Focus />
            </button>
            {asset && (
              <button
                className="wc-original-preview-action"
                aria-label={previewLabel}
                title={previewLabel}
                type="button"
                onClick={onExpand}
              >
                {item.kind === "image" ? <Scan /> : <Play />}
                <span>{previewLabel}</span>
              </button>
            )}
            <button
              type="button"
              aria-label="上一个节点"
              title="上一个节点"
              onClick={() => move(-1)}
            >
              <ChevronLeft />
            </button>
            <button
              type="button"
              aria-label="下一个节点"
              title="下一个节点"
              onClick={() => move(1)}
            >
              <ChevronRight />
            </button>
            <button type="button" aria-label="收起节点详情" title="收起节点详情" onClick={onClose}>
              <X />
            </button>
          </div>
          {label && <div className="wc-original-source">{label}</div>}
          {hasPrompt ? (
            <div className="wc-node-prompt-row">
              <button
                type="button"
                className="wc-node-prompt-expand"
                aria-label={enlarged ? "收起提示词" : "展开提示词"}
                title={enlarged ? "收起提示词" : "展开提示词"}
                onClick={() => onEnlarge(!enlarged)}
              >
                {enlarged ? <Minimize2 /> : <Maximize2 />}
              </button>
              <div
                key={item.id}
                className="wc-node-prompt-editor"
                aria-label={isText ? "文本" : "提示词与说明"}
                tabIndex={0}
              >
                {prompt}
              </div>
            </div>
          ) : (
            <div className="wc-original-no-text">
              {isText
                ? "此节点没有公开文字。"
                : item.kind === "image"
                  ? "这张图片没有单独公开的提示词。"
                  : "此节点没有单独公开提示词。"}
            </div>
          )}
          {!!(inputs.length || outputs.length) && (
            <div className="wc-node-reference-chips">
              <div className="wc-node-reference-chips-header">
                <span>{refs.length ? "参考图 · " + refs.length : "已连接素材"}</span>
                <small>
                  {inputs.length} 输入 · {outputs.length} 输出
                </small>
              </div>
              <div className="wc-node-reference-chips-track">
                {!!refs.length && (
                  <div className="wc-original-refs" role="group" aria-label="参考图">
                    {refs.map((n, i) => (
                      <RelatedNode
                        key={n.id}
                        node={n}
                        description={purposes[item.purposes[n.id] ?? "images"] + (i + 1)}
                        onInspect={onInspect}
                      />
                    ))}
                  </div>
                )}
                {sources.map((n) => (
                  <RelatedNode
                    key={n.id}
                    node={n}
                    description={"输入" + stepName[n.data.item.kind]}
                    onInspect={onInspect}
                  />
                ))}
                {!!outputs.length && (
                  <div className="wc-original-outputs" role="group" aria-label="下游节点">
                    <ArrowUpRight />
                    {outputs.map((n) => (
                      <RelatedNode
                        key={n.id}
                        node={n}
                        description={"输出" + stepName[n.data.item.kind]}
                        onInspect={onInspect}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          <footer>
            <div aria-label="模型与参数">
              {args.length > 0 && <span>{args.join(" · ")}</span>}
              {details.length > 0 && <small>{details.join(" · ")}</small>}
            </div>
            {hasPrompt && (
              <button type="button" aria-label="复制节点文字" onClick={() => void copyPrompt()}>
                {feedback === "copied" ? <Check /> : <Copy />}
                {feedback === "copied"
                  ? "已复制"
                  : feedback === "manual"
                    ? "请选中文字复制"
                    : isText
                      ? "复制文本"
                      : "复制提示词"}
              </button>
            )}
          </footer>
        </div>
      </div>
    </>
  );
}
