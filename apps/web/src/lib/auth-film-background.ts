/** Offline originals. The still is frame zero, so the decoder can start
 * sequentially even on hosts without byte ranges or on slow connections. */
export const AUTH_FILM_SEGMENTS = [
  { src: "/film/meridian", poster: "/film/meridian.webp", seconds: 14 },
  { src: "/film/shepherd", poster: "/film/shepherd.webp", seconds: 16 },
  { src: "/film/solstice", poster: "/film/solstice.webp", seconds: 14 },
] as const;

export type AuthFilmSegment = (typeof AUTH_FILM_SEGMENTS)[number];

export function pickRandomAuthFilmSegment(excludeSrc?: string): AuthFilmSegment {
  const choices = AUTH_FILM_SEGMENTS.filter((segment) => segment.src !== excludeSrc);
  return choices[Math.floor(Math.random() * choices.length)] ?? AUTH_FILM_SEGMENTS[0];
}
