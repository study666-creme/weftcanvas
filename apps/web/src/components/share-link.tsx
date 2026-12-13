import { Check, Link2, Share2, X } from "lucide-react";
import { useState, useEffect } from "react";
import "./share-link.css";

export function ShareLink({
  href,
  title,
  kind = "作品",
  className = "wc-home-button",
  compact = false,
}: {
  href: string;
  title: string;
  kind?: "画布" | "作品";
  className?: string;
  compact?: boolean;
}) {
  const [status, setStatus] = useState<"copied" | "manual" | null>(null);
  const [native, setNative] = useState(false);
  useEffect(() => {
    setStatus(null);
    try {
      setNative(
        typeof navigator.share === "function" &&
          (!navigator.canShare || navigator.canShare({ title, url: href })),
      );
    } catch {
      setNative(false);
    }
  }, [href, title]);
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus(null), 2400);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(href);
      setStatus("copied");
    } catch {
      setStatus("manual");
    }
  }
  async function share() {
    try {
      await navigator.share({ title, url: href });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) setStatus("manual");
    }
  }
  const label = "复制" + kind + "链接";
  return (
    <div className="wc-work-share">
      <button
        aria-label={label}
        title={label}
        type="button"
        className={className}
        onClick={() => void copy()}
      >
        {status === "copied" ? <Check /> : <Link2 />}
        <span aria-live="polite" className={compact ? "wc-share-compact" : undefined}>
          {status === "copied" ? "链接已复制" : label}
        </span>
      </button>
      {native && (
        <button
          className={className + " wc-work-native"}
          title={"分享" + kind}
          aria-label={"分享" + kind}
          type="button"
          onClick={() => void share()}
        >
          <Share2 />
        </button>
      )}
      {status === "manual" && (
        <div className="wc-share-manual">
          <label>
            手动复制{kind}链接
            <input
              type="text"
              readOnly
              value={href}
              autoFocus
              onFocus={(e) => e.target.select()}
              onClick={(e) => e.currentTarget.select()}
            />
          </label>
          <button type="button" aria-label="关闭链接" onClick={() => setStatus(null)}>
            <X />
          </button>
        </div>
      )}
    </div>
  );
}
