import { memo, useState } from "react";
import { useStore, type Node, type NodeProps } from "@xyflow/react";
import type { PublicCanvas, PublicCanvasNode } from "@weftcanvas/contracts";
import { ImageOff } from "lucide-react";
import "../../lib/builtin-nodes";
import { stepName, stepParameters } from "../../lib/video-workflow";
import {
  CanvasAudioPreview,
  CanvasMediaFrame,
  CanvasNodeSurface,
  CanvasTextPreview,
} from "../canvas-node-surface";
import { NodeVideoPlayer } from "../node-video-player";

export type SharedNode = Node<
  {
    item: PublicCanvasNode;
    asset?: PublicCanvas["assets"][number];
    url?: string;
    poster?: string;
  },
  "weftcanvas"
>;

export function Photo({
  url,
  alt,
  original = false,
}: {
  url: string;
  alt: string;
  original?: boolean;
}) {
  const [mode, setMode] = useState<"thumb" | "full" | "error">(original ? "full" : "thumb");
  if (mode === "error") return <ImageOff aria-label="图片暂时无法读取" />;
  return (
    <img
      src={mode === "thumb" ? url + "?variant=thumb" : url}
      alt={alt}
      draggable={false}
      decoding="async"
      onError={() => setMode(mode === "thumb" ? "full" : "error")}
    />
  );
}

// Render only public URLs. In particular, do not pass a private media ID to
// the video player: it would attempt to read or write the editor's frame cache.
export const SharedCanvasNode = memo(function SharedCanvasNode({
  id,
  data,
  selected,
}: NodeProps<SharedNode>) {
  const { item, asset, url, poster } = data;
  const [hovered, hover] = useState(false);
  const overview = useStore((state) => state.transform[2] < 0.62);
  const title = item.title || stepName[item.kind];
  const compact = overview && !selected && !hovered;
  return (
    <CanvasNodeSurface
      nodeId={id}
      kind={item.kind}
      title={title}
      accent={item.accent}
      compact={compact}
      shell={{
        "data-node-status": asset ? "success" : "idle",
        "data-reader-overview": overview && !selected ? "true" : undefined,
        onPointerEnter: () => hover(true),
        onPointerLeave: () => hover(false),
      }}
    >
      {asset && url ? (
        <div className="wc-node-media-body">
          <CanvasMediaFrame kind={asset.kind} measured={!!(asset.width && asset.height)}>
            {asset.kind === "image" ? (
              <Photo url={url} alt={title} />
            ) : asset.kind === "video" ? (
              <NodeVideoPlayer
                url={url}
                name={title}
                posterUrl={poster}
                durationMs={asset.durationMs}
                lazy
              />
            ) : (
              <CanvasAudioPreview src={url} label={title} durationMs={asset.durationMs} lazy />
            )}
          </CanvasMediaFrame>
        </div>
      ) : item.kind === "config" ? (
        <div className="wc-config-node-preview">
          <strong>{stepName[item.modality ?? "image"]}配置</strong>
          <span>{stepParameters(item)}</span>
        </div>
      ) : (
        <CanvasTextPreview text={item.prompt || stepParameters(item) || stepName[item.kind]} />
      )}
    </CanvasNodeSurface>
  );
});
