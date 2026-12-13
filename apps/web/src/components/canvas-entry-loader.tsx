import { LoaderCircle, Network } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  CANVAS_BOOT_BACKGROUND_TIMEOUT_MS,
  CANVAS_BOOT_HARD_TIMEOUT_MS,
  CANVAS_BOOT_MIN_VISIBLE_MS,
  getCanvasBootSnapshot,
  type CanvasBootCatalogStatus,
  type CanvasBootIdentityStatus,
} from "../lib/canvas-boot";

import { prefersInstantMotion } from "../lib/motion-preference";

const stageCopy = {
  workspace: "构建画布视图",
  identity: "恢复创作现场",
  catalog: "连接生成能力",
  finalizing: "整理项目节点",
} as const;

export function CanvasEntryLoader({
  projectName,
  workspaceReady,
  identityStatus,
  catalogStatuses,
  onFinished,
}: {
  projectName?: string;
  workspaceReady?: boolean;
  identityStatus?: CanvasBootIdentityStatus;
  catalogStatuses?: readonly CanvasBootCatalogStatus[];
  onFinished?: () => void;
}) {
  const resolvedProjectName = projectName ?? "";
  const resolvedWorkspaceReady = workspaceReady ?? false;
  const resolvedIdentityStatus: CanvasBootIdentityStatus = identityStatus ?? "loading";
  const resolvedCatalogStatuses: readonly CanvasBootCatalogStatus[] = catalogStatuses ?? [];
  const [instant] = useState(prefersInstantMotion);
  const startedAtRef = useRef(Date.now());
  const highestTargetRef = useRef(8);
  const [elapsedMs, setElapsedMs] = useState(0);
  const snapshot = getCanvasBootSnapshot({
    workspaceReady: resolvedWorkspaceReady,
    identityStatus: resolvedIdentityStatus,
    catalogStatuses: resolvedCatalogStatuses,
    elapsedMs,
  });
  highestTargetRef.current = Math.max(highestTargetRef.current, snapshot.targetProgress);
  const exitReady = snapshot.canFinish && (instant || elapsedMs >= CANVAS_BOOT_MIN_VISIBLE_MS);
  const displayProgress = exitReady ? 100 : highestTargetRef.current;

  // The only time-dependent decisions are these three deadlines. Never wake
  // React 25 times/s while the graph is mounting and its previews are decoding.
  useEffect(() => {
    if (exitReady) return;
    const deadline = [
      CANVAS_BOOT_MIN_VISIBLE_MS,
      CANVAS_BOOT_BACKGROUND_TIMEOUT_MS,
      CANVAS_BOOT_HARD_TIMEOUT_MS,
    ].find((ms) => ms > elapsedMs);
    if (!deadline) return;
    const id = window.setTimeout(
      () => {
        setElapsedMs(Math.max(deadline, Date.now() - startedAtRef.current));
      },
      Math.max(0, deadline - (Date.now() - startedAtRef.current)),
    );
    return () => window.clearTimeout(id);
  }, [elapsedMs, exitReady]);

  useEffect(() => {
    if (!exitReady || !onFinished) return;
    if (instant) return onFinished();
    const id = window.setTimeout(onFinished, 170);
    return () => window.clearTimeout(id);
  }, [exitReady, instant, onFinished]);

  const projectLabel = resolvedProjectName.trim() || "当前项目";
  const statusLabel =
    exitReady && resolvedWorkspaceReady ? "画布已就绪" : stageCopy[snapshot.stage];
  const detailLabel = !resolvedWorkspaceReady
    ? "正在载入工作区"
    : snapshot.catalogsReady
      ? "已检查创作能力"
      : "创作能力在后台同步";

  return (
    <section
      className={`wc-canvas-entry-loader ${exitReady ? "is-leaving" : ""}`}
      aria-label="正在进入画布"
      aria-busy={!exitReady}
      data-stage={snapshot.stage}
    >
      <div className="wc-canvas-entry-loader-grid" aria-hidden="true">
        <span className="wc-canvas-entry-loader-gridline is-horizontal" />
        <span className="wc-canvas-entry-loader-gridline is-vertical" />
        <span className="wc-canvas-entry-loader-node is-origin" />
        <span className="wc-canvas-entry-loader-node is-upper" />
        <span className="wc-canvas-entry-loader-node is-lower" />
        <span className="wc-canvas-entry-loader-link is-upper" />
        <span className="wc-canvas-entry-loader-link is-lower" />
      </div>

      <header className="wc-canvas-entry-loader-brand">
        <span className="wc-canvas-entry-loader-mark">
          <img src="/weftcanvas-logo-ui.webp" alt="" aria-hidden="true" />
        </span>
        <span>
          <strong>纬线</strong>
          <small>Weftcanvas</small>
        </span>
      </header>

      <div className="wc-canvas-entry-loader-content">
        <span className="wc-canvas-entry-loader-eyebrow">工作区 / {projectLabel}</span>
        <div className="wc-canvas-entry-loader-title-row">
          <h1>正在打开画布</h1>
          <strong>{displayProgress}%</strong>
        </div>
        <div
          className="wc-canvas-entry-loader-progress"
          role="progressbar"
          aria-label="画布进入进度"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={displayProgress}
        >
          <i>
            <span style={{ transform: `scaleX(${displayProgress / 100})` }} />
          </i>
        </div>
        <div className="wc-canvas-entry-loader-status" aria-live="polite">
          <span className="wc-canvas-entry-loader-status-icon">
            {exitReady ? (
              <Network aria-hidden="true" />
            ) : (
              <LoaderCircle aria-hidden="true" className="is-spinning" />
            )}
          </span>
          <span>
            <strong>{statusLabel}</strong>
            <small>{detailLabel}</small>
          </span>
        </div>
      </div>

      <footer className="wc-canvas-entry-loader-meta">
        <span>{resolvedWorkspaceReady ? "工作区已载入" : "正在恢复工作区"}</span>
        <span aria-hidden="true" />
        <span>准备进入工作区</span>
      </footer>
    </section>
  );
}
