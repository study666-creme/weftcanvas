import { Image, Type, Upload, Video } from "lucide-react";
import { memo } from "react";
import type { CanvasNodeKind } from "@weftcanvas/contracts";

import { useCanvasStore } from "../state/canvas-store";

const starters = [
  ["text", Type, "写文字"],
  ["image", Image, "做图片"],
  ["video", Video, "做视频"],
  ["upload", Upload, "上传素材"],
] as const;

/** Only the starter buttons accept clicks. Pan gestures, file drops and
 * double-click creation are still available through the artwork and copy. */
export const EmptyCanvasHint = memo(function EmptyCanvasHint({
  onCreate,
  onImport,
}: {
  onCreate: (kind: CanvasNodeKind) => void;
  onImport: () => void;
}) {
  const empty = useCanvasStore(
    (state) => !state.nodes.length && !state.edges.length && !state.groups.length,
  );
  if (!empty) return null;
  return (
    <section className="wc-empty-canvas-hint" aria-label="空白画布提示">
      <div className="wc-canvas-swatches" aria-hidden="true">
        {["wave", "tidal", "stars"].map((art) => (
          <img key={art} alt="" src={"/inspiration/" + art + ".webp"} draggable={false} />
        ))}
      </div>
      <strong>从一个想法开始</strong>
      <p>双击空白处创建节点，或把素材拖到这里</p>
      <div className="wc-canvas-starters nodrag nopan" role="group" aria-label="快速开始">
        {starters.map(([kind, Icon, label]) => (
          <button
            type="button"
            key={kind}
            data-start={kind}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (kind === "upload") onImport();
              else onCreate(kind);
            }}
          >
            <Icon aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </section>
  );
});
