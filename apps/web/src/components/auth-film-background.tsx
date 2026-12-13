import { Pause, Play, SkipForward } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { pickRandomAuthFilmSegment, type AuthFilmSegment } from "../lib/auth-film-background";
import { prefersInstantMotion } from "../lib/motion-preference";

function canAnimate() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !connection?.saveData && !prefersInstantMotion();
}

/** Only one decoder. Hold its last frame while the next lightweight poster
 * dissolves over it, then start the new movie from that exact frame. */
export function AuthFilmBackground() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [enabled, setEnabled] = useState(canAnimate);
  const [segment, setSegment] = useState(() => pickRandomAuthFilmSegment());
  const [incoming, setIncoming] = useState<AuthFilmSegment | null>(null);
  const [paused, setPaused] = useState(false);
  const [ready, setReady] = useState(false);
  const [formats] = useState(() =>
    document.createElement("video").canPlayType('video/mp4; codecs="avc1.640028"')
      ? ["mp4", "webm"]
      : ["webm", "mp4"],
  );
  const [format, setFormat] = useState(0);
  const src = enabled && formats[format] ? segment.src + "." + formats[format] : null;

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => {
      setEnabled(canAnimate());
      setIncoming(null);
      setReady(false);
    };
    preference.addEventListener("change", change);
    return () => preference.removeEventListener("change", change);
  }, []);

  // On a warm cache hit (including an immediate network failure) Chromium can
  // settle before hydration or without dispatching an error event to React.
  // Guard by *element*: an old play promise must not advance the next segment.
  const failed = useCallback(
    (video: HTMLVideoElement) => {
      if (videoRef.current !== video) return;
      setReady(false);
      setFormat((current) => (current === format ? current + 1 : current));
    },
    [format],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const sync = () => {
      if (video.error) return failed(video);
      if (paused || incoming || document.hidden) video.pause();
      else if (video.paused && !video.ended) {
        void video.play().catch((error: unknown) => {
          // Autoplay restrictions or a deliberate pause are not codec errors.
          if (video.error || (error instanceof DOMException && error.name === "NotSupportedError"))
            failed(video);
        });
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("pointerdown", sync, { passive: true });
    return () => {
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pointerdown", sync);
    };
  }, [src, paused, incoming, failed]);

  const next = () => {
    if (!incoming) setIncoming(pickRandomAuthFilmSegment(segment.src));
  };
  const commit = useCallback(() => {
    if (!incoming) return;
    setReady(false);
    setFormat(0);
    setSegment(incoming);
    setIncoming(null);
  }, [incoming]);

  useEffect(() => {
    if (!incoming) return;
    // Styles can be disabled and a poster request can stall. Neither should
    // strand the previous movie on its final frame or disable Next forever.
    const fallback = window.setTimeout(commit, 1800);
    return () => window.clearTimeout(fallback);
  }, [incoming, commit]);

  return (
    <>
      <img
        key={segment.src}
        className="wc-auth-film-poster"
        src={segment.poster}
        alt=""
        aria-hidden="true"
        decoding="async"
        fetchPriority="high"
      />
      {src ? (
        <video
          key={src}
          ref={videoRef}
          className={`wc-auth-film${ready ? " is-ready" : ""}`}
          src={src}
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          aria-hidden="true"
          onLoadedData={() => setReady(true)}
          onCanPlay={() => setReady(true)}
          onPlaying={() => setReady(true)}
          onError={(e) => failed(e.currentTarget)}
          onEnded={next}
        />
      ) : null}
      {incoming ? (
        <img
          key={incoming.src}
          className="wc-auth-film-poster is-incoming"
          src={incoming.poster}
          alt=""
          aria-hidden="true"
          onLoad={(event) => event.currentTarget.classList.add("is-loaded")}
          onAnimationEnd={commit}
          onError={commit}
        />
      ) : null}
      {enabled ? (
        <div className="wc-auth-film-controls" role="group" aria-label="背景短片">
          {src ? (
            <button
              type="button"
              title={paused ? "继续播放背景" : "暂停背景"}
              aria-label={paused ? "继续播放背景" : "暂停背景"}
              onClick={() => setPaused(!paused)}
            >
              {paused ? <Play /> : <Pause />}
            </button>
          ) : null}
          <button type="button" title="下一段背景" aria-label="下一段背景" onClick={next}>
            <SkipForward />
          </button>
        </div>
      ) : null}
    </>
  );
}
