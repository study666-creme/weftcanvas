import { useEffect, useMemo, useState } from "react";

import {
  batchPromptEditableKinds,
  computeBatchPromptBody,
  useCanvasStore,
  type BatchPromptSpec,
} from "../state/canvas-store";
import { useToastStore } from "../state/toast-store";

type BatchPromptMode = BatchPromptSpec["mode"];

const MODES: Array<{ value: BatchPromptMode; label: string }> = [
  { value: "replace", label: "替换" },
  { value: "append", label: "追加" },
  { value: "findReplace", label: "查找替换" },
];

const KIND_LABELS: Record<string, string> = {
  image: "图片",
  video: "视频",
  audio: "音频",
};

/**
 * 框选一批生成节点后的「批量改提示词」弹窗：三种模式（替换 / 追加 / 查找替换），
 * 实时预览将改写的节点数与首个节点的原文对比，应用后整批记为一次撤销。
 */
export function CanvasBatchPromptDialog({
  nodeIds,
  onClose,
  onApplyAndGenerate,
}: {
  nodeIds: string[];
  onClose: () => void;
  /** 提供时在底栏出现「应用并批量生成」：先应用改写，再对同一批节点报价确认。 */
  onApplyAndGenerate?: () => void;
}) {
  const nodes = useCanvasStore((state) => state.nodes);
  const applyBatchPromptEdit = useCanvasStore((state) => state.applyBatchPromptEdit);
  const showToast = useToastStore((state) => state.show);
  const [mode, setMode] = useState<BatchPromptMode>("append");
  const [text, setText] = useState("");
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [applying, setApplying] = useState(false);

  const targets = useMemo(() => {
    const wanted = new Set(nodeIds);
    return nodes.filter(
      (node) => wanted.has(node.id) && batchPromptEditableKinds.has(node.data.kind),
    );
  }, [nodes, nodeIds]);

  const spec: BatchPromptSpec | null = useMemo(() => {
    if (mode === "replace" || mode === "append") {
      if (!text.trim()) return null;
      return { mode, text };
    }
    if (!find) return null;
    return { mode: "findReplace", find, replace };
  }, [find, mode, replace, text]);

  const pendingIds = useMemo(() => {
    if (!spec) return [];
    return targets
      .filter((node) => computeBatchPromptBody(node.data.body ?? "", spec) !== null)
      .map((node) => node.id);
  }, [spec, targets]);

  const preview = useMemo(() => {
    if (!spec) return null;
    const node = targets.find(
      (node) => computeBatchPromptBody(node.data.body ?? "", spec) !== null,
    );
    if (!node) return null;
    const before = node.data.body ?? "";
    return {
      label: node.data.title?.trim() || KIND_LABELS[node.data.kind] || node.data.kind,
      before,
      after: computeBatchPromptBody(before, spec) ?? "",
    };
  }, [spec, targets]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", closeOnEscape, true);
    return () => window.removeEventListener("keydown", closeOnEscape, true);
  }, [onClose]);

  const applyEdits = () => {
    if (!spec || !pendingIds.length || applying) return [];
    setApplying(true);
    try {
      const changed = applyBatchPromptEdit(pendingIds, spec);
      if (changed.length) showToast(`已批量更新 ${changed.length} 个节点的提示词`, "success");
      return changed;
    } finally {
      setApplying(false);
    }
  };

  const apply = () => {
    applyEdits();
    onClose();
  };

  const applyAndGenerate = () => {
    applyEdits();
    onApplyAndGenerate?.();
    onClose();
  };

  return (
    <div className="wc-batch-prompt-backdrop" onPointerDown={onClose}>
      <div
        className="wc-batch-prompt-dialog"
        role="dialog"
        aria-label="批量改提示词"
        onPointerDown={(event) => event.stopPropagation()}
        data-wc-block-canvas-shortcuts
      >
        <header className="wc-batch-prompt-head">
          <h2>批量改提示词</h2>
          <span className="wc-batch-prompt-count">
            {targets.length
              ? `${targets.length} 个生成节点可改写`
              : "选中的节点里没有可改提示词的生成节点"}
          </span>
        </header>

        <div className="wc-batch-prompt-modes" role="radiogroup" aria-label="改写方式">
          {MODES.map((item) => (
            <button
              key={item.value}
              type="button"
              role="radio"
              aria-checked={mode === item.value}
              className={mode === item.value ? "is-active" : undefined}
              onClick={() => setMode(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        {mode === "findReplace" ? (
          <div className="wc-batch-prompt-fields">
            <label>
              <span>查找</span>
              <textarea
                value={find}
                onChange={(event) => setFind(event.target.value)}
                rows={2}
                placeholder="要被替换的原文片段"
                autoFocus
              />
            </label>
            <label>
              <span>替换为</span>
              <textarea
                value={replace}
                onChange={(event) => setReplace(event.target.value)}
                rows={2}
                placeholder="留空即删除该片段"
              />
            </label>
          </div>
        ) : (
          <label className="wc-batch-prompt-fields">
            <span>
              {mode === "replace" ? "新提示词（整批覆盖）" : "追加内容（拼到每条原文末尾）"}
            </span>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={5}
              placeholder={
                mode === "replace" ? "输入整批统一使用的提示词" : "例如：电影感打光，8K，细腻质感"
              }
              autoFocus
            />
          </label>
        )}

        {preview ? (
          <div className="wc-batch-prompt-preview">
            <span className="wc-batch-prompt-preview-label">预览 · {preview.label}</span>
            <p className="wc-batch-prompt-preview-before">{preview.before || "（空）"}</p>
            <p className="wc-batch-prompt-preview-after">{preview.after || "（空）"}</p>
          </div>
        ) : null}

        <footer className="wc-batch-prompt-foot">
          <button type="button" onClick={onClose}>
            取消
          </button>
          {onApplyAndGenerate ? (
            <button
              type="button"
              className="is-primary"
              disabled={!pendingIds.length || applying}
              onClick={applyAndGenerate}
            >
              {pendingIds.length ? `应用并批量生成 →` : "没有要改写的内容"}
            </button>
          ) : null}
          <button
            type="button"
            className={onApplyAndGenerate ? undefined : "is-primary"}
            disabled={!pendingIds.length || applying}
            onClick={apply}
          >
            {pendingIds.length ? `应用到 ${pendingIds.length} 个节点` : "没有要改写的内容"}
          </button>
        </footer>
      </div>
    </div>
  );
}
