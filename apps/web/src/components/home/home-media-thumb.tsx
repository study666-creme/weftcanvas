import {
  memo,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { CanvasMedia } from "@weftcanvas/contracts";
import { AudioLines, ImageOff, Play } from "lucide-react";

import { mediaContentPath } from "../../lib/api-client";
import { prefersInstantMotion } from "../../lib/motion-preference";
import { formatDuration, type HomeWorkKind } from "../../lib/home-data";
import {
  ensureLocalThumbBlob,
  readStoredThumbBlob,
  rememberVideoFrame,
  thumbKey,
} from "../../lib/local-media-thumb";
import { MEDIA_STORE_NAME, openMediaDatabase } from "../../lib/media-database";
import {
  acquireMediaObjectUrl,
  mediaObjectUrlKey,
  releaseMediaObjectUrl,
} from "../../lib/media-object-url-cache";

type StoredMediaRecord = CanvasMedia & { blob?: Blob };

/** 直接读媒体库（不经 media-store，避免把项目库/资产库/上传链路拉进主页分包）。 */
async function readStoredMedia(id: string) {
  if (typeof indexedDB === "undefined") return null;
  const database = await openMediaDatabase();
  return new Promise<StoredMediaRecord | null>((resolve, reject) => {
    const request = database
      .transaction(MEDIA_STORE_NAME, "readonly")
      .objectStore(MEDIA_STORE_NAME)
      .get(id);
    request.onsuccess = () => resolve((request.result as StoredMediaRecord | undefined) ?? null);
    request.onerror = () => reject(request.error ?? new Error("媒体读取失败"));
  });
}

function remoteMediaId(media: CanvasMedia) {
  const durable = media.serverId && !media.serverId.startsWith("phm_") ? media.serverId : null;
  return durable ?? (media.source === "server" ? media.id : null);
}

export type HomeMediaState = "idle" | "loading" | "ready" | "missing";

/**
 * 缺失原因，用来把「本地没缓存」和「云端取不回来」分开讲：
 * - local：本地 IndexedDB 没有字节，且没有可回源的服务端地址；
 * - remote：地址取到了，但真正加载（<img>/<video>）失败——通常是服务端 5xx、
 *   上游文件过期，或浏览器解不了这个编码。
 */
export type HomeMediaMissingReason = "local" | "remote" | null;

/**
 * 主页媒体地址：本地 IndexedDB 优先（objectURL 引用计数与画布共享），未命中再回落
 * 同源受保护的服务端地址。`thumb` 时图片走画布同款 L1 缩略缓存（`<mediaId>@1`），
 * 缩略字节落盘复用；预览大图时取原始字节。音频不读字节（用播放器时才需要地址）。
 *
 * 失败后可以调用 `retry()` 原地重试：清掉这次取到的地址并让 effect 重跑一遍。
 * 以前没有这个入口，一次瞬时失败就会在资产库里留下永久的灰块，只能整页刷新。
 */
export function useHomeMediaSource(
  media: CanvasMedia | null,
  kind: HomeWorkKind | null,
  { thumb, enabled = true }: { thumb: boolean; enabled?: boolean },
) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<HomeMediaState>("idle");
  const [missingReason, setMissingReason] = useState<HomeMediaMissingReason>(null);
  // 每次 retry 自增，作为 effect 的额外依赖；地址是 state，effect 必须重跑才能重新读。
  const [attempt, setAttempt] = useState(0);
  // 当前 url 是本地 blob 还是服务端地址：onError 时据此判断该怪谁。
  const sourceRef = useRef<"local" | "remote" | null>(null);
  const wantsBytes = Boolean(media && kind && enabled && !(thumb && kind === "audio"));

  useEffect(() => {
    if (!wantsBytes || !media || !kind) {
      setUrl(null);
      setState("idle");
      setMissingReason(null);
      sourceRef.current = null;
      return;
    }
    let active = true;
    const thumbImage = thumb && kind === "image";
    const cacheKey = mediaObjectUrlKey(media.id, thumbImage ? 1 : undefined);
    const remoteId = remoteMediaId(media);
    const serverUrl = remoteId
      ? mediaContentPath(remoteId, undefined, thumbImage ? { variant: "thumb" } : undefined)
      : null;
    setState("loading");
    setUrl(null);
    setMissingReason(null);
    void acquireMediaObjectUrl(cacheKey, async () => {
      if (thumbImage) {
        const preview = await readStoredThumbBlob(thumbKey(media.id, 1));
        if (preview) return preview;
      }
      const stored = await readStoredMedia(media.id);
      const blob = stored?.blob ?? null;
      if (!blob) return null;
      if (thumbImage) {
        const small = await ensureLocalThumbBlob(stored ?? media, blob, 1);
        if (small) return small;
      }
      return blob;
    })
      .then((objectUrl) => {
        if (!active) return;
        const next = objectUrl ?? serverUrl;
        sourceRef.current = objectUrl ? "local" : serverUrl ? "remote" : null;
        setUrl(next);
        setState(next ? "ready" : "missing");
        if (!next) setMissingReason("local");
      })
      .catch(() => {
        if (!active) return;
        sourceRef.current = serverUrl ? "remote" : null;
        setUrl(serverUrl);
        setState(serverUrl ? "ready" : "missing");
        if (!serverUrl) setMissingReason("local");
      });
    return () => {
      active = false;
      releaseMediaObjectUrl(cacheKey);
    };
    // media 对象每次渲染可能是新引用，按身份字段订阅即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsBytes, kind, thumb, media?.id, media?.serverId, media?.source, attempt]);

  return {
    url,
    state,
    missingReason,
    /** 加载失败（404/5xx/解码失败）时落到缺失态，并记下是本地还是云端的问题。 */
    markMissing: () => {
      setMissingReason(sourceRef.current === "local" ? "local" : "remote");
      setState("missing");
    },
    /** 原地重试：清地址、重跑一次读取。资产库的灰块与预览都挂了这个入口。 */
    retry: () => {
      sourceRef.current = null;
      setUrl(null);
      setMissingReason(null);
      setState("loading");
      setAttempt((value) => value + 1);
    },
  };
}

/**
 * 主页缩略图：进入视口才读取；视频悬停才播放，音频只画波形图标——
 * 主页不解码任何不可见的媒体。
 */
export const HomeMediaThumb = memo(function HomeMediaThumb({
  media,
  kind,
  alt = "",
  eager = false,
  hoverPlay = true,
  showBadge = true,
  retryInPreview = false,
}: {
  media: CanvasMedia;
  kind: HomeWorkKind;
  alt?: string;
  eager?: boolean;
  hoverPlay?: boolean;
  showBadge?: boolean;
  /** History has a full preview with a retry action. Keep the entire tile clickable. */
  retryInPreview?: boolean;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(eager);
  const { url, state, missingReason, markMissing, retry } = useHomeMediaSource(media, kind, {
    thumb: true,
    enabled: visible,
  });

  useEffect(() => {
    if (visible) return;
    const host = hostRef.current;
    if (!host || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(host);
    return () => observer.disconnect();
  }, [visible]);

  const duration = formatDuration(media.durationMs);

  const startPreview = () => {
    const video = videoRef.current;
    if (!hoverPlay || !video || prefersInstantMotion()) return;
    void video.play().catch(() => undefined);
  };
  const stopPreview = () => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    try {
      video.currentTime = 0;
    } catch {
      // 元数据未就绪时重置时间会抛错，忽略即可。
    }
  };

  // 瓦片本身是嵌在卡片 <button> 里的，这里不能再放 <button>（非法嵌套会让
  // 点击落到外层）。用 role=button 的 span，并阻断冒泡，避免顺带打开预览。
  const retryOnActivate = (event: ReactMouseEvent | ReactKeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    retry();
  };

  const missingHint =
    missingReason === "local"
      ? "这份文件只登记在这个浏览器里，没有留下字节，云端也没有可回源的地址"
      : missingReason === "remote"
        ? "云端暂时取不到这份文件（可能是上游存储抖动或文件已过期）"
        : "素材在当前浏览器里不可用";

  return (
    <span
      ref={hostRef}
      className={`wc-home-thumb is-${kind} is-${kind === "audio" ? "ready" : state}`}
      onPointerEnter={kind === "video" ? startPreview : undefined}
      onPointerLeave={kind === "video" ? stopPreview : undefined}
    >
      {kind === "audio" ? (
        <span className="wc-home-thumb-audio" aria-hidden="true">
          <AudioLines />
        </span>
      ) : state === "missing" && retryInPreview ? (
        <span className="wc-home-thumb-missing" title={missingHint}>
          <ImageOff aria-hidden="true" />
          <small>打开作品查看详情</small>
        </span>
      ) : state === "missing" ? (
        <span
          className="wc-home-thumb-missing"
          role="button"
          tabIndex={0}
          title={`${missingHint}；点此重试`}
          onClick={retryOnActivate}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") retryOnActivate(event);
          }}
        >
          <ImageOff aria-hidden="true" />
          <small>点此重试</small>
        </span>
      ) : url && kind === "image" ? (
        <img
          src={url}
          alt={alt}
          decoding="async"
          loading="lazy"
          draggable={false}
          onError={markMissing}
        />
      ) : url && kind === "video" ? (
        <video
          ref={videoRef}
          src={url}
          muted
          loop
          playsInline
          preload="metadata"
          aria-label={alt || undefined}
          onLoadedData={(event) => void rememberVideoFrame(media.id, event.currentTarget)}
          onError={markMissing}
        />
      ) : null}
      {showBadge && kind !== "image" ? (
        <span className="wc-home-thumb-badge" aria-hidden="true">
          {kind === "video" ? <Play /> : <AudioLines />}
          {duration ? <span>{duration}</span> : null}
        </span>
      ) : null}
    </span>
  );
});
