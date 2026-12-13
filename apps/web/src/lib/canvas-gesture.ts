/** The hand tool can stay pinned indefinitely. Only a live gesture defers paint. */
const WORKSPACE_SELECTOR = ".wc-workspace";

/** 手势判断的最小契约：只看类名，便于在没有 DOM 的测试里替换。 */
export type ClassListLike = { contains(name: string): boolean };

/** 观察目标的最小契约（MutationObserver 兼容子集）。 */
export type ClassObserverLike = {
  observe(target: object, options: { attributes: true; attributeFilter: string[] }): void;
};

export function classListIsMoving(classList: ClassListLike | null | undefined): boolean {
  return !!classList?.contains("is-viewport-moving");
}

export function workspaceIsMoving(): boolean {
  const workspace =
    typeof document === "undefined" ? null : document.querySelector(WORKSPACE_SELECTOR);
  return classListIsMoving(workspace?.classList);
}

/**
 * 监听画布手势类名的移除；手势一结束就回调一次，让背景层按最新视口补画。
 * 返回取消监听的函数。`MutationObserver` / 画布元素不可用时退化为空实现
 * （只损失这一次补画，不影响手势期间的正确性）。
 */
export function observeWorkspaceGestureEnd(onSettle: () => void): () => void {
  if (typeof MutationObserver === "undefined" || typeof document === "undefined") {
    return () => undefined;
  }
  const workspace = document.querySelector(WORKSPACE_SELECTOR);
  if (!workspace) return () => undefined;
  let moving = classListIsMoving(workspace.classList);
  const observer = new MutationObserver(() => {
    const wasMoving = moving;
    moving = classListIsMoving(workspace.classList);
    if (wasMoving && !moving) onSettle();
  });
  observer.observe(workspace, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}
