import { ArrowLeft, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { prefersInstantMotion } from "../../lib/motion-preference";
import "../../screening.css";

type Props = {
  title: string;
  children: ReactNode;
  busy?: boolean;
  onClose: () => void;
  onBack?: () => void;
  onCancel?: () => void;
  onStep?: (delta: 1 | -1) => void;
};

/** A native dialog keeps focus, scrolling and keyboard actions in the active artwork. */
export function ArtworkDialog({
  title,
  children,
  busy = false,
  onClose,
  onBack,
  onCancel,
  onStep,
}: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const timer = useRef(0);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    const node = box.current!;
    node.showModal();
    return () => {
      window.clearTimeout(timer.current);
      node.close();
    };
  }, []);
  function close() {
    if (closing || busy) return;
    if (prefersInstantMotion()) return onClose();
    setClosing(true);
    timer.current = window.setTimeout(onClose, 140);
  }
  return (
    <dialog
      aria-modal="true"
      ref={box}
      aria-label={title}
      className={"wc-screening" + (onBack ? " is-workflow" : "") + (closing ? " is-closing" : "")}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) (onCancel ?? onBack ?? close)();
      }}
      onKeyDown={(event) => {
        if (onStep && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
          event.preventDefault();
          onStep(event.key === "ArrowRight" ? 1 : -1);
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="wc-screen-shell">
        <header>
          {onBack && (
            <button className="wc-home-button" type="button" onClick={onBack} disabled={busy}>
              <ArrowLeft />
              返回作品
            </button>
          )}
          <strong>{title}</strong>
          {onBack && <span>只读</span>}
          <button
            type="button"
            className="wc-home-icon-button"
            aria-label="关闭作品"
            disabled={busy}
            onClick={close}
          >
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
