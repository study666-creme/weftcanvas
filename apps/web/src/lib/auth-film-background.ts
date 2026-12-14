import { authFilmReel } from "./auth-film-reel";

/** The still is frame zero. The decoder can start sequentially even on hosts
 * without byte ranges. Keep the same crop while changing resolution/format. */
export const AUTH_FILM_SEGMENTS = authFilmReel.map((film) => ({
  ...film,
  poster: film.src + ".webp",
}));

export type AuthFilmSegment = (typeof AUTH_FILM_SEGMENTS)[number];

// Reopening the dialog or refreshing the page should not start on the same
// shot. Only public path names from this reel are kept, just for this tab.
const FILM_HISTORY = "weftcanvas:login-reel:v1";

export function readFilmHistory(): string[] {
  try {
    const saved = sessionStorage.getItem(FILM_HISTORY)?.split("\n") ?? [];
    return saved
      .slice(-AUTH_FILM_SEGMENTS.length)
      .filter((src) => AUTH_FILM_SEGMENTS.some((film) => film.src === src));
  } catch {
    return [];
  }
}

export function rememberFilm(history: string[], src: string) {
  if (history.at(-1) === src) return history;
  const next = history.length >= AUTH_FILM_SEGMENTS.length ? [src] : [...history, src];
  try {
    sessionStorage.setItem(FILM_HISTORY, next.join("\n"));
  } catch {
    // Private browsing / offline previews can still shuffle in memory.
  }
  return next;
}

// Browser counters are cumulative. Hidden tabs, repeat seeks and compositor
// handoffs can each drop a burst of frames; don't let one spike end the show.
type Frames = Pick<VideoPlaybackQuality, "totalVideoFrames" | "droppedVideoFrames">;
export function monitorFilmFrames() {
  let previous: Frames | undefined;
  let struggling = false;
  return (now?: Frames) => {
    if (!now || !previous || now.totalVideoFrames < previous.totalVideoFrames) {
      previous = now;
      struggling = false;
      return false;
    }
    const count = now.totalVideoFrames - previous.totalVideoFrames;
    if (count < 42) return false;
    const dropped = now.droppedVideoFrames - previous.droppedVideoFrames;
    const slow = dropped > count / 3;
    const sustained = slow && struggling;
    previous = now;
    struggling = slow;
    return sustained;
  };
}

/** Draw without replacement, including across the end of a shuffle. */
export function pickRandomAuthFilmSegment(
  excludeSrc?: string,
  seen: readonly string[] = [],
): AuthFilmSegment {
  const remaining = AUTH_FILM_SEGMENTS.filter((film) => film.src !== excludeSrc);
  const unseen = remaining.filter((film) => !seen.includes(film.src));
  const choices = unseen.length ? unseen : remaining;
  return choices[Math.floor(Math.random() * choices.length)] ?? AUTH_FILM_SEGMENTS[0]!;
}
