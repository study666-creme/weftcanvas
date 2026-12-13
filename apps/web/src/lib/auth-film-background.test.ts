import { statSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { AUTH_FILM_SEGMENTS, pickRandomAuthFilmSegment } from "./auth-film-background";

describe("auth film segment selection", () => {
  it("ships a small matching first frame and both decoders for each original", () => {
    expect(new Set(AUTH_FILM_SEGMENTS.map((s) => s.src)).size).toBeGreaterThanOrEqual(3);
    for (const segment of AUTH_FILM_SEGMENTS) {
      expect(segment.seconds).toBeGreaterThanOrEqual(10);
      expect(segment.poster).toBe(segment.src + ".webp");
      for (const ext of ["webp", "mp4", "webm"]) {
        const file = new URL(`../../public${segment.src}.${ext}`, import.meta.url);
        const size = statSync(file).size;
        expect(size).toBeGreaterThan(0);
        expect(size).toBeLessThan(ext === "webp" ? 180_000 : 5_500_000);
      }
    }
  });

  it("never repeats the outgoing chapter", () => {
    for (const segment of AUTH_FILM_SEGMENTS) {
      for (let i = 0; i < 20; i++) {
        const next = pickRandomAuthFilmSegment(segment.src);
        expect(AUTH_FILM_SEGMENTS).toContain(next);
        expect(next.src).not.toBe(segment.src);
      }
    }
  });
});
