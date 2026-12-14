import { ChevronRight, Maximize, Minimize, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  AUTH_FILM_SEGMENTS,
  monitorFilmFrames,
  pickRandomAuthFilmSegment,
  readFilmHistory,
  rememberFilm,
  type AuthFilmSegment,
} from "../lib/auth-film-background";
import { authFilmsHaveCompact, authFilmsHaveSound } from "../lib/auth-film-reel";
import { prefersInstantMotion } from "../lib/motion-preference";

type NetworkInfo = Partial<EventTarget> & {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
};

function connection() {
  return (navigator as Navigator & { connection?: NetworkInfo }).connection;
}

function canAnimate() {
  const network = connection();
  // Some browsers still call a connection below the lightest stream's
  // bitrate "4g". An absent or zero estimate means unknown, not offline.
  const mbps = network?.downlink;
  return (
    !network?.saveData &&
    !(mbps && mbps > 0 && mbps < 2.5) &&
    !["slow-2g", "2g", "3g"].includes(network?.effectiveType ?? "") &&
    !prefersInstantMotion()
  );
}

function prefersCompactFilm() {
  const mbps = connection()?.downlink;
  // When playback is opt-in, use the lighter print even if the browser does
  // not report an estimated downlink.
  return authFilmsHaveCompact && (!canAnimate() || (mbps !== undefined && mbps > 0 && mbps < 5));
}

/** Only one decoder. Hold its last frame while the next lightweight poster
 * dissolves over it, then start the new movie from that exact frame. */
