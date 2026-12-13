import { useEffect, useRef, useState } from "react";

import {
  acquireBoundedImageDetailed,
  releaseBoundedImage,
  type ImageLoadPriority,
  type LoadedImageAsset,
} from "../lib/bounded-image-loader";
import { decideImageLoadOutcome } from "../lib/image-load-recovery";

export type BoundedImageState = {
  asset: LoadedImageAsset | null;
  /** The actual request that produced asset; may trail src during a level swap. */
  loadedSrc: string | null;
  loading: boolean;
  error: boolean;
};

export function useBoundedImage(
  src: string | null | undefined,
  options: {
    priority?: ImageLoadPriority;
    credentials?: RequestCredentials;
    preferNative?: boolean;
    /** Hold the last decoded level while another resolution of this exact image loads. */
    continuityKey?: string;
  } = {},
): BoundedImageState {
  const priority = options.priority ?? "normal";
  const credentials = options.credentials;
  const preferNative = options.preferNative ?? false;
  const [loaded, setLoaded] = useState<{
    asset: LoadedImageAsset;
    src: string;
    key?: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const continuityKey = options.continuityKey;
  const retained = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      if (retained.current) releaseBoundedImage(retained.current);
      retained.current = null;
    };
  }, [continuityKey]);

  useEffect(() => {
    if (!src) {
      if (retained.current) releaseBoundedImage(retained.current);
      retained.current = null;
      setLoaded(null);
      setLoading(false);
      setError(false);
      return;
    }
    // Hovering should reprioritize a pending decode, not release and
    // re-request a frame we already have on screen.
    if (continuityKey && retained.current === src) {
      setLoading(false);
      setError(false);
      return;
    }
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;
    let holding = false;

    // 释放当前请求引用：重试前先松手，下一次 acquire 才会是全新请求，而不是
    // 复用已经 settle 的旧条目。
    const release = () => {
      if (!holding) return;
      holding = false;
      releaseBoundedImage(src);
    };

    const load = () => {
      holding = true;
      void acquireBoundedImageDetailed(src, { priority, credentials, preferNative })
        .then((result) => {
          if (!active) return;
          const decision = decideImageLoadOutcome(result, retryAttempt);
          if (decision.action === "show") {
            setLoading(false);
            setError(false);
            if (continuityKey) {
              const previous = retained.current;
              retained.current = src;
              holding = false;
              if (previous) releaseBoundedImage(previous);
            }
            setLoaded({ asset: decision.asset, src, key: continuityKey });
            return;
          }
          if (decision.action === "error") {
            setLoading(false);
            setError(true);
            return;
          }
          if (decision.action === "retry") {
            retryAttempt += 1;
            // 保持 loading 态（不闪错误），退避后自动重新请求。
            release();
            retryTimer = setTimeout(() => {
              retryTimer = null;
              if (active) load();
            }, decision.delayMs);
            return;
          }
          // ignore：请求被取消，交给清理逻辑，不改状态。
        })
        .catch(() => {
          if (!active) return;
          setLoading(false);
          setError(true);
        });
    };

    if (!retained.current) setLoaded(null);
    setError(false);
    setLoading(true);
    load();
    return () => {
      active = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      release();
    };
  }, [src, priority, credentials, preferNative, continuityKey]);

  // Never paint (or cache) the preceding image against a replacement node,
  // even for the render before effect cleanup.
  const visible =
    src && loaded && (continuityKey ? loaded.key === continuityKey : loaded.src === src)
      ? loaded
      : null;
  return { asset: visible?.asset ?? null, loadedSrc: visible?.src ?? null, loading, error };
}
