import { Handle, Position } from "@xyflow/react";
import { FileText } from "lucide-react";
import type { HTMLAttributes, ReactNode, Ref } from "react";
import { getNodeDefinition, nodeLabel } from "../lib/node-registry";
import { MiniAudioPlayer } from "./mini-audio-player";

// The editable workspace and the public reader use the same node geometry,
// typeface, media masks, player chrome and title. Mutating controls are slots
// supplied by the editor. No project or generation store is read here.
export function CanvasNodeSurface({
  kind,
  accent,
  title,
  nodeId,
  compact,
  entering,
  labelEditor,
  toolbar,
  ports,
  children,
  overlay,
  shell,
  onLabelClick,
  onAnimationEnd,
}: {
  kind: string;
  accent: string;
  title?: string | null;
  nodeId: string;
  compact: boolean;
  entering?: boolean;
  labelEditor?: ReactNode;
  toolbar?: ReactNode;
  ports?: ReactNode;
  children: ReactNode;
  overlay?: ReactNode;
  shell?: HTMLAttributes<HTMLDivElement> & {
    ref?: Ref<HTMLDivElement>;
    [key: `data-${string}`]: string | undefined;
  };
  onLabelClick?: HTMLAttributes<HTMLSpanElement>["onClick"];
  onAnimationEnd?: HTMLAttributes<HTMLElement>["onAnimationEnd"];
}) {
  const Icon = getNodeDefinition(kind)?.icon ?? FileText;
  const name = title?.trim() || nodeLabel(kind);
  const color = kind === "video" ? "blue" : accent;
  return (
    <div
      className={`wc-node-wrap wc-node-wrap--${kind} wc-accent--${color}${entering ? " wc-node-entering" : ""}`}
      data-node-kind={kind}
      data-wc-node-id={nodeId}
      {...shell}
    >
      {!compact && (
        <span
          className={`wc-node-type-label nodrag${labelEditor ? " is-renaming" : ""}`}
          title={name}
          onClick={onLabelClick}
        >
          <Icon aria-hidden="true" />
          {labelEditor ?? <span className="wc-node-type-label-text">{name}</span>}
        </span>
      )}
      {toolbar}
      <div className="wc-node-drag-strip" aria-hidden="true" />
      <section className="wc-node-surface" onAnimationEnd={onAnimationEnd}>
        {children}
      </section>
      {ports ?? (
        <>
          <Handle
            id="left-target"
            type="target"
            position={Position.Left}
            className="wc-node-port-overview nodrag nopan"
            isConnectable={false}
          />
          <Handle
            id="right-source"
            type="source"
            position={Position.Right}
            className="wc-node-port-overview nodrag nopan"
            isConnectable={false}
          />
        </>
      )}
      {overlay}
    </div>
  );
}

export function CanvasTextPreview({ text }: { text: string }) {
  return (
    <div
      className="wc-node-text-preview nowheel"
      tabIndex={0}
      aria-label={nodeLabel("text") + "内容"}
    >
      {text || <span>输入创作内容</span>}
    </div>
  );
}

export function CanvasMediaFrame({
  kind,
  measured,
  loading,
  children,
}: {
  kind: "image" | "video" | "audio";
  measured: boolean;
  loading?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`wc-node-media-frame wc-node-media-frame--${kind} ${measured ? "is-measured" : "is-unmeasured"} ${loading ? "is-loading" : "is-ready"}`}
    >
      {children}
    </div>
  );
}

const audioWaveHeights = Array.from({ length: 18 }, (_, index) => 24 + ((index * 17) % 58));
export function CanvasAudioPreview({
  src,
  label,
  durationMs,
  lazy,
}: {
  src: string;
  label: string;
  durationMs?: number | null;
  lazy?: boolean;
}) {
  return (
    <div className="wc-node-audio-content">
      <div className="wc-audio-wave" aria-hidden="true">
        {audioWaveHeights.map((height, index) => (
          <span key={index} style={{ height: height + "%" }} />
        ))}
      </div>
      <MiniAudioPlayer src={src} label={label} durationMs={durationMs} lazy={lazy} />
    </div>
  );
}
