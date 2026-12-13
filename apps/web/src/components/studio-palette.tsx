import { Check, Palette } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useUiPreferencesStore, type ColorScheme } from "../state/ui-preferences-store";

export const studioSchemes = [
  { id: "graphite", label: "石墨", ink: "#f0f0f1", paper: "#313339" },
  { id: "iris", label: "鸢尾", ink: "#b0aaff", paper: "#4640db" },
  { id: "orbit", label: "月岩", ink: "#a6dbf9", paper: "#204059" },
  { id: "ink", label: "墨黑", ink: "#787e89", paper: "#040406" },
  { id: "clay", label: "素陶", ink: "#f1c794", paper: "#805731" },
  { id: "soda", label: "糖彩", ink: "#ff9db6", paper: "#bb2c66" },
] as const satisfies readonly { id: ColorScheme; label: string; ink: string; paper: string }[];

/** Use the browser top layer so the same picker works inside the login dialog
 * and either toolbar. No listeners, positioning reads or canvas imports at rest. */
export function StudioPalette() {
  const scheme = useUiPreferencesStore((state) => state.colorScheme);
  const setScheme = useUiPreferencesStore((state) => state.setColorScheme);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const [fallbackOpen, setFallbackOpen] = useState(false);

  useEffect(() => {
    if (!fallbackOpen) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && !menu.current?.parentElement?.contains(event.target)) {
        setFallbackOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
    };
  }, [fallbackOpen]);

  const close = () => {
    menu.current?.hidePopover?.();
    setFallbackOpen(false);
    button.current?.focus({ preventScroll: true });
  };

  return (
    <div className="wc-studio-palette">
      <button
        ref={button}
        type="button"
        className="wc-studio-palette-trigger"
        aria-label="切换配色"
        aria-description={`当前配色：${studioSchemes.find((s) => s.id === scheme)?.label}`}
        popoverTarget={id}
        onKeyDown={(event) => {
          if (fallbackOpen && event.key === "Escape") {
            event.stopPropagation();
            close();
          }
        }}
        onClick={(event) => {
          const panel = menu.current;
          if (!panel) return;
          const { bottom, right } = event.currentTarget.getBoundingClientRect();
          panel.style.top = `${bottom + 8}px`;
          panel.style.right = `${Math.max(10, Math.min(innerWidth - right, innerWidth - 188))}px`;
          if (!panel.showPopover) setFallbackOpen((open) => !open);
        }}
      >
        <Palette aria-hidden="true" />
      </button>
      <div
        ref={menu}
        id={id}
        className="wc-studio-swatches"
        data-open={fallbackOpen || undefined}
        role="group"
        popover="auto"
        aria-label="配色方案"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            close();
          }
        }}
      >
        {studioSchemes.map(({ id: value, label, ink, paper }) => (
          <button
            type="button"
            key={value}
            aria-pressed={scheme === value}
            onClick={() => {
              setScheme(value);
              close();
            }}
          >
            <span
              aria-hidden="true"
              style={{ background: `linear-gradient(125deg, ${ink} 50%, ${paper} 50%)` }}
            />
            {label}
            {scheme === value ? <Check aria-hidden="true" /> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
