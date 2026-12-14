import { useRef, useState, type DragEvent, type RefObject } from "react";
import { ImagePlus, ScanLine, Undo2 } from "lucide-react";
import {
  captureCoverFrame,
  coverFileLimitMB,
  coverImageTypes,
  readCoverImage,
} from "../lib/video-cover";
import "../video-cover.css";

type Selection = { jpeg: string; source: "图片" | "视频帧" };

export function useVideoCover(player: RefObject<HTMLVideoElement | null>, onChange?: () => void) {
  const [selection, select] = useState<Selection | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const ticket = useRef(0);
  function change(value: Selection | null) {
    ++ticket.current;
    setError("");
    setReading(false);
    select(value);
    onChange?.();
  }
  async function upload(file: File) {
    const current = ++ticket.current;
    player.current?.pause();
    setReading(true);
    setError("");
    try {
      const jpeg = await readCoverImage(file);
      if (current === ticket.current) change({ source: "图片", jpeg });
    } catch (cause) {
      if (current === ticket.current) {
        setError(cause instanceof Error ? cause.message : "读取封面失败，请重新选择");
        setReading(false);
      }
    }
  }
  function capture() {
    player.current?.pause();
    const jpeg = captureCoverFrame(player.current);
    if (jpeg) change({ source: "视频帧", jpeg });
    else setError("还没有可用画面，请播放后暂停再试");
  }
  function dropHandlers(disabled: boolean) {
    if (disabled) return {};
    return {
      onDragOver: (event: DragEvent) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      },
      onDrop: (event: DragEvent) => {
        const file = event.dataTransfer.files[0];
        if (!file) return;
        event.preventDefault();
        event.stopPropagation();
        if (!reading) void upload(file);
      },
    };
  }
  return {
    selection,
    reading,
    error,
    upload,
    capture,
    dropHandlers,
    clearError: () => setError(""),
    reset: () => change(null),
  };
}

export function CoverTools({
  cover,
  disabled,
}: {
  cover: ReturnType<typeof useVideoCover>;
  disabled: boolean;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const { reading, selection, error } = cover;
  const busy = disabled || reading;
  return (
    <div className="wc-cover-tools" role="group" aria-label="设置视频封面">
      <div className="wc-cover-copy" aria-live="polite">
        <strong>
          {reading ? "正在处理图片…" : selection ? selection.source + "封面预览" : "作品封面"}
        </strong>
        <span>JPG、PNG、WebP · ≤ {coverFileLimitMB} MB</span>
      </div>
      <input
        hidden
        type="file"
        ref={picker}
        aria-label="选择封面图片"
        accept={coverImageTypes.join(",")}
        disabled={busy}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void cover.upload(file);
        }}
      />
      <div className="wc-cover-buttons">
        <button type="button" disabled={busy} onClick={selection ? cover.reset : cover.capture}>
          {selection ? <Undo2 /> : <ScanLine />}
          {selection ? "返回选帧" : "用当前帧"}
        </button>
        <button
          className="is-upload"
          type="button"
          disabled={busy}
          onClick={() => picker.current?.click()}
        >
          <ImagePlus />
          {selection ? "更换图片" : "上传封面"}
        </button>
      </div>
      {error && (
        <span role="alert">
          {error}
          <button type="button" onClick={cover.clearError}>
            保持原选择
          </button>
        </span>
      )}
    </div>
  );
}