export function AuthFilmBackground({
  screening,
  onScreeningChange,
}: {
  screening: boolean;
  onScreeningChange: (active: boolean) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const progress = useRef<HTMLSpanElement>(null);
  const [auto, setAuto] = useState(canAnimate);
  const [overloaded, setOverloaded] = useState(false);
  const [manual, setManual] = useState(false);
  const [compact, setCompact] = useState(prefersCompactFilm);
  const downgrade = useRef(false);
  const measure = useRef(monitorFilmFrames());
  const enabled = screening || manual || (auto && !overloaded);
  const [started, setStarted] = useState(false);
  const [initialHistory] = useState(readFilmHistory);
  const [segment, setSegment] = useState(() =>
    pickRandomAuthFilmSegment(initialHistory.at(-1), initialHistory),
  );
  const seen = useRef(initialHistory);
  const [incoming, setIncoming] = useState<AuthFilmSegment | null>(null);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(true);
  const [screeningMuted, setScreeningMuted] = useState(false);
  const silent = !authFilmsHaveSound || (screening ? screeningMuted : muted);
  const [ready, setReady] = useState(false);
  const [formats] = useState(() =>
    document.createElement("video").canPlayType('video/mp4; codecs="avc1.640028"')
      ? ["mp4", "webm"]
      : ["webm", "mp4"],
  );
  const [format, setFormat] = useState(0);
  const src =
    enabled && started && formats[format]
      ? segment.src + (compact ? "-720." : ".") + formats[format]
      : null;

  useEffect(() => {
    // Commit a draw only once it is on screen. "Watch" can cancel a dissolve.
    seen.current = rememberFilm(seen.current, segment.src);
  }, [segment.src]);

  const hideWhenIdle = screening && !paused && Boolean(src);
  useEffect(() => {
    const group = controls.current;
    if (!hideWhenIdle || !group) return;
    let timer: number;
    const reveal = () => {
      group.removeAttribute("data-idle");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        // Keep keyboard navigation visible. A tap anywhere wakes the controls.
        if (!group.querySelector(":focus-visible")) group.setAttribute("data-idle", "");
      }, 1800);
    };
    const events = ["pointermove", "pointerdown", "keydown", "focusin"] as const;
    for (const event of events) window.addEventListener(event, reveal);
    reveal();
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, reveal);
      group.removeAttribute("data-idle");
    };
  }, [hideWhenIdle]);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const network = connection();
    let previouslyAllowed = canAnimate();
    const change = () => {
      const allowed = canAnimate();
      setAuto(allowed);
      if (prefersCompactFilm()) downgrade.current = true;
      // Repeated speed estimates on a metered connection must not close a
      // film the user has just explicitly asked to watch.
      if (!allowed && previouslyAllowed) {
        setIncoming(null);
        setManual(false);
        onScreeningChange(false);
      }
      previouslyAllowed = allowed;
    };
    preference.addEventListener("change", change);
    network?.addEventListener?.("change", change);
    return () => {
      preference.removeEventListener("change", change);
      network?.removeEventListener?.("change", change);
    };
  }, [onScreeningChange]);

  useEffect(() => {
    if (!src) setReady(false);
  }, [src]);

  // Let the poster, form and fonts get the first network slot. A broken or
  // stalled poster must not prevent playback, nor should a hidden tab start it.
  useEffect(() => {
    if (started || !enabled) return;
    const start = () => {
      if (!document.hidden) setStarted(true);
    };
    const fallback = window.setTimeout(start, 900);
    document.addEventListener("visibilitychange", start);
    return () => {
      window.clearTimeout(fallback);
      document.removeEventListener("visibilitychange", start);
    };
  }, [started, enabled]);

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
    let active = true;
    const sync = () => {
      measure.current();
      if (video.error) return failed(video);
      if (paused || incoming || document.hidden) video.pause();
      else if (video.paused && !video.ended) {
        void video.play().catch((error: unknown) => {
          // Autoplay restrictions or a deliberate pause are not codec errors.
          if (!active || videoRef.current !== video) return;
          if (video.error || (error instanceof DOMException && error.name === "NotSupportedError"))
            failed(video);
          else if (error instanceof DOMException && error.name === "NotAllowedError") {
            // A browser may grant audible playback to the clicked element only.
            // Keep the new clip moving and reflect its actual muted state.
            if (!video.muted) {
              video.muted = true;
              setMuted(true);
              setScreeningMuted(true);
              void video.play().catch(() => {
                if (active) setPaused(true);
              });
            } else setPaused(true);
          }
        });
      }
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("focus", sync);
    return () => {
      active = false;
      video.pause();
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("focus", sync);
    };
  }, [src, paused, incoming, failed]);

  const next = () => {
    if (incoming) return;
    const film = pickRandomAuthFilmSegment(segment.src, seen.current);
    if (!enabled || prefersInstantMotion()) {
      setReady(false);
      if (downgrade.current) setCompact(true);
      setFormat(0);
      setSegment(film);
    } else setIncoming(film);
  };
  const commit = useCallback(() => {
    if (!incoming) return;
    setReady(false);
    if (downgrade.current) setCompact(true);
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

  const toggleSound = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !silent;
    if (screening) setScreeningMuted(!silent);
    // Opting into a screening never changes a silent login to an audible one.
    // Explicitly muting a screening also keeps the login quiet on return.
    if (!screening || !silent) setMuted(!silent);
    if (silent) {
      if (video.ended) video.currentTime = 0;
      setPaused(false);
    }
  };

  const playManually = () => {
    setCompact(authFilmsHaveCompact);
    setStarted(true);
    setManual(true);
    setMuted(true);
    setPaused(false);
  };
  const watchLabel = screening ? "返回登录" : authFilmsHaveSound ? "有声看全片" : "看全片";
  const watch = () => {
    if (screening) {
      onScreeningChange(false);
      return;
    }
    // The sound and replay are expressly requested, not inferred from typing.
    // Reuse the same decoder; the form remains mounted and keeps its draft.
    const video = videoRef.current;
    if (video) {
      video.currentTime = 0;
      video.muted = !authFilmsHaveSound;
    } else if (!enabled) {
      setCompact(authFilmsHaveCompact);
    }
    setIncoming(null);
    setScreeningMuted(false);
    setPaused(false);
    setStarted(true);
    onScreeningChange(true);
  };

  return (
    <>
      <img
        key={segment.src}
        className="wc-auth-film-poster"
        src={segment.poster}
        style={{ objectPosition: segment.position }}
        alt=""
        aria-hidden="true"
        decoding="async"
        fetchPriority="high"
        onLoad={() => {
          if (enabled && !document.hidden) setStarted(true);
        }}
      />
      {src ? (
        <video
          key={src}
          ref={videoRef}
          className={`wc-auth-film${ready ? " is-ready" : ""}`}
          src={src}
          style={{ objectPosition: segment.position }}
          muted={silent}
          playsInline
          preload="metadata"
          disablePictureInPicture
          aria-hidden="true"
          onLoadedData={() => setReady(true)}
          onCanPlay={() => setReady(true)}
          onPlaying={() => setReady(true)}
          onSeeking={() => measure.current()}
          onWaiting={({ currentTarget: video }) => {
            if (authFilmsHaveCompact && ready && !video.seeking && video.currentTime > 0.3) {
              downgrade.current = true;
            }
          }}
          onError={(e) => failed(e.currentTarget)}
          onTimeUpdate={({ currentTarget: video }) => {
            if (progress.current && video === videoRef.current && video.duration > 0) {
              progress.current.style.transform = `scaleX(${video.currentTime / video.duration})`;
              // A nominally fast device may not have a decoder for this codec.
              // Check at the browser's own timeupdate rate, not per frame.
              if (document.hidden || video.paused || video.seeking || !document.hasFocus()) {
                measure.current();
              } else if (
                !screening &&
                !manual &&
                measure.current(video.getVideoPlaybackQuality?.())
              ) {
                // Switch on the next cut, not mid-action. Only settle for a
                // still if even the lightest encode can't sustain playback.
                if (authFilmsHaveCompact && !compact) downgrade.current = true;
                else setOverloaded(true);
              }
            }
          }}
          onEnded={() => {
            if (!auto || overloaded || manual) setPaused(true);
            else next();
          }}
        />
      ) : null}
      {incoming ? (
        <img
          key={incoming.src}
          className="wc-auth-film-poster is-incoming"
          src={incoming.poster}
          style={{ objectPosition: incoming.position }}
          alt=""
          aria-hidden="true"
          onLoad={(event) => event.currentTarget.classList.add("is-loaded")}
          onAnimationEnd={commit}
          onError={commit}
        />
      ) : null}
      <div
        ref={controls}
        className="wc-auth-film-controls"
        role="group"
        aria-label="背景短片"
        data-playback={
          src
            ? compact
              ? "compact"
              : "hd"
            : overloaded
              ? "overloaded"
              : !auto
                ? "saver"
                : "poster"
        }
      >
        <div className="wc-auth-film-title" key={segment.src}>
          <strong>{segment.title}</strong>
          <em lang="en">{segment.caption}</em>
        </div>
        <div className="wc-auth-transport">
          {!enabled && format < formats.length ? (
            <button type="button" title="播放背景" aria-label="播放背景" onClick={playManually}>
              <Play fill="currentColor" />
            </button>
          ) : null}
          {src ? (
            <button
              type="button"
              title={paused ? "继续播放背景" : "暂停背景"}
              aria-label={paused ? "继续播放背景" : "暂停背景"}
              onClick={() => {
                if (videoRef.current?.ended) videoRef.current.currentTime = 0;
                setPaused(!paused);
              }}
            >
              {paused ? <Play fill="currentColor" /> : <Pause fill="currentColor" />}
            </button>
          ) : null}
          {authFilmsHaveSound && src ? (
            <button
              type="button"
              title={silent ? "开启声音" : "静音"}
              aria-label={silent ? "开启声音" : "静音"}
              onClick={toggleSound}
            >
              {silent ? <VolumeX /> : <Volume2 />}
            </button>
          ) : null}
          <span className="wc-auth-film-index">
            {String(AUTH_FILM_SEGMENTS.indexOf(segment) + 1).padStart(2, "0")}
          </span>
          <span className="wc-auth-track" aria-hidden="true">
            <span ref={progress} key={src ?? segment.src} />
          </span>
          <span className="wc-auth-film-index">
            {String(AUTH_FILM_SEGMENTS.length).padStart(2, "0")}
          </span>
          <button type="button" title="下一段背景" aria-label="下一段背景" onClick={next}>
            <ChevronRight />
          </button>
          {screening || format < formats.length ? (
            <button
              className="wc-auth-watch"
              type="button"
              title={screening ? "返回登录 (Esc)" : watchLabel}
              aria-label={watchLabel}
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true });
                watch();
              }}
            >
              {screening ? <Minimize /> : <Maximize />}
              <span>{watchLabel}</span>
            </button>
          ) : null}
        </div>
      </div>
    </>
  );
}
