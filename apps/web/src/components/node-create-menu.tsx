import type { CanvasNodeKind } from "@weftcanvas/contracts";
import { Plus, Puzzle } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useCreatableNodeDefinitions } from "../lib/node-registry";

/** Hover previews without stealing focus. A click pins the menu for touch
 * or slower aiming. Keep the hit area live across short diagonal crossings. */
export function NodeCreateMenu({ onCreate }: { onCreate: (kind: CanvasNodeKind) => void }) {
  const creatableNodes = useCreatableNodeDefinitions();
  const id = useId();
  const host = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [mode, setMode] = useState<"closed" | "hover" | "pinned">("closed");
  const open = mode !== "closed";
  const focusIndex = useRef<number | null>(null);
  const items = () =>
    Array.from(host.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
  const focusItem = (index: number) => {
    const all = items();
    all[(index + all.length) % all.length]?.focus({ preventScroll: true });
  };

  const cancelLeave = () => window.clearTimeout(timer.current);
  const dismiss = () => {
    cancelLeave();
    setMode("closed");
  };
  useLayoutEffect(() => {
    if (open && focusIndex.current !== null) focusItem(focusIndex.current);
    focusIndex.current = null;
  }, [mode]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (e.target instanceof Node && !host.current?.contains(e.target)) dismiss();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (host.current?.contains(document.activeElement)) {
        e.preventDefault();
        e.stopPropagation();
        button.current?.focus({ preventScroll: true });
      }
      dismiss();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("keydown", escape, true);
    return () => {
      cancelLeave();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  const navigate = (index: number) => {
    cancelLeave();
    if (open) focusItem(index);
    else focusIndex.current = index;
    setMode("pinned");
  };
  return (
    <div
      className="wc-create-rail-plus-wrapper"
      ref={host}
      data-open={open}
      onPointerEnter={(e) => {
        if (e.pointerType === "touch" || e.buttons) return;
        cancelLeave();
        setMode((current) => (current === "closed" ? "hover" : current));
      }}
      onPointerLeave={() => {
        if (mode !== "hover") return;
        cancelLeave();
        timer.current = window.setTimeout(dismiss, 145);
      }}
      onKeyDown={(e) => {
        const current = items().indexOf(e.target as HTMLButtonElement);
        const last = creatableNodes.length - 1;
        let index;
        if (e.key === "ArrowDown" || e.key === "ArrowRight") index = current + 1;
        else if (e.key === "ArrowUp" || e.key === "ArrowLeft")
          index = current < 0 ? last : current - 1;
        else if (e.key === "Home") index = 0;
        else if (e.key === "End") index = last;
        else return;
        e.preventDefault();
        e.stopPropagation();
        navigate(index);
      }}
    >
      <button
        type="button"
        ref={button}
        className="wc-create-rail-plus"
        aria-label="添加节点"
        aria-haspopup="menu"
        aria-controls={id}
        aria-expanded={open}
        title="添加节点"
        onClick={(e) => {
          if (mode === "pinned") dismiss();
          else if (e.detail === 0) navigate(0);
          else {
            cancelLeave();
            setMode("pinned");
          }
        }}
      >
        <Plus aria-hidden="true" />
      </button>
      <div
        id={id}
        inert={!open}
        aria-hidden={!open}
        className="wc-create-rail-popover"
        role="menu"
        aria-label="节点类型"
      >
        <div className="wc-node-picker-heading" aria-hidden="true">
          <span className="wc-node-picker-heading-mark">
            <Plus />
          </span>
          <span className="wc-node-picker-heading-copy">
            <strong>添加节点</strong>
            <small>选一个类型放到画布中心</small>
          </span>
        </div>
        <div className="wc-node-picker-grid" role="group" aria-label="节点类型">
          {creatableNodes.map((definition, index) => {
            const Icon = definition.icon ?? Puzzle;
            const label = definition.label();
            return (
              <button
                key={definition.kind}
                type="button"
                role="menuitem"
                className="wc-node-picker-tile"
                data-kind={definition.kind}
                aria-label={`添加${label}`}
                style={{ animationDelay: `${Math.min(index, 8) * 16}ms` }}
                tabIndex={-1}
                onClick={(event) => {
                  dismiss();
                  if (event.detail === 0) button.current?.focus({ preventScroll: true });
                  else event.currentTarget.blur();
                  onCreate(definition.kind);
                }}
              >
                <span className="wc-node-picker-tile-icon" aria-hidden="true">
                  <Icon />
                </span>
                <span className="wc-node-picker-tile-label">{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
