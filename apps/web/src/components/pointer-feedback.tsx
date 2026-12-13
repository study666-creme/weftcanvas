import { useEffect, useRef } from "react";

/** A single short, non-interactive pulse. AppCursor owns pointer rendering. */
const INTERACTIVE_SELECTOR = [
  "button",
  "a[href]",
  "input",
  "select",
  "textarea",
  "[role='button']",
  "[role='menuitem']",
  "[role='tab']",
  "[role='option']",
  ".react-flow__node",
  ".react-flow__edge",
  ".react-flow__handle",
  ".wc-clip",
  ".wc-clip-asset-row",
].join(",");

const RING_DURATION_MS = 320;

export function PointerFeedback() {
  const ringRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const ring = ringRef.current;
    if (!ring) return;
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");

    let lastTarget: Element | null = null;
    let hideFrame: number | null = null;

    const stroke = ring.firstElementChild;
    let ripple: Animation | undefined;
    const pulse = (x: number, y: number, variant: "is-enter" | "is-press") => {
      if (preference?.matches) return;
      if (hideFrame !== null) window.clearTimeout(hideFrame);
      // A forced layout here also flushed any pending node/toolbar changes.
      // Restart just this one compositor animation, with no geometry reads.
      ripple?.cancel();
      const pressed = variant === "is-press";
      ring.classList.toggle("is-enter", !pressed);
      ring.classList.toggle("is-press", pressed);
      ring.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      ripple = stroke?.animate(
        [
          { opacity: pressed ? 0.78 : 0.5, transform: pressed ? "scale(.34)" : "scale(.55)" },
          { opacity: 0, transform: pressed ? "scale(1.5)" : "scale(1.18)" },
        ],
        { duration: pressed ? 260 : RING_DURATION_MS, easing: "cubic-bezier(.22,.8,.3,1)" },
      );
      hideFrame = window.setTimeout(() => {
        ring.classList.remove("is-enter", "is-press");
        hideFrame = null;
      }, RING_DURATION_MS);
    };

    const over = (event: PointerEvent) => {
      if (event.buttons) return;
      const target =
        event.target instanceof Element ? event.target.closest(INTERACTIVE_SELECTOR) : null;
      if (target === lastTarget) return;
      lastTarget = target;
      if (!target) return;
      pulse(event.clientX, event.clientY, "is-enter");
    };

    const down = (event: PointerEvent) => {
      const target =
        event.target instanceof Element ? event.target.closest(INTERACTIVE_SELECTOR) : null;
      if (!target) return;
      pulse(event.clientX, event.clientY, "is-press");
    };

    const leave = () => {
      lastTarget = null;
    };

    window.addEventListener("pointerover", over, { passive: true });
    window.addEventListener("pointerdown", down, { passive: true, capture: true });
    document.addEventListener("mouseleave", leave, { passive: true });
    return () => {
      window.removeEventListener("pointerover", over);
      window.removeEventListener("pointerdown", down, true);
      document.removeEventListener("mouseleave", leave);
      ripple?.cancel();
      if (hideFrame !== null) window.clearTimeout(hideFrame);
    };
  }, []);

  return (
    <span ref={ringRef} className="wc-pointer-pulse" data-testid="pointer-pulse" aria-hidden="true">
      <span className="wc-pointer-pulse-ring" />
    </span>
  );
}
